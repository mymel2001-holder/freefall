'use strict';
const { INVOKE_CHANNELS, PILL_CHANNELS } = require('../../shared/constants');
const { ORIGIN } = require('../windows/windowManager');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => {
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid input.');
  return v;
};

/** Only our own top-level pages may call in, and only on the channels their role allows. */
function registerIpc(ipcMain, electron, handlers) {
  for (const channel of INVOKE_CHANNELS) {
    const handler = handlers[channel];
    if (!handler) throw new Error(`Missing IPC handler: ${channel}`);
    ipcMain.handle(channel, async (event, payload) => {
      const win = electron.BrowserWindow.fromWebContents(event.sender);
      const trusted = event.senderFrame && event.senderFrame === event.sender.mainFrame && event.senderFrame.url.startsWith(`${ORIGIN}/`);
      const allowed = win?.role === 'panel' || (win?.role === 'pill' && PILL_CHANNELS.includes(channel));
      if (!trusted || !allowed) throw new Error('Forbidden');
      return handler(payload);
    });
  }
}

module.exports = { registerIpc, isObject, text };
