'use strict';
// Drives native/windows/input-helper.ps1 (Win32 SendInput). Not yet verified on real hardware.
const { EventEmitter } = require('node:events');
const { HelperProcess } = require('./helperProcess');

class WindowsAdapter extends EventEmitter {
  constructor({ scriptPath, screen }) {
    super();
    this.platform = 'win32';
    this.screen = screen;
    this.helper = new HelperProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]);
    this.limitations = [
      'Experimental: this adapter has not been verified on Windows hardware.',
      'User takeover is detected between actions by pointer position, not instantly; use the stop shortcut.',
      'Windows blocks input to elevated (administrator) windows and the secure desktop.'
    ];
  }

  // Electron uses scaled coordinates; SendInput uses physical pixels.
  #toNative(p) {
    const convert = (x, y) => this.screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) });
    const out = { ...p };
    if (p.x !== undefined) Object.assign(out, convert(p.x, p.y));
    if (p.toX !== undefined) { const to = convert(p.toX, p.toY); out.toX = to.x; out.toY = to.y; }
    return out;
  }

  #fromNative(result) {
    if (result.x === undefined) return result;
    return { ...result, ...this.screen.screenToDipPoint({ x: Math.round(result.x), y: Math.round(result.y) }) };
  }

  async #send(op, payload, timeout) {
    return this.#fromNative(await this.helper.request(op, payload, timeout));
  }

  async available() {
    try {
      await this.state();
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error.message };
    }
  }

  state() { return this.#send('state', {}, 20000); }
  move(p) { return this.#send('move', this.#toNative(p)); }
  click(p) { return this.#send('click', this.#toNative(p)); }
  drag(p) { return this.#send('drag', this.#toNative(p)); }
  scroll(p) { return this.#send('scroll', this.#toNative(p)); }
  key(p) { return this.#send('key', p); }
  type(p) { return this.#send('type', p, 120000); }
  // The helper is single-threaded, so cancelling means ending it and releasing buttons.
  async cancel() {
    if (!this.helper.pending.size) return;
    this.helper.kill();
    await this.helper.request('release_all', {}, 20000);
  }
  dispose() { this.helper.kill(); }
}

module.exports = { WindowsAdapter };
