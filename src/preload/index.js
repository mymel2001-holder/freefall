'use strict';
// The renderer's entire view of the system: an allowlist of calls plus one event stream.
// (Sandboxed preloads cannot require local files, so the list is repeated here.)
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = [
  'app:getState', 'settings:update', 'credentials:set', 'credentials:clear', 'ai:test',
  'chat:send', 'chat:clear', 'agent:stop', 'agent:pause', 'agent:resume', 'agent:confirm',
  'desktop:setMode', 'permissions:get', 'permissions:request', 'permissions:openSettings',
  'speech:status', 'speech:transcribe', 'speech:downloadModel', 'speech:cancelDownload', 'speech:pickModel',
  'window:collapse', 'window:hide', 'activity:clear'
];
const EVENT_CHANNEL = 'freefall:event';

contextBridge.exposeInMainWorld('freefall', {
  invoke(channel, payload) {
    if (!CHANNELS.includes(channel)) return Promise.reject(new Error('Unknown channel'));
    return ipcRenderer.invoke(channel, payload);
  },
  onEvent(listener) {
    ipcRenderer.on(EVENT_CHANNEL, (_event, data) => listener(data));
  }
});
