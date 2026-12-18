'use strict';
// The observe -> decide -> validate -> act -> verify loop. Free of Electron imports
// so it can be tested with fakes.
const crypto = require('node:crypto');
const { TOOLS, TOOL_MAP, MUTATING_KINDS, toOpenAiTools } = require('../../shared/schemas/tools');
const { parseToolCalls } = require('../../services/ai/toolCallParser');
const { ConversationManager } = require('../../services/ai/conversationManager');
const { textToolPrompt, extractTextToolCall, toTextMessages, createDeltaFilter } = require('../../services/ai/textTools');
const { screenshotMessage } = require('../../services/ai/visionService');
const { systemPrompt } = require('../../services/ai/prompt');

class Cancelled extends Error {}

class AgentController {
  /**
   * @param {object} deps
   * @param {{chat: Function}} deps.ai
   * @param {{get: Function}} deps.settings
   * @param {{capture: Function, waitForStable: Function}} deps.screenshots
   * @param {{execute: Function, beginRun: Function, endRun: Function, rebaseline: Function, cancel: Function}} deps.executor
   * @param {(event: object) => void} deps.emit
   */
  constructor({ ai, settings, screenshots, executor, emit, platform = process.platform }) {
    this.ai = ai;
    this.settings = settings;
    this.screenshots = screenshots;
    this.executor = executor;
    this.emit = emit;
    this.platform = platform;
    this.conversation = new ConversationManager();
    this.state = { status: 'idle', desktopMode: false, detail: '' };
    this.abort = null;
    this.running = Promise.resolve();
    this.submitTicket = 0;
    this.pauseWaiters = [];
    this.paused = false;
    this.pendingConfirm = null;
    this.textOnly = new Set(); // endpoint+model pairs found to lack native tool calling
  }

  setState(patch) {
    // While paused, progress updates from in-flight work must not hide the pause.
    if (this.paused && patch.status && patch.status !== 'idle') patch = { ...patch, status: 'paused', detail: this.state.detail };
    this.state = { ...this.state, ...patch };
    this.emit({ type: 'state', state: this.state });
  }

  log(kind, text, status) {
    this.emit({ type: 'activity', entry: { id: crypto.randomUUID(), time: Date.now(), kind, text, status } });
  }

  say(text, extra = {}) {
    this.emit({ type: 'message', message: { id: crypto.randomUUID(), role: 'assistant', text, ...extra } });
  }

  setDesktopMode(enabled) {
    if (!enabled && this.state.desktopMode) {
      this.stop('Desktop control turned off');
      this.conversation.dropScreenshots();
    }
    this.setState({ desktopMode: !!enabled });
  }

  /** A new instruction interrupts whatever is running (correction/interruption). */
  async submit(text) {
    const trimmed = String(text || '').trim().slice(0, 16000);
    if (!trimmed) return;
    const ticket = ++this.submitTicket;
    this.#abortRun();
    this.emit({ type: 'message', message: { id: crypto.randomUUID(), role: 'user', text: trimmed } });
    this.log('instruction', trimmed);
    const previous = this.running;
    this.running = (async () => {
      await previous;
      this.conversation.addUser(trimmed);
      // A newer instruction arrived while waiting; it will carry this one in history.
      if (ticket !== this.submitTicket) return;
      await this.#run();
    })();
    return this.running;
  }

  stop(reason = 'Stopped by you') {
    const wasActive = !!this.abort;
    this.submitTicket++;
    this.#abortRun();
    if (wasActive) this.log('warning', reason);
  }

