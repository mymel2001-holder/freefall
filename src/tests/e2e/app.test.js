'use strict';
// Drives the real Electron app against a local mock endpoint with an isolated profile.
// Screen capture is replaced with a synthetic image and no desktop input is generated.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { tempDir, mockServer, reply, toolCall } = require('../unit/helpers');

const ROOT = path.join(__dirname, '..', '..', '..');
const shots = process.env.FREEFALL_E2E_SHOTS;
const snap = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };

/** A tone-burst WAV standing in for speech, played by Chromium's fake microphone. */
function utteranceWav(file) {
  const { encodeWav } = require('../../services/speech/whisperEngine');
  const rate = 16000;
  const samples = new Float32Array(rate * 6);
  for (let i = rate; i < rate * 2.5; i++) samples[i] = 0.4 * Math.sin(i / 5) * Math.sin(i / 800);
  fs.writeFileSync(file, encodeWav(samples, rate));
}

async function launch(userData, extraArgs = []) {
  const app = await _electron.launch({ args: [...extraArgs, ROOT], env: { ...process.env, FREEFALL_USER_DATA: userData } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.waitForSelector('body[data-ready]');
  return { app, page, errors };
}

test('full application workflow', { timeout: 120000 }, async (t) => {
  const userData = tempDir();
  const wav = path.join(userData, 'speech.wav');
  utteranceWav(wav);
  const whisper = path.join(userData, 'whisper-cli');
  fs.writeFileSync(whisper, '#!/bin/sh\necho " spoken instruction from the microphone"\n', { mode: 0o755 });
  const model = path.join(userData, 'ggml-test.bin');
  fs.writeFileSync(model, 'stub');
  // Test only: sandboxing would stop Chromium reading the fake-microphone file. The other
  // launches in this test run fully sandboxed.
  const audioArgs = ['--no-sandbox', '--disable-features=AudioServiceSandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`];

  const server = await mockServer((req, res) => {
    const { messages, tools } = req.body;
    const last = messages.at(-1);
    const names = (tools || []).map((tool) => tool.function.name);
    if (names.includes('ping')) return reply(res, '', [toolCall('ping', {})]);
    if (Array.isArray(last.content) && last.content.some((p) => p.text?.startsWith('What single color'))) return reply(res, 'Red');
    const instruction = [...messages].reverse().find((m) => m.role === 'user' && typeof m.content === 'string')?.content || '';
    if (instruction === 'circle the thing') {
      const toolResults = messages.filter((m) => m.role === 'tool').length;
      const display = /display_id \\?"(\d+)/.exec(JSON.stringify(messages))[1];
      if (!toolResults) return reply(res, '', [toolCall('circle_highlight', { display_id: display, x: 300, y: 200, radius: 60, label: 'Here it is' })]);
      return reply(res, '', [toolCall('finish_task', { summary: 'I **circled** it.', verified: true })]);
    }
    if (instruction === 'mark the things') {
      const after = messages.slice(messages.findLastIndex((m) => m.content === instruction));
      const drawn = after.filter((m) => m.role === 'tool').length;
      const display = /display_id \\?"(\d+)/.exec(JSON.stringify(messages))[1];
      const shapes = [
        ['line', [[40, 40], [240, 40]]], ['arrow', [[40, 90], [240, 140]]], ['curve', [[40, 200], [110, 150], [180, 230], [260, 180]]],
        ['rectangle', [[300, 40], [420, 160]]], ['ellipse', [[450, 40], [620, 140]]], ['polygon', [[340, 200], [420, 260], [380, 330], [300, 280]]]
      ];
      if (drawn === shapes.length) return reply(res, '', [toolCall('reply', { message: 'Marked them.' })]);
      const [shape, points] = shapes[drawn];
      return reply(res, '', [toolCall('draw_mark', { display_id: display, shape, points: points.map(([x, y]) => ({ x, y })), label: shape, duration_ms: 20000 }, `mark_${drawn}`)]);
    }
    return reply(res, `You said: ${instruction}`);
  });
  t.after(server.close);

  let session = await launch(userData);
  t.after(() => session.app.close().catch(() => {}));
  let { page } = session;
  await snap(page, '01-first-run');

  // Renderer has no Node access and only the allowlisted bridge.
  assert.deepEqual(await page.evaluate(() => [typeof require, typeof process, Object.keys(window.freefall)]), ['undefined', 'undefined', ['invoke', 'onEvent']]);
  await assert.rejects(page.evaluate(() => window.freefall.invoke('shell:run', 'ls')), /Unknown channel/);

  await page.click('#settings-button');
  await page.fill('#f-ai-baseUrl', server.url);
  await page.click('#section-models summary');
  await page.fill('#f-ai-chatModel', 'mock-model');
  await page.fill('#api-key', 'sk-e2e-secret');
  await page.click('#section-provider button:has-text("Save")');
  await page.waitForSelector('#api-key[placeholder*="saved"]');
  await page.click('#test-connection');
  await page.waitForSelector('#test-result:has-text("Connected")');
  assert.match(await page.textContent('#test-result'), /Tool calling: supported\. Image input: supported/);
  await snap(page, '02-settings');
  for (const id of ['settings.json', 'credentials.bin']) {
    const file = path.join(userData, id);
    if (fs.existsSync(file)) assert.ok(!fs.readFileSync(file).includes('sk-e2e-secret'), `${id} has plaintext key`);
  }
  await page.click('#settings-back');

  await page.fill('#draft', 'hello there');
  await page.press('#draft', 'Enter');
  await page.waitForSelector('.message.assistant:has-text("You said: hello there")');

  // The draft survives switching modes; the choice survives a restart.
  await page.fill('#draft', 'half written');
  await page.click('#mode-voice');
  await page.waitForSelector('#mic-button:not([hidden])');
  await page.click('#mode-text');
  await page.waitForSelector('#mic-button', { state: 'hidden' });
  assert.equal(await page.inputValue('#draft'), 'half written');
  await page.click('#mode-voice');
  await page.waitForSelector('#mode-voice[aria-checked="true"]');
  await session.app.close();

  // Voice path: fake microphone -> VAD -> local engine (stub binary) -> chat.
  const settingsFile = path.join(userData, 'settings.json');
  const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  assert.equal(stored.speech.voiceInput, true);
  Object.assign(stored.speech, { binaryPath: whisper, model: 'custom', customModelPath: model });
  fs.writeFileSync(settingsFile, JSON.stringify(stored));
  session = await launch(userData, audioArgs);
  page = session.page;
  assert.equal(await page.getAttribute('#mode-voice', 'aria-checked'), 'true');
  await page.waitForSelector('.message.assistant:has-text("You said: spoken instruction")', { timeout: 30000 });
  await snap(page, '03-voice');
  await page.click('#mode-text');
  await page.waitForSelector('#mic-button', { state: 'hidden' });
  assert.deepEqual(session.errors, []);
  await session.app.close();
  session = await launch(userData);
  page = session.page;
  assert.equal(await page.getAttribute('#mode-text', 'aria-checked'), 'true');

  // Desktop mode with a synthetic screen.
  await session.app.evaluate(({ desktopCapturer, systemPreferences, nativeImage, screen }) => {
    if (systemPreferences.getMediaAccessStatus) systemPreferences.getMediaAccessStatus = () => 'granted';
    desktopCapturer.getSources = async ({ thumbnailSize }) => screen.getAllDisplays().map((display) => {
      const scale = Math.min(thumbnailSize.width / display.size.width, thumbnailSize.height / display.size.height);
      const width = Math.round(display.size.width * scale);
      const height = Math.round(display.size.height * scale);
      return { display_id: String(display.id), thumbnail: nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 200), { width, height }) };
    });
  });
  await page.click('#desktop-button');
  await page.click('#consent-accept');
  await page.waitForSelector('#desktop-button[aria-pressed="true"]');
  await page.fill('#draft', 'circle the thing');
  await page.press('#draft', 'Enter');
  await page.waitForSelector('.message.assistant:has-text("I circled it.")');
  assert.match(await page.textContent('.message.assistant:last-child .tag'), /verified/);
  const overlay = session.app.windows().find((w) => w.url().includes('overlay.html'));
  assert.ok(overlay, 'overlay window exists');
  await overlay.waitForSelector('circle.ring', { state: 'attached' });
  await snap(overlay, '04-overlay');
  assert.ok(server.requests.some((r) => JSON.stringify(r.body).includes('data:image/jpeg')));
  await page.click('#activity-button');
  assert.match(await page.textContent('#activity-list'), /Highlight Here it is/);
  await snap(page, '05-task-and-activity');

  // Every shape renders in the real overlay, driven through the agent.
  await page.fill('#draft', 'mark the things');
  await page.press('#draft', 'Enter');
  await page.waitForSelector('.message.assistant:has-text("Marked them.")');
  for (const selector of ['rect.ring', 'ellipse.ring', 'path.ring']) await overlay.waitForSelector(selector, { state: 'attached' });
  assert.equal(await overlay.locator('.mark.shape').count(), 6);
  await snap(overlay, '07-shapes');

  // Endpoint failure is explained, not swallowed.
  await page.click('#desktop-button');
  await server.close();
  await page.fill('#draft', 'anyone there?');
  await page.press('#draft', 'Enter');
  await page.waitForSelector('.message.error:has-text("Could not reach the endpoint")', { timeout: 20000 });
  await page.click('#collapse-button');
  await snap(page, '06-collapsed');

  assert.deepEqual(session.errors, []);
});
