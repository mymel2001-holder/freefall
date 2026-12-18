'use strict';

/** IPC channels the renderer may invoke. Mirrored in src/preload (checked by a unit test). */
const INVOKE_CHANNELS = Object.freeze([
  'app:getState', 'settings:update', 'credentials:set', 'credentials:clear', 'ai:test',
  'chat:send', 'chat:clear', 'agent:stop', 'agent:pause', 'agent:resume', 'agent:confirm',
  'desktop:setMode', 'permissions:get', 'permissions:request', 'permissions:openSettings',
  'speech:status', 'speech:transcribe', 'speech:downloadModel', 'speech:cancelDownload', 'speech:pickModel',
  'window:collapse', 'window:hide', 'activity:clear'
]);

/** Channels the floating control pill may use. */
const PILL_CHANNELS = Object.freeze(['agent:stop', 'agent:pause', 'agent:resume']);

const EVENT_CHANNEL = 'freefall:event';

const DEFAULT_SETTINGS = Object.freeze({
  ai: {
    baseUrl: '', chatModel: '', visionModel: '', adapter: 'openai-compatible', apiVersion: '', toolMode: 'auto',
    timeoutSeconds: 60, maxRetries: 1, stream: true, extraParams: ''
  },
  speech: {
    voiceInput: false, model: 'base.en', customModelPath: '', binaryPath: '', microphoneId: '',
    language: 'auto', autoSend: true, silenceMs: 900, sensitivity: 0.5
  },
  automation: {
    consentGiven: false, confirmMode: 'consequential', moveDurationMs: 350, maxSteps: 25,
    settleMs: 700, highlightMs: 2500, showTargets: true, hidePanelDuringCapture: true,
    takeoverThresholdPx: 12
  },
  cursor: { autoRelease: true, releaseKey: 'escape', releaseModifiers: [] },
  privacy: { sendScreenshots: true, watchScreen: true, sampleIntervalMs: 1500, changeThreshold: 0.004 },
  appearance: { theme: 'system', reduceMotion: false, alwaysOnTop: true },
  shortcuts: {
    stop: 'CommandOrControl+Shift+.',
    release: 'CommandOrControl+Shift+U',
    pause: 'CommandOrControl+Alt+P',
    togglePanel: 'CommandOrControl+Shift+Space',
    listen: 'CommandOrControl+Alt+M'
  }
});

module.exports = { INVOKE_CHANNELS, PILL_CHANNELS, EVENT_CHANNEL, DEFAULT_SETTINGS };