  #abortRun() {
    this.abort?.abort();
    this.resolveConfirm(false);
    this.executor.cancel();
    this.#releasePause();
  }

  pause(reason = 'Paused') {
    if (!this.abort || this.paused) return;
    this.executor.cancel();
    this.resolveConfirm(false);
    this.setState({ status: 'paused', detail: reason });
    this.paused = true;
    this.log('warning', reason);
  }

  resume() {
    if (!this.paused) return;
    this.log('action', 'Resumed');
    this.executor.rebaseline();
    this.#releasePause();
    this.setState({ status: 'thinking', detail: 'Resuming' });
  }

  #releasePause() {
    this.paused = false;
    this.pauseWaiters.splice(0).forEach((resolve) => resolve());
  }

  /** Asks the user to approve a consequential action. Resolves false on stop or pause. */
  confirm(description, signal) {
    if (signal?.aborted || this.paused) return Promise.resolve(false);
    this.resolveConfirm(false);
    const id = crypto.randomUUID();
    this.setState({ status: 'awaiting_confirmation', detail: description });
    this.emit({ type: 'confirm', id, description });
    return new Promise((resolve) => { this.pendingConfirm = { id, resolve }; });
  }

  resolveConfirm(approved, id) {
    const pending = this.pendingConfirm;
    if (!pending || (id && pending.id !== id)) return;
    this.pendingConfirm = null;
    this.emit({ type: 'confirm-closed', id: pending.id, approved: !!approved });
    pending.resolve(!!approved);
  }

  clear() {
    this.stop('Conversation cleared');
    this.running = this.running.then(() => this.conversation.clear());
  }

  async #gate(signal) {
    if (signal.aborted) throw new Cancelled();
    let waited = false;
    while (this.paused) {
      waited = true;
      await new Promise((resolve) => this.pauseWaiters.push(resolve));
      if (signal.aborted) throw new Cancelled();
    }
    return waited;
  }

  async #observe(signal, note) {
    this.setState({ status: 'observing', detail: 'Processing screenshot' });
    try {
      const shots = await this.screenshots.capture({ signal });
      if (signal.aborted) throw new Cancelled();
      this.conversation.addScreenshot(screenshotMessage(shots, note));
      this.log('screenshot', `Captured ${shots.length} display${shots.length === 1 ? '' : 's'} and sent to the vision model`);
      return true;
    } catch (error) {
      if (signal.aborted) throw new Cancelled();
      this.log('error', `Screenshot failed: ${error.message}`, 'failed');
      this.conversation.addUser(`[App notice: a screenshot could not be taken (${error.message}). You cannot see the screen.]`);
      this.say(`I couldn't capture the screen: ${error.message}`, { error: true });
      return false;
    }
  }

  async #run() {
    const controller = new AbortController();
    this.abort = controller;
    this.paused = false;
    const { signal } = controller;
    try {
      this.executor.beginRun();
      await this.#loop(signal);
    } catch (error) {
      if (!(error instanceof Cancelled) && !signal.aborted && error.code !== 'cancelled') {
        this.log('error', error.message, 'failed');
        this.say(error.message, { error: true });
        this.emit({ type: 'connection', status: 'error', message: error.message });
      }
    } finally {
      this.executor.endRun();
      this.emit({ type: 'stream-end' });
      if (this.abort === controller) {
        this.abort = null;
        this.paused = false;
        this.setState({ status: 'idle', detail: '' });
      }
    }
  }

  async #loop(signal) {
    const config = this.settings.get();
    const desktopMode = this.state.desktopMode;
    const canSee = desktopMode && config.privacy.sendScreenshots;
    const offered = TOOLS.filter((tool) => {
      if (tool.kind === 'conversation') return true;
      if (!desktopMode) return false;
      return canSee || tool.kind === 'keyboard';
    });
    const offeredNames = new Set(offered.map((t) => t.name));
    let useTools = true;
    let unverified = false; // an action ran and no screenshot has been seen since

    if (canSee) await this.#observe(signal, 'This is the current screen.');
    else this.conversation.dropScreenshots();

    for (let step = 0; step < config.automation.maxSteps; step++) {
      if (await this.#gate(signal)) {
        this.executor.rebaseline();
        if (canSee) unverified = !(await this.#observe(signal, 'The user paused and has now resumed. The screen may have changed.')) && unverified;
      }
      this.setState({ status: 'thinking', detail: 'Thinking' });
      const model = this.conversation.hasImage() ? config.ai.visionModel || config.ai.chatModel : config.ai.chatModel;
      const streamId = crypto.randomUUID();
      const modelKey = `${config.ai.baseUrl} ${model}`;
      const textMode = config.ai.toolMode === 'text' || (config.ai.toolMode === 'auto' && this.textOnly.has(modelKey));
      const emitDelta = (text) => { if (!signal.aborted) this.emit({ type: 'delta', id: streamId, text }); };
      const filter = textMode && desktopMode ? createDeltaFilter(emitDelta) : null;
      // Without desktop control the only tools are conversational, which plain text covers.
      const described = desktopMode ? offered.filter((tool) => tool.name !== 'reply') : [];
      let system = systemPrompt({ desktopMode, screenshots: canSee, platform: this.platform });
      if (textMode && described.length) system += `\n\n${textToolPrompt(described)}`;
      const messages = this.conversation.build(system);
      let response;
      try {
        response = await this.ai.chat({
          model,
          signal,
          messages: textMode ? toTextMessages(messages) : messages,
          tools: useTools && !textMode ? toOpenAiTools(offered) : undefined,
          onDelta: filter ? filter.push : emitDelta
        });
      } catch (error) {
        if (error.code === 'unsupported_tools' && !textMode && config.ai.toolMode === 'auto') {
          this.textOnly.add(modelKey);
          this.log('warning', 'Model lacks native tool calling; using text-based tool calls');
          step--; // the rejected request was not a step
          continue;
        }
        if (error.code === 'unsupported_tools' && useTools && !desktopMode) {
          useTools = false; // plain conversation still works
          this.log('warning', 'Model lacks tool calling; continuing as chat only');
          continue;
        }
        throw error;
      }
      if (signal.aborted) throw new Cancelled();
      this.emit({ type: 'connection', status: 'connected' });
      if (filter) {
        response = { ...response, ...extractTextToolCall(response.content, offeredNames) };
        if (!response.toolCalls.length) filter.flush();
      }
      this.emit({ type: 'stream-end', id: streamId });
      if (response.content) this.log('response', response.content.slice(0, 500));

      if (!response.toolCalls.length) {
        this.conversation.addAssistant(response.content);
        if (!response.content) this.say('The model returned an empty response.', { error: true });
        else if (unverified) this.say('_Note: the last action has not been visually verified._');
        return;
      }

      const calls = parseToolCalls(response.toolCalls, offeredNames);
      this.conversation.addAssistant(response.content, calls.map((c, i) => ({
        id: c.id, type: 'function', function: { name: c.name, arguments: response.toolCalls[i].function?.arguments || '{}' }
      })));

      // Every call must get a result, even if the run is cancelled part-way.
      const results = new Map();
      let acted = false;
      let needObservation = false;
      let ended = false;
      try {
        for (const call of calls) {
          if (signal.aborted) throw new Cancelled();
          if (call.error) {
            this.log('error', `${call.name || 'tool'}: ${call.error}`, 'rejected');
            results.set(call.id, call.error);
            continue;
          }
          const kind = TOOL_MAP.get(call.name).kind;
          if (call.name === 'reply') {
            this.say(call.args.message);
            this.log('response', call.args.message.slice(0, 500));
            results.set(call.id, 'Shown to the user.');
            if (calls.length === 1) ended = true;
          } else if (call.name === 'ask_user') {
            this.say(call.args.question, { question: true });
            this.log('response', call.args.question);
            results.set(call.id, 'Question shown. Their answer will be the next user message.');
            ended = true;
          } else if (call.name === 'finish_task') {
            if (canSee && (unverified || acted)) {
              results.set(call.id, 'Not accepted: you have not seen the screen since your last action. Check the new screenshot first.');
              needObservation = true;
              continue;
            }
            const verified = call.args.verified && !unverified && canSee;
            this.say(call.args.summary, { finished: true, verified });
            this.log('verification', call.args.summary.slice(0, 500), verified ? 'success' : 'unverified');
            results.set(call.id, 'Recorded.');
            ended = true;
          } else if (call.name === 'take_screenshot') {
            needObservation = true;
            results.set(call.id, canSee ? 'A new screenshot follows.' : 'Screenshots are disabled.');
          } else if (ended) {
            results.set(call.id, 'Skipped: the task already ended this turn.');
          } else if (MUTATING_KINDS.has(kind) && acted) {
            results.set(call.id, 'Skipped: only one desktop action per turn. Check the screen, then continue.');
          } else {
            if (await this.#gate(signal)) {
              results.set(call.id, 'Not run: the user paused. Check the new screenshot and decide again.');
              needObservation = true;
              acted = acted || MUTATING_KINDS.has(kind);
              continue;
            }
            this.setState({ status: 'acting', detail: describe(call) });
            this.log('requested', describe(call));
            const result = await this.executor.execute(call, { signal, confirm: (d) => this.confirm(d, signal) });
            this.log('action', `${describe(call)} — ${result.message}`, result.status);
            results.set(call.id, JSON.stringify({ action_id: result.actionId, status: result.status, message: result.message }));
            if (MUTATING_KINDS.has(kind)) {
              acted = true;
              if (result.status !== 'rejected') unverified = true;
              needObservation = true;
            }
          }
        }
      } finally {
        for (const call of calls) this.conversation.addToolResult(call.id, results.get(call.id) || 'Cancelled before it ran.');
      }
      if (ended) return;

      if (needObservation && canSee) {
        await this.screenshots.waitForStable({ signal });
        await this.#gate(signal);
        if (await this.#observe(signal, 'This is the screen after your last step. Verify whether it worked.')) unverified = false;
      }
    }
    this.say(`I stopped after ${config.automation.maxSteps} steps. Tell me to continue if you want me to keep going.`);
  }
}

function describe(call) {
  const a = call.args;
  const what = a.target_description || a.label || '';
  switch (call.name) {
    case 'mouse_leftclick': return `Click ${what}`;
    case 'mouse_rightclick': return `Right-click ${what}`;
    case 'mouse_middleclick': return `Middle-click ${what}`;
    case 'mouse_move': return `Move to ${what}`;
    case 'mouse_drag_drop': return `Drag ${what}`;
    case 'type_text': return `Type "${a.text.length > 60 ? `${a.text.slice(0, 60)}…` : a.text}" into ${what}`;
    case 'press_key': return `Press ${[...(a.modifiers || []), a.key].join('+')} (${what})`;
    case 'scroll': return `Scroll ${a.direction} in ${what}`;
    case 'circle_highlight': return `Highlight ${what || 'an area'}`;
    case 'draw_mark': return `Draw ${a.shape}${a.label ? `: ${a.label}` : ''}`;
    default: return call.name;
  }
}

module.exports = { AgentController, describe };
