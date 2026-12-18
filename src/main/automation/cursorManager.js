'use strict';
// Tracks who owns the pointer, notices user takeover and capture/confinement,
// and attempts only ordinary application-level release (a key press).
const { EventEmitter } = require('node:events');

class CursorManager extends EventEmitter {
  constructor({ adapter, settings }) {
    super();
    this.adapter = adapter;
    this.settings = settings;
    this.control = 'user'; // 'user' | 'agent' | 'captured'
    this.lastPosition = null;
    this.armed = false;
    adapter.on?.('takeover', () => {
      if (this.armed) this.#takeover('You moved the mouse');
    });
  }

  #setControl(control, note = '') {
    this.control = control;
    this.emit('control', { control, note });
  }

  #takeover(reason) {
    this.disarm();
    this.#setControl('user', reason);
    this.emit('takeover', reason);
  }

  async arm() {
    this.armed = true;
    await this.adapter.arm?.(true);
    this.#setControl('agent');
  }

  disarm() {
    this.armed = false;
    this.lastPosition = null;
    this.adapter.arm?.(false)?.catch?.(() => {});
  }

  release(note = '') {
    this.disarm();
    this.#setControl('user', note);
  }

  /** Call before a mouse action. Returns false if the user moved the pointer since our last one. */
  checkUndisturbed(state) {
    if (!this.lastPosition || state.x === undefined) return true;
    const moved = Math.hypot(state.x - this.lastPosition.x, state.y - this.lastPosition.y);
    if (moved <= this.settings.get().automation.takeoverThresholdPx) return true;
    this.#takeover('You moved the mouse');
    return false;
  }

  remember(position) {
    if (position && Number.isFinite(position.x)) this.lastPosition = { x: position.x, y: position.y };
  }

  /** Signals of an application-level pointer lock. Heuristic: no OS exposes this reliably. */
  describeCapture(state) {
    if (state.clipped) return 'The pointer is confined to a region by the active application.';
    if (state.cursorVisible === false && state.fullscreen) {
      return `${state.app || 'A full-screen app'} appears to have captured the pointer (hidden cursor in full screen).`;
    }
    return '';
  }

  /**
   * Try the configured release key once, then re-check.
   * @returns {Promise<{released: boolean, message: string}>}
   */
  async handleCapture(reason) {
    const { cursor } = this.settings.get();
    this.#setControl('captured', reason);
    if (!cursor.autoRelease) {
      this.release(reason);
      return { released: false, message: `${reason} Automatic release is off; control returned to the user.` };
    }
    const combo = [...cursor.releaseModifiers, cursor.releaseKey].join('+');
    await this.adapter.key({ key: cursor.releaseKey, modifiers: cursor.releaseModifiers });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const state = await this.adapter.state();
    if (this.describeCapture(state)) {
      this.release(reason);
      return { released: false, message: `${reason} Sending ${combo} did not release it, so control is back with you.` };
    }
    this.lastPosition = null;
    this.#setControl('agent', `Released with ${combo}`);
    return { released: true, message: `${reason} Sent ${combo} to release it.` };
  }
}

module.exports = { CursorManager };
