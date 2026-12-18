'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./helpers');
const { parseToolCalls } = require('../../services/ai/toolCallParser');
const { TOOLS } = require('../../shared/schemas/tools');
const { SettingsStore } = require('../../services/storage/settingsStore');
const { CredentialStore } = require('../../services/storage/credentialStore');
const { ConversationManager } = require('../../services/ai/conversationManager');
const { imageToDesktop } = require('../../main/desktop/coordinates');
const { resolveAsset } = require('../../main/protocol');
const { INVOKE_CHANNELS } = require('../../shared/constants');
const { encodeWav, cleanTranscript, WhisperCppEngine } = require('../../services/speech/whisperEngine');

const call = (name, args) => ({ id: '1', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const good = { display_id: '1', x: 10, y: 20, target_description: 'OK button', confidence: 'high' };

test('every required tool is registered', () => {
  const names = TOOLS.map((t) => t.name);
  for (const name of ['mouse_leftclick', 'mouse_rightclick', 'mouse_middleclick', 'mouse_move', 'mouse_drag_drop',
    'type_text', 'press_key', 'scroll', 'circle_highlight', 'draw_mark', 'reply', 'ask_user', 'finish_task']) assert.ok(names.includes(name), name);
});

test('tool calls are strictly validated', () => {
  assert.equal(parseToolCalls([call('mouse_leftclick', good)])[0].error, undefined);
  assert.match(parseToolCalls([call('run_shell', { cmd: 'ls' })])[0].error, /Unknown tool/);
  assert.match(parseToolCalls([call('mouse_leftclick', { ...good, x: '10' })])[0].error, /type number/);
  assert.match(parseToolCalls([call('mouse_leftclick', { ...good, script: 'x' })])[0].error, /not allowed/);
  assert.match(parseToolCalls([call('mouse_leftclick', { ...good, click_count: 9 })])[0].error, /<= 3/);
  assert.match(parseToolCalls([call('press_key', { key: 'power', target_description: 'x' })])[0].error, /one of/);
  assert.match(parseToolCalls([call('reply', '{bad')])[0].error, /valid JSON/);
  assert.match(parseToolCalls([call('type_text', { text: 'a', target_description: 'b' })], new Set(['reply']))[0].error, /not available/);
});

test('settings persist across restarts, clamp ranges and drop unknown keys', () => {
  const file = path.join(tempDir(), 'settings.json');
  const store = new SettingsStore(file);
  assert.equal(store.get().speech.voiceInput, false);
  store.update({ speech: { voiceInput: true }, ai: { timeoutSeconds: 99999, adapter: 'nope' }, injected: 1 });
  const reloaded = new SettingsStore(file).get();
  assert.equal(reloaded.speech.voiceInput, true);
  assert.equal(reloaded.ai.timeoutSeconds, 600);
  assert.equal(reloaded.ai.adapter, 'openai-compatible');
  assert.equal(reloaded.injected, undefined);
  new SettingsStore(file).update({ speech: { voiceInput: false } });
  assert.equal(new SettingsStore(file).get().speech.voiceInput, false);
});

test('a corrupt settings file is backed up rather than lost', () => {
  const file = path.join(tempDir(), 'settings.json');
  fs.writeFileSync(file, '{nope');
  assert.equal(new SettingsStore(file).get().speech.voiceInput, false);
  assert.equal(fs.readFileSync(`${file}.corrupt`, 'utf8'), '{nope');
});

test('the API key is never written in plaintext', () => {
  const file = path.join(tempDir(), 'credentials.bin');
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
    decryptString: (b) => Buffer.from([...b].map((v) => v ^ 0x5a)).toString()
  };
  const store = new CredentialStore(file, safeStorage);
  assert.equal(store.setApiKey('sk-secret').persisted, true);
  assert.ok(!fs.readFileSync(file).includes('sk-secret'));
  assert.equal(new CredentialStore(file, safeStorage).getApiKey(), 'sk-secret');
  store.clear();
  const insecure = new CredentialStore(file, { ...safeStorage, isEncryptionAvailable: () => false });
  assert.equal(insecure.setApiKey('sk-secret').persisted, false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(insecure.getApiKey(), 'sk-secret');
});

test('conversation trimming keeps tool results paired and only one screenshot', () => {
  const c = new ConversationManager({ maxMessages: 6 });
  for (let i = 0; i < 5; i++) {
    c.addUser(`u${i}`);
    c.addAssistant('', [{ id: `t${i}` }]);
    c.addToolResult(`t${i}`, 'ok');
  }
  c.addUser('last');
  assert.equal(c.messages[0].role, 'user');
  assert.ok(c.messages.length <= 6);
  c.addScreenshot({ role: 'user', content: [{ type: 'image_url' }] });
  c.addScreenshot({ role: 'user', content: [{ type: 'image_url' }] });
  assert.equal(c.build('s').filter((m) => Array.isArray(m.content)).length, 1);
});

test('image coordinates map across scaled and negative-origin displays', () => {
  const shot = { width: 1440, height: 900, bounds: { x: -1728, y: 100, width: 1728, height: 1080 } };
  assert.deepEqual(imageToDesktop(0, 0, shot), { x: -1728, y: 100 });
  assert.deepEqual(imageToDesktop(720, 450, shot), { x: -864, y: 640 });
});

test('the app protocol cannot escape the renderer directory', () => {
  const root = path.resolve(__dirname, '..', '..');
  assert.ok(resolveAsset(root, 'app://freefall/renderer/app/index.html'));
  assert.equal(resolveAsset(root, 'app://freefall/renderer/%2e%2e/main/index.js'), null);
  assert.equal(resolveAsset(root, 'app://freefall/renderer/..%2f..%2fpackage.json'), null);
  assert.equal(resolveAsset(root, 'app://evil/renderer/app/index.html'), null);
});

test('preload allowlist matches the main-process channel list', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', '..', 'preload', 'index.js'), 'utf8');
  const list = /const CHANNELS = \[([\s\S]*?)\];/.exec(preload)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(list, [...INVOKE_CHANNELS]);
});

test('WAV encoding and transcript cleanup', () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 2]));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.length, 52);
  assert.equal(wav.readInt16LE(50), 32767);
  assert.equal(cleanTranscript(' [BLANK_AUDIO]\n'), '');
  assert.equal(cleanTranscript(' Open the menu.\n (wind blowing)\n'), 'Open the menu.');
  assert.equal(cleanTranscript(' you\n'), '');
});

