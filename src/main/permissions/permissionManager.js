'use strict';

const MAC_PANES = {
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
};

class PermissionManager {
  constructor({ electron, platform = process.platform, adapter }) {
    this.electron = electron;
    this.platform = platform;
    this.adapter = adapter;
  }

  #media(type) {
    if (this.platform === 'linux') return 'unknown';
    return this.electron.systemPreferences.getMediaAccessStatus(type);
  }

  screenStatus() { return this.#media('screen'); }

  async status() {
    const automation = await this.adapter.available();
    return {
      screen: this.screenStatus(),
      microphone: this.#media('microphone'),
      automation: automation.ok ? 'granted' : 'unavailable',
      automationDetail: automation.reason || '',
      limitations: this.adapter.limitations || []
    };
  }

  /** Triggers the OS prompt where one exists. */
  async request(kind) {
    if (this.platform !== 'darwin') return this.status();
    if (kind === 'microphone') await this.electron.systemPreferences.askForMediaAccess('microphone');
    if (kind === 'screen') await this.electron.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 8, height: 8 } }).catch(() => {});
    if (kind === 'accessibility') await this.adapter.promptAccessibility?.().catch(() => {});
    return this.status();
  }

  /** Only fixed, known settings URLs are ever opened. */
  async openSettings(kind) {
    if (this.platform === 'darwin' && Object.hasOwn(MAC_PANES, kind)) await this.electron.shell.openExternal(MAC_PANES[kind]);
    else if (this.platform === 'win32' && kind === 'microphone') await this.electron.shell.openExternal('ms-settings:privacy-microphone');
  }
}

module.exports = { PermissionManager };
