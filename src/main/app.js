'use strict';
// Wires services together. Everything privileged lives in the main process.
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_SETTINGS } = require('../shared/constants');
const { SettingsStore } = require('../services/storage/settingsStore');
const { CredentialStore } = require('../services/storage/credentialStore');
const { OpenAiCompatibleClient, parseExtraParams } = require('../services/ai/openaiCompatibleClient');
const { WhisperCppEngine } = require('../services/speech/whisperEngine');
const { ModelManager } = require('../services/speech/modelManager');
const { AgentController } = require('./agent/agentController');
const { ActionExecutor } = require('./automation/actionExecutor');
const { CursorManager } = require('./automation/cursorManager');
const { ScreenshotManager } = require('./capture/screenshotManager');
const { PermissionManager } = require('./permissions/permissionManager');
const { createAdapter } = require('./desktop/adapters');
const { WindowManager, ORIGIN } = require('./windows/windowManager');
const { registerIpc, isObject, text } = require('./ipc/registerIpc');
const { registerShortcuts } = require('./shortcuts');

const ROOT = path.join(__dirname, '..', '..');

function createApp(electron, env) {
  const { app, screen, safeStorage, globalShortcut, ipcMain, session, dialog } = electron;
  const userData = app.getPath('userData');
  const settings = new SettingsStore(path.join(userData, 'settings.json'), { env });
  const credentials = new CredentialStore(path.join(userData, 'credentials.bin'), safeStorage, { env });
  const windows = new WindowManager({ electron, settings, preload: path.join(__dirname, '..', 'preload', 'index.js') });
  const nativeDir = app.isPackaged ? path.join(process.resourcesPath, 'native') : path.join(ROOT, 'native', 'bin');
  const scriptDir = app.isPackaged ? path.join(process.resourcesPath, 'native') : path.join(ROOT, 'native', 'windows');
  const adapter = createAdapter({ nativeDir, scriptDir, screen });
  const permissions = new PermissionManager({ electron, adapter });
  const windowApi = windows.automationApi();
  const screenshots = new ScreenshotManager({ electron, settings, permissions, windows: windowApi });
  const cursor = new CursorManager({ adapter, settings });
  const executor = new ActionExecutor({ adapter, cursor, settings, screenshots, overlay: windows.overlayApi(), windows: windowApi });
  const ai = new OpenAiCompatibleClient({ getConfig: () => settings.get().ai, getApiKey: () => credentials.getApiKey() });
  const whisper = new WhisperCppEngine({ getBinaryPath: () => settings.get().speech.binaryPath, extraDirs: [path.join(userData, 'bin')], env });
  const models = new ModelManager(path.join(userData, 'models'));

  const messages = [];
  let activity = [];
  let connection = { status: 'unknown', message: '' };
  let control = { control: 'user', note: '' };
  let shortcutFailures = [];
  let pendingConfirm = null;
  let streaming = new Map();

  function emit(event) {
    if (event.type === 'message') messages.push(event.message);
    if (event.type === 'delta') streaming.set(event.id, (streaming.get(event.id) || '') + event.text);
    if (event.type === 'stream-end') {
      // Keep streamed text as a normal message so it survives a window reload.
      for (const [id, body] of streaming) {
        if (!event.id || event.id === id) { messages.push({ id, role: 'assistant', text: body }); streaming.delete(id); }
      }
    }
    if (event.type === 'activity') activity = [...activity.slice(-499), event.entry];
    if (event.type === 'connection') connection = { status: event.status, message: event.message || '' };
    if (event.type === 'confirm') pendingConfirm = event;
    if (event.type === 'confirm-closed') pendingConfirm = null;
    if (messages.length > 300) messages.splice(0, messages.length - 300);
    if (event.type === 'state') onState(event.state);
    windows.send(event);
  }

  // The configured endpoint streams deltas; non-streamed replies arrive as one delta.
  const agent = new AgentController({ ai, settings, screenshots, executor, emit });

  function onState(state) {
    const busy = state.status !== 'idle';
    windows.setPillVisible(busy && state.desktopMode);
    updateWatcher();
  }

  function updateWatcher() {
    const { privacy, automation } = settings.get();
    const watch = agent.state.desktopMode && agent.state.status === 'idle' && privacy.watchScreen && privacy.sendScreenshots && automation.consentGiven;
    if (watch && !screenshots.detector.timer) screenshots.detector.start();
    if (!watch) screenshots.detector.stop();
  }

  screenshots.detector.on('changed', () => emit({
    type: 'activity',
    entry: { id: `change-${Date.now()}`, time: Date.now(), kind: 'screenshot', text: 'Screen changed. A fresh screenshot will be used for your next request (nothing was uploaded).' }
  }));

  cursor.on('control', (next) => { control = next; emit({ type: 'control', ...next }); });
  cursor.on('takeover', (reason) => agent.pause(`${reason}. Press Resume when you're ready.`));
  windows.onPillReady = () => {
    windows.send({ type: 'state', state: agent.state });
    windows.send({ type: 'control', ...control });
  };

  function stopEverything(reason) {
    agent.stop(reason);
    executor.cancel();
    cursor.release(reason);
  }

  const shortcutActions = {
    stop: () => stopEverything('Emergency stop shortcut'),
    release: async () => {
      agent.pause('Cursor released by shortcut');
      executor.cancel();
      cursor.release('Released by shortcut');
      const { releaseKey, releaseModifiers } = settings.get().cursor;
      // Give the user a moment to lift the shortcut keys first.
      setTimeout(() => adapter.key({ key: releaseKey, modifiers: releaseModifiers }).catch((error) => emit({ type: 'toast', text: error.message })), 350);
    },
    pause: () => (agent.paused ? agent.resume() : agent.pause('Paused by shortcut')),
    togglePanel: () => windows.togglePanel(),
    listen: () => emit({ type: 'toggle-listening' })
  };

  function applyShortcuts() {
    shortcutFailures = registerShortcuts(globalShortcut, settings.get().shortcuts, shortcutActions);
    if (shortcutFailures.some((f) => f.name === 'stop')) {
      emit({ type: 'toast', text: 'The stop shortcut could not be registered. Choose another in Settings.' });
    }
  }

  async function speechStatus() {
    const { speech } = settings.get();
    const modelPath = models.resolve(speech);
    return {
      engine: whisper.id,
      binary: whisper.locate() || '',
      modelReady: !!modelPath && fs.existsSync(modelPath),
      models: models.list(),
      downloading: !!models.download
    };
  }

  async function snapshot() {
    return {
      settings: settings.get(),
      defaults: DEFAULT_SETTINGS,
      hasApiKey: !!credentials.getApiKey(),
      secureStorage: credentials.isSecureAvailable(),
      platform: process.platform,
      version: app.getVersion(),
      messages,
      activity,
      connection,
      control,
      confirm: pendingConfirm,
      state: agent.state,
      shortcutFailures,
      permissions: await permissions.status(),
      speech: await speechStatus()
    };
  }

  registerIpc(ipcMain, electron, {
    'app:getState': snapshot,
    'settings:update': async (patch) => {
      if (!isObject(patch)) throw new Error('Invalid settings.');
      if (patch.ai?.extraParams !== undefined) parseExtraParams(patch.ai.extraParams);
      const before = settings.get();
      const next = settings.update(patch);
      if (JSON.stringify(before.shortcuts) !== JSON.stringify(next.shortcuts)) applyShortcuts();
      if (before.appearance.theme !== next.appearance.theme) electron.nativeTheme.themeSource = next.appearance.theme;
      windows.applyAlwaysOnTop();
      if (JSON.stringify(before.ai) !== JSON.stringify(next.ai)) emit({ type: 'connection', status: 'unknown' });
      if (before.privacy.sendScreenshots && !next.privacy.sendScreenshots) {
        if (agent.abort) stopEverything('Screenshot sharing was turned off');
        agent.conversation.dropScreenshots();
        screenshots.clear();
      }
      if (before.automation.consentGiven && !next.automation.consentGiven) agent.setDesktopMode(false);
      updateWatcher();
      return { settings: next, shortcutFailures, speech: await speechStatus() };
    },
    'credentials:set': (key) => {
      const result = credentials.setApiKey(text(key, 4000).trim());
      emit({ type: 'connection', status: 'unknown' });
      return { ...result, hasApiKey: !!credentials.getApiKey() };
    },
    'credentials:clear': () => { credentials.clear(); return { hasApiKey: !!credentials.getApiKey() }; },
    'ai:test': async () => {
      emit({ type: 'connection', status: 'testing' });
      const report = await ai.testConnection();
      emit({ type: 'connection', status: report.ok ? 'connected' : 'error', message: report.message });
      return report;
    },
    'chat:send': (body) => { agent.submit(text(body, 16000)); },
    'chat:clear': () => {
      messages.length = 0;
      activity = [];
      streaming = new Map();
      agent.clear();
    },
    'activity:clear': () => { activity = []; },
    'agent:stop': () => stopEverything('Stopped by you'),
    'agent:pause': () => agent.pause('Paused by you'),
    'agent:resume': () => agent.resume(),
    'agent:confirm': (payload) => {
      if (!isObject(payload)) throw new Error('Invalid input.');
      agent.resolveConfirm(payload.approved === true, text(payload.id, 64));
      if (agent.abort && !agent.paused) agent.setState({ status: 'acting', detail: '' });
    },
    'desktop:setMode': async (enabled) => {
      if (enabled && !settings.get().automation.consentGiven) throw new Error('Desktop control needs your permission first.');
      agent.setDesktopMode(enabled === true);
      if (enabled !== true) { executor.cancel(); cursor.release(); windows.destroyOverlays(); screenshots.clear(); }
      updateWatcher();
      if (enabled === true && settings.get().privacy.sendScreenshots) {
        // Initial capture: surfaces permission problems immediately.
        try { await screenshots.capture(); } catch (error) { return { state: agent.state, warning: error.message }; }
      }
      const availability = await adapter.available();
      return { state: agent.state, warning: enabled && !availability.ok ? availability.reason : '' };
    },
    'permissions:get': () => permissions.status(),
    'permissions:request': (kind) => permissions.request(text(kind, 20)),
    'permissions:openSettings': (kind) => permissions.openSettings(text(kind, 20)),
    'speech:status': speechStatus,
    'speech:transcribe': async (audio) => {
      const { speech } = settings.get();
      if (!speech.voiceInput) throw new Error('Voice input is off.');
      if (!(audio instanceof ArrayBuffer) || audio.byteLength > 16000 * 60 * 4 || audio.byteLength % 4) throw new Error('Invalid audio.');
      return whisper.transcribe(new Float32Array(audio), { modelPath: models.resolve(speech), language: speech.language });
    },
    'speech:downloadModel': async (id) => {
      try {
        await models.fetchModel(text(id, 40), (percent) => emit({ type: 'download', id, percent }));
      } finally {
        emit({ type: 'download', id, percent: -1 });
      }
      return speechStatus();
    },
    'speech:cancelDownload': () => models.cancel(),
    'speech:pickModel': async () => {
      const picked = await dialog.showOpenDialog(windows.panel, { title: 'Choose a whisper.cpp model', filters: [{ name: 'GGML model', extensions: ['bin'] }], properties: ['openFile'] });
      if (!picked.canceled) settings.update({ speech: { model: 'custom', customModelPath: picked.filePaths[0] } });
      return { settings: settings.get(), speech: await speechStatus() };
    },
    'window:collapse': (collapsed) => windows.setCollapsed(collapsed === true),
    'window:hide': () => windows.panel?.hide()
  });

  // The microphone is the only web permission, and only while Voice Input is on.
  const micAllowed = (webContents, origin) =>
    !!webContents && webContents === windows.panel?.webContents && String(origin).startsWith(ORIGIN) && settings.get().speech.voiceInput;
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const audioOnly = (details.mediaTypes || []).every((t) => t === 'audio');
    callback(permission === 'media' && audioOnly && micAllowed(webContents, details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, origin, details) =>
    permission === 'media' && details.mediaType !== 'video' && micAllowed(webContents, origin));

  screen.on('display-removed', () => { windows.destroyOverlays(); screenshots.shots = []; });
  screen.on('display-metrics-changed', () => { windows.destroyOverlays(); screenshots.shots = []; });

  return {
    start() {
      electron.nativeTheme.themeSource = settings.get().appearance.theme;
      windows.createPanel();
      applyShortcuts();
    },
    show: () => { windows.createPanel(); windows.panel.show(); },
    shutdown() {
      windows.quitting = true;
      agent.stop('Quitting');
      models.cancel();
      screenshots.clear();
      adapter.dispose();
      globalShortcut.unregisterAll();
      windows.destroyOverlays();
    }
  };
}

module.exports = { createApp };