test('whisper engine runs the binary and removes the audio afterwards', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir();
  const binary = path.join(dir, 'whisper-cli');
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(binary, `#!/bin/sh\necho "$4" > '${seen}'\necho ' hello world'\n`, { mode: 0o755 });
  const model = path.join(dir, 'ggml-base.en.bin');
  fs.writeFileSync(model, 'x');
  const engine = new WhisperCppEngine({ getBinaryPath: () => binary });
  assert.equal(await engine.transcribe(new Float32Array(1600), { modelPath: model }), 'hello world');
  assert.equal(fs.existsSync(fs.readFileSync(seen, 'utf8').trim()), false);
  await assert.rejects(engine.transcribe(new Float32Array(10), { modelPath: '/missing' }), /not installed/);
});

test('voice activity detection finds one utterance and ignores a click', async () => {
  const { createVad, FRAME_SIZE } = await import('../../renderer/speech/vad.mjs');
  const vad = createVad({ silenceMs: 300 });
  const frame = (amplitude) => Float32Array.from({ length: FRAME_SIZE }, (_, i) => amplitude * Math.sin(i / 3));
  const events = [];
  const feed = (amplitude, count) => {
    for (let i = 0; i < count; i++) {
      const { event } = vad.push(frame(amplitude));
      if (event) events.push(event);
    }
  };
  feed(0.001, 30);
  feed(0.2, 3); // short click
  feed(0.001, 20);
  assert.deepEqual(events.map((e) => e.type), ['start', 'discard']);
  events.length = 0;
  feed(0.2, 30);
  feed(0.001, 20);
  assert.deepEqual(events.map((e) => e.type), ['start', 'end']);
  assert.ok(events[1].samples.length >= 30 * FRAME_SIZE);
});

test('the macOS input permission is named for the running version', () => {
  const { accessibilityPaneName } = require('../../main/permissions/macSettings');
  assert.equal(accessibilityPaneName('26.4'), 'Accessibility');
  assert.equal(accessibilityPaneName('27.2.1'), 'Device Control and Data Access');
  assert.match(accessibilityPaneName(''), /Device Control.*Accessibility/);
});

test('opening a missing settings list falls back to Privacy & Security', async () => {
  const { PermissionManager } = require('../../main/permissions/permissionManager');
  const opened = [];
  const openExternal = async (url) => { opened.push(url); if (opened.length === 1) throw new Error('no such pane'); };
  await new PermissionManager({ electron: { shell: { openExternal } }, platform: 'darwin' }).openSettings('accessibility');
  assert.equal(opened[1], 'x-apple.systempreferences:com.apple.preference.security');
});

test('a permission granted after the helper started is picked up', { skip: process.platform !== 'darwin' }, async () => {
  const { MacAdapter } = require('../../main/desktop/adapters/macos');
  const adapter = new MacAdapter({ helperPath: __filename });
  let restarted = false;
  adapter.helper = { pending: new Map(), kill: () => { restarted = true; }, request: async () => ({ accessibility: restarted }) };
  assert.deepEqual(await adapter.available(), { ok: true });
});
