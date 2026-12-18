'use strict';
const { accessibilityPaneName } = require('../../permissions/macSettings');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { HelperProcess } = require('./helperProcess');

class MacAdapter extends EventEmitter {
  constructor({ helperPath }) {
    super();
    this.platform = 'darwin';
    this.helperPath = helperPath;
    this.helper = new HelperProcess(helperPath);
    this.helper.on('user_takeover', () => this.emit('takeover'));
    this.limitations = [
      'Pointer capture is inferred (hidden cursor in a full-screen app); macOS does not report another app\'s pointer lock.',
      'Input cannot reach the login window, secure input fields or protected system dialogs.'
    ];
  }

  async available() {
    if (!fs.existsSync(this.helperPath)) return { ok: false, reason: 'The input helper is not built. Run: npm run build:native' };
    let state = await this.state();
    // A helper started before the permission was granted may not see it; ask a new one.
    if (!state.accessibility && !this.helper.pending.size) {
      this.helper.kill();
      state = await this.state();
    }
    if (!state.accessibility) {
      return { ok: false, reason: `Input control permission is missing. Enable Freefall in System Settings → Privacy & Security → ${accessibilityPaneName()}. If it is already on, remove it with the − button, add it again and restart Freefall.` };
    }
    return { ok: true };
  }

  state() { return this.helper.request('state', {}, 5000); }
  promptAccessibility() { return this.helper.request('prompt_accessibility', {}, 5000); }
  arm(armed) { return this.helper.request('arm', { armed }, 5000); }
  move(p) { return this.helper.request('move', p); }
  click(p) { return this.helper.request('click', p); }
  drag(p) { return this.helper.request('drag', p); }
  scroll(p) { return this.helper.request('scroll', p); }
  key(p) { return this.helper.request('key', p); }
  type(p) { return this.helper.request('type', p, 120000); }
  async cancel() { if (this.helper.child) await this.helper.request('cancel', {}, 2000); }
  dispose() { this.helper.kill(); }
}

module.exports = { MacAdapter };
