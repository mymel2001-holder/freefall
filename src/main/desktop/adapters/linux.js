'use strict';
// X11 only, through xdotool (argument arrays, no shell). Not yet verified on real hardware.
const { execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');

const KEY_NAMES = {
  enter: 'Return', tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete', escape: 'Escape',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next',
  '-': 'minus', '=': 'equal', '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash', ';': 'semicolon',
  "'": 'apostrophe', ',': 'comma', '.': 'period', '/': 'slash', '`': 'grave'
};
const MODIFIERS = { cmd: 'super', ctrl: 'ctrl', alt: 'alt', shift: 'shift' };
const BUTTONS = { left: '1', middle: '2', right: '3' };

const run = (args) => new Promise((resolve, reject) => {
  execFile('xdotool', args, { timeout: 120000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

class LinuxAdapter extends EventEmitter {
  constructor({ env = process.env } = {}) {
    super();
    this.platform = 'linux';
    this.env = env;
    this.limitations = [
      'Experimental: this adapter has not been verified on Linux hardware.',
      'Requires X11 and xdotool. Wayland does not allow global input injection, so automation is unavailable there.',
      'Password fields and pointer capture cannot be detected. User takeover is detected between actions only.'
    ];
  }

  async available() {
    if (this.env.XDG_SESSION_TYPE === 'wayland') return { ok: false, reason: 'Desktop automation is not available on Wayland.' };
    try {
      await run(['version']);
      return { ok: true };
    } catch {
      return { ok: false, reason: 'xdotool is not installed or no X display is available.' };
    }
  }

  async state() {
    const location = await run(['getmouselocation', '--shell']);
    const read = (key) => Number(new RegExp(`^${key}=(-?\\d+)`, 'm').exec(location)?.[1]);
    let app = '';
    try { app = (await run(['getactivewindow', 'getwindowclassname'])).trim(); } catch { /* no active window */ }
    return { x: read('X'), y: read('Y'), app };
  }

  async #glide({ x, y }) {
    await run(['mousemove', '--sync', String(Math.round(x)), String(Math.round(y))]);
    return { x, y };
  }

  move(p) { return this.#glide(p); }

  async click(p) {
    const at = await this.#glide(p);
    await run(['click', '--repeat', String(p.count || 1), BUTTONS[p.button || 'left']]);
    return at;
  }

  async drag(p) {
    await this.#glide(p);
    await run(['mousedown', '1']);
    try {
      return await this.#glide({ x: p.toX, y: p.toY });
    } finally {
      await run(['mouseup', '1']);
    }
  }

  async scroll(p) {
    const at = await this.#glide(p);
    const wheel = async (delta, negative, positive) => {
      if (delta) await run(['click', '--repeat', String(Math.max(1, Math.round(Math.abs(delta) / 100))), delta < 0 ? negative : positive]);
    };
    await wheel(p.dy, '4', '5');
    await wheel(p.dx, '6', '7');
    return at;
  }

  async key({ key, modifiers = [] }) {
    await run(['key', '--clearmodifiers', [...modifiers.map((m) => MODIFIERS[m]), KEY_NAMES[key] || key].join('+')]);
    return {};
  }

  async type({ text }) {
    await run(['type', '--clearmodifiers', '--', text]);
    return {};
  }

  async cancel() {}
  dispose() {}
}

module.exports = { LinuxAdapter };
