'use strict';
const crypto = require('node:crypto');
const { REGISTRY, resolvePoint, ActionError } = require('./actionRegistry');
const { assess } = require('./safetyPolicy');
const { lengthToDesktop } = require('../desktop/coordinates');

/**
 * Executes validated tool calls one at a time. Never retries: an input that may
 * already have been delivered is reported, not repeated.
 */
class ActionExecutor {
  /**
   * @param {object} deps
   * @param {object} deps.adapter Platform input adapter.
   * @param {object} deps.cursor CursorManager.
   * @param {object} deps.settings
   * @param {{lastShots: Function, hasTargetChanged: Function}} deps.screenshots
   * @param {{target: Function, circle: Function, shape: Function, clear: Function}} deps.overlay
   * @param {{prepare: Function}} deps.windows Moves our own windows out of the way.
   */
  constructor({ adapter, cursor, settings, screenshots, overlay, windows }) {
    Object.assign(this, { adapter, cursor, settings, screenshots, overlay, windows });
    this.queue = Promise.resolve();
  }

  beginRun() {
    this.cursor.release();
  }

  endRun() {
    this.cursor.release();
    this.overlay.clear?.();
  }

  rebaseline() {
    this.cursor.lastPosition = null;
  }

  cancel() {
    this.cursor.disarm();
    this.adapter.cancel?.()?.catch?.(() => {});
  }

  /** @returns {Promise<import('../../shared/types').ActionResult>} */
  execute(call, context) {
    const run = this.queue.then(() => this.#execute(call, context));
    this.queue = run.catch(() => {});
    return run;
  }

  async #execute(call, { signal, confirm }) {
    const actionId = crypto.randomUUID().slice(0, 8);
    const done = (status, message) => ({ actionId, tool: call.name, status, message });
    const restore = [];
    try {
      if (signal.aborted) return done('cancelled', 'Cancelled before it ran.');
      if (call.name === 'circle_highlight') return this.#highlight(call.args, done);
      if (call.name === 'draw_mark') return this.#draw(call.args, done);

      const handler = REGISTRY[call.name];
      if (!handler) return done('rejected', 'No handler for this tool.');
      const config = this.settings.get();
      if (!config.automation.consentGiven) return done('rejected', 'The user has not allowed desktop automation.');
      const availability = await this.adapter.available();
      if (!availability.ok) return done('failed', availability.reason);
      if (call.args.confidence === 'low') {
        return done('rejected', 'Confidence is low. Take another screenshot or ask the user instead of guessing.');
      }

      const shots = this.screenshots.lastShots();
      const resolved = handler.points(call.args).map(([id, x, y]) => resolvePoint(shots, id, x, y));
      const points = resolved.map((r) => r.desktop);

      let state = await this.adapter.state();
      if (handler.keyboard) {
        await this.windows.releaseFocus();
        state = await this.adapter.state();
      }
      const verdict = assess({ name: call.name, args: call.args, state, confirmMode: config.automation.confirmMode, ownPids: this.windows.ownPids() });
      if (verdict.block) return done('rejected', verdict.block);

      if (verdict.confirm) {
        // The user needs the mouse to answer, so this must not count as a takeover.
        this.cursor.disarm();
        const what = call.name === 'type_text' ? `Type: “${call.args.text.slice(0, 300)}”` : `${call.name.replaceAll('_', ' ')}: ${call.args.target_description}`;
        const approved = await confirm(`${what}\nWhy you're being asked: ${verdict.confirm}.`);
        if (!approved) return done('rejected', 'The user did not approve this action. Do not retry it; ask what they want instead.');
        if (handler.keyboard) await this.windows.releaseFocus();
      }
      if (signal.aborted) return done('cancelled', 'Cancelled before it ran.');

      for (const point of resolved) {
        if (await this.screenshots.hasTargetChanged(point.shot, point.image)) {
          return done('rejected', 'The screen changed around the target since your screenshot. Look again before acting.');
        }
      }

      for (const point of points) restore.push(await this.windows.prepare(point));
      if (!handler.keyboard) {
        state = await this.adapter.state();
        if (!this.cursor.checkUndisturbed(state)) return done('cancelled', 'The user took over the mouse.');
        const captured = this.cursor.describeCapture(state);
        if (captured) {
          const outcome = await this.cursor.handleCapture(captured);
          // The release key may have changed the screen, so let the model look first.
          return done(outcome.released ? 'rejected' : 'failed', `${outcome.message} The requested action was not performed.`);
        }
        if (config.automation.showTargets) this.overlay.target(points[0], points[1], call.args.target_description);
      }
      await this.cursor.arm();
      if (signal.aborted) return done('cancelled', 'Cancelled before it ran.');

      const position = await handler.run(this.adapter, call.args, points, config.automation);
      if (!handler.keyboard) this.cursor.remember(position);
      return done('success', 'Input delivered. Verify the effect in the next screenshot.');
    } catch (error) {
      if (error instanceof ActionError) return done('rejected', error.message);
      if (signal.aborted || error.code === 'cancelled') return done('cancelled', 'Interrupted. It may have partially happened.');
      if (error.code === 'pointer_confined' || error.code === 'pointer_deviated') {
        this.cursor.release(error.message);
        return done('failed', `${error.message}. Nothing further was attempted; control is back with the user.`);
      }
      return done('failed', `${error.message} (it may have partially happened; check before repeating)`);
    } finally {
      restore.forEach((undo) => undo?.());
    }
  }

  #highlight(args, done) {
    const { shot, desktop } = resolvePoint(this.screenshots.lastShots(), args.display_id, args.x, args.y);
    this.overlay.circle(desktop, lengthToDesktop(args.radius, shot), args.label || '', args.duration_ms || this.settings.get().automation.highlightMs);
    return done('success', 'Highlight shown to the user.');
  }

  #draw(args, done) {
    const { shape, points, display_id: displayId } = args;
    const exact = { rectangle: 2, ellipse: 2 }[shape];
    if (exact && points.length !== exact) return done('rejected', `A ${shape} takes exactly 2 points: opposite corners.`);
    if (shape === 'polygon' && points.length < 3) return done('rejected', 'A polygon needs at least 3 points.');
    const shots = this.screenshots.lastShots();
    const desktop = points.map((p) => resolvePoint(shots, displayId, p.x, p.y).desktop);
    this.overlay.shape(shape, desktop, args.label || '', args.duration_ms || this.settings.get().automation.highlightMs);
    return done('success', 'Mark shown to the user.');
  }
}

module.exports = { ActionExecutor };
