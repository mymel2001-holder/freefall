'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { mockServer, json, reply, toolCall } = require('./helpers');
const { OpenAiCompatibleClient } = require('../../services/ai/openaiCompatibleClient');
const { DEFAULT_SETTINGS } = require('../../shared/constants');

const client = (server, overrides = {}) => new OpenAiCompatibleClient({
  getConfig: () => ({ ...DEFAULT_SETTINGS.ai, baseUrl: server.url, chatModel: 'm', ...overrides }),
  getApiKey: () => 'sk-test',
  retryDelayMs: 5
});
const ask = (c, extra = {}) => c.chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...extra });

test('sends auth, extra params and parses a JSON reply', async (t) => {
  const server = await mockServer((req, res) => reply(res, 'hello'));
  t.after(server.close);
  const result = await ask(client(server, { extraParams: '{"temperature":0.1,"model":"evil"}' }));
  assert.equal(result.content, 'hello');
  assert.equal(server.requests[0].url, '/v1/chat/completions');
  assert.equal(server.requests[0].headers.authorization, 'Bearer sk-test');
  assert.equal(server.requests[0].body.model, 'm');
  assert.equal(server.requests[0].body.temperature, 0.1);
});

test('assembles streamed text and tool-call fragments', async (t) => {
  const server = await mockServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta, finish) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\r\n\r\n`);
    send({ content: 'Hel' });
    send({ content: 'lo' });
    send({ tool_calls: [{ index: 0, id: 'a', function: { name: 'reply', arguments: '{"mess' } }] });
    send({ tool_calls: [{ index: 0, function: { arguments: 'age":"x"}' } }] });
    send({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
  });
  t.after(server.close);
  const deltas = [];
  const result = await ask(client(server), { onDelta: (d) => deltas.push(d) });
  assert.deepEqual(deltas, ['Hel', 'lo']);
  assert.equal(result.toolCalls[0].function.arguments, '{"message":"x"}');
});

test('a truncated stream is an error, so half a tool call never runs', async (t) => {
  const server = await mockServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'press_key', arguments: '{}' } }] } }] })}\n\n`);
  });
  t.after(server.close);
  await assert.rejects(ask(client(server)), { code: 'bad_response' });
});

test('classifies errors and retries only transient ones', async (t) => {
  let status = 500;
  const server = await mockServer((req, res) => json(res, status, { error: { message: status === 400 ? 'This model does not support tools' : 'boom sk-test' } }));
  t.after(server.close);
  await assert.rejects(ask(client(server, { maxRetries: 2 })), { code: 'http' });
  assert.equal(server.requests.length, 3);
  status = 401;
  await assert.rejects(ask(client(server)), (e) => e.code === 'auth' && !e.message.includes('sk-test'));
  assert.equal(server.requests.length, 4);
  status = 400;
  await assert.rejects(ask(client(server)), { code: 'unsupported_tools' });
});

test('times out, cancels, and reports configuration problems', async (t) => {
  const server = await mockServer(() => {});
  t.after(server.close);
  await assert.rejects(ask(client(server, { timeoutSeconds: 0.05, maxRetries: 0 })), { code: 'timeout' });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(ask(client(server), { signal: controller.signal }), { code: 'cancelled' });
  await assert.rejects(ask(client(server, { baseUrl: '' })), { code: 'config' });
  await assert.rejects(ask(client(server, { extraParams: '[1]' })), { code: 'config' });
  await assert.rejects(ask(client({ url: 'http://127.0.0.1:1' }, { maxRetries: 0 })), { code: 'network' });
});

test('redirects are refused so the key is not forwarded', async (t) => {
  const server = await mockServer((req, res) => { res.writeHead(307, { location: 'http://example.invalid/' }); res.end(); });
  t.after(server.close);
  await assert.rejects(ask(client(server, { maxRetries: 0 })), { code: 'network' });
});

test('connection test probes tools and vision', async (t) => {
  const server = await mockServer((req, res) => {
    if (req.body.tools) return reply(res, '', [toolCall('ping', {})]);
    if (Array.isArray(req.body.messages[0].content)) return reply(res, 'Red');
    return reply(res, 'OK');
  });
  t.after(server.close);
  const report = await client(server, { stream: false }).testConnection();
  assert.deepEqual([report.ok, report.tools, report.vision], [true, 'supported', 'supported']);
});

test('connection test checks text-based calls when tools are rejected', async (t) => {
  const server = await mockServer((req, res) => {
    if (req.body.tools) return json(res, 400, { error: { message: '"auto" tool choice requires --enable-auto-tool-choice' } });
    if (Array.isArray(req.body.messages[0].content)) return reply(res, 'Red');
    if (req.body.messages[0].role === 'system') return reply(res, '```tool_call\n{"name":"ping","arguments":{}}\n```');
    return reply(res, 'OK');
  });
  t.after(server.close);
  const report = await client(server, { stream: false }).testConnection();
  assert.deepEqual([report.tools, report.textTools], ['not supported', 'works']);
});
