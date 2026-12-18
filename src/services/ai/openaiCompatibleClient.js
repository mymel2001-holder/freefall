'use strict';
const zlib = require('node:zlib');
const { ADAPTERS } = require('./adapters');
const { textToolPrompt, extractTextToolCall } = require('./textTools');

class AiError extends Error {
  constructor(code, message, { status, retryable = false } = {}) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function parseExtraParams(text) {
  if (!text?.trim()) return {};
  let value;
  try { value = JSON.parse(text); } catch { throw new AiError('config', 'Advanced parameters must be valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AiError('config', 'Advanced parameters must be a JSON object.');
  // These are controlled by the app.
  for (const key of ['model', 'messages', 'tools', 'tool_choice', 'stream']) delete value[key];
  return value;
}

function classifyHttpError(status, detail) {
  const text = detail.toLowerCase();
  if (status === 401 || status === 403) return new AiError('auth', `The endpoint rejected the API key (${status}). ${detail}`, { status });
  // The last two alternatives are the wording of vLLM and llama.cpp.
  if (/(tool|function)[^.]*(not support|unsupported)|(not support|unsupported)[^.]*(tool|function)|tool choice requires|tools param requires/.test(text)) {
    return new AiError('unsupported_tools', `This model or endpoint does not support tool calling. ${detail}`, { status });
  }
  if (/(image|vision|multimodal)[^.]*(not support|unsupported|invalid)|(not support|unsupported)[^.]*(image|vision)|content must be a string/.test(text)) {
    return new AiError('unsupported_vision', `This model or endpoint does not accept images. Choose a vision-capable model. ${detail}`, { status });
  }
  if (status === 404) return new AiError('not_found', `Not found (404). Check the base URL and model name. ${detail}`, { status });
  if (status === 429) return new AiError('rate_limit', `Rate limited (429). ${detail}`, { status, retryable: true });
  return new AiError('http', `Endpoint error ${status}. ${detail}`, { status, retryable: status >= 500 });
}

/** Reads a server-sent-event stream, accumulating text and tool-call fragments. */
async function readStream(body, onDelta, onActivity) {
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let finishReason;
  let sawData = false;
  const calls = [];
  const handle = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') { if (data) sawData = true; return; }
    let chunk;
    try { chunk = JSON.parse(data); } catch { throw new AiError('bad_response', 'The endpoint sent a malformed stream chunk.'); }
    if (chunk.error) throw new AiError('http', chunk.error.message || 'The endpoint reported an error mid-stream.');
    sawData = true;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onDelta?.(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      let index = part.index;
      if (index === undefined) index = part.id ? calls.length : Math.max(0, calls.length - 1);
      calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (part.id) calls[index].id = part.id;
      if (part.function?.name) calls[index].function.name = part.function.name;
      if (part.function?.arguments) calls[index].function.arguments += part.function.arguments;
    }
  };
  for await (const bytes of body) {
    onActivity();
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    lines.forEach(handle);
  }
  handle(buffer);
  // A stream that stops early could contain half a tool call; never act on that.
  if (!sawData || !finishReason) throw new AiError('bad_response', 'The response stream ended before it was complete.');
  return { content, toolCalls: calls.filter(Boolean), finishReason };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

class OpenAiCompatibleClient {
  /** @param {{getConfig: () => object, getApiKey: () => string, fetchImpl?: typeof fetch}} options */
  constructor({ getConfig, getApiKey, fetchImpl = fetch, retryDelayMs = 800 }) {
    this.getConfig = getConfig;
    this.getApiKey = getApiKey;
    this.fetch = fetchImpl;
    this.retryDelayMs = retryDelayMs;
  }

  /**
   * One chat completion. Retrying is safe here: a model request has no desktop side effects.
   * Nothing is retried once text has been streamed to the user.
   * @returns {Promise<import('../../shared/types').ChatResponse>}
   */
  async chat({ model, messages, tools, signal, onDelta }) {
    const config = this.getConfig();
    if (!config.baseUrl?.trim()) throw new AiError('config', 'Set the API base URL in Settings.');
    if (!model?.trim()) throw new AiError('config', 'Set a model name in Settings.');
    const adapter = ADAPTERS[config.adapter] || ADAPTERS['openai-compatible'];
    let url;
    try {
      url = new URL(adapter.buildUrl(config)).toString();
    } catch {
      throw new AiError('config', 'The API base URL is not a valid URL.');
    }
    const extraParams = parseExtraParams(config.extraParams);
    const body = JSON.stringify(adapter.buildBody({ model: model.trim(), messages, tools, stream: !!config.stream, extraParams }));
    let streamed = false;
    const deltaHandler = (text) => { streamed = true; onDelta?.(text); };

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#request(url, adapter, body, config, signal, deltaHandler);
      } catch (error) {
        if (signal?.aborted) throw new AiError('cancelled', 'Request cancelled.');
        if (streamed || !error.retryable || attempt >= config.maxRetries) throw error;
        await sleep(this.retryDelayMs * (attempt + 1), signal);
      }
    }
  }

  async #request(url, adapter, body, config, signal, onDelta) {
    const controller = new AbortController();
    const timeoutMs = config.timeoutSeconds * 1000;
    let timer;
    let timedOut = false;
    // Idle timeout: restarted whenever data arrives.
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    };
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) controller.abort();
    arm();
    try {
      const response = await this.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...adapter.buildHeaders(this.getApiKey()) },
        body,
        redirect: 'error', // never forward the API key to another host
        signal: controller.signal
      });
      if (!response.ok) {
        const raw = await response.text().catch(() => '');
        let detail = raw;
        try { detail = JSON.parse(raw).error?.message || raw; } catch { /* plain text */ }
        const key = this.getApiKey();
        if (key) detail = detail.split(key).join('[redacted]');
        throw classifyHttpError(response.status, String(detail).slice(0, 300));
      }
      if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
        return await readStream(response.body, onDelta, arm);
      }
      let json;
      try { json = await response.json(); } catch {
        if (controller.signal.aborted) throw new Error('aborted');
        throw new AiError('bad_response', 'The endpoint did not return JSON. Check the base URL (it often ends in /v1).');
      }
      const message = json.choices?.[0]?.message;
      if (!message) throw new AiError('bad_response', 'The response had no choices. Is this a chat-completions endpoint?');
      const content = Array.isArray(message.content) ? message.content.map((p) => p.text || '').join('') : message.content || '';
      if (content) onDelta(content);
      return { content, toolCalls: message.tool_calls || [], finishReason: json.choices[0].finish_reason };
    } catch (error) {
      if (timedOut) throw new AiError('timeout', `No response within ${config.timeoutSeconds}s.`, { retryable: true });
      if (error instanceof AiError || signal?.aborted) throw error;
      const cause = error.cause?.code || error.cause?.message || error.message;
      throw new AiError('network', `Could not reach the endpoint (${cause}).`, { retryable: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Checks connectivity, then probes tool-calling and image support. */
  async testConnection() {
    const config = this.getConfig();
    const report = { ok: false, chat: '', tools: 'unknown', vision: 'unknown', message: '' };
    try {
      await this.chat({ model: config.chatModel, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] });
      report.ok = true;
      report.chat = 'ok';
    } catch (error) {
      report.message = error.message;
      return report;
    }
    try {
      const probe = { type: 'function', function: { name: 'ping', description: 'Connectivity check', parameters: { type: 'object', properties: {} } } };
      const result = await this.chat({ model: config.chatModel, tools: [probe], messages: [{ role: 'user', content: 'Call the ping tool now.' }] });
      report.tools = result.toolCalls.length ? 'supported' : 'not observed';
    } catch (error) {
      report.tools = error.code === 'unsupported_tools' ? 'not supported' : `check failed: ${error.message}`;
    }
    try {
      const result = await this.chat({
        model: config.visionModel || config.chatModel,
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'What single color fills this image? Answer with one word.' },
          { type: 'image_url', image_url: { url: solidPngDataUrl(64, [220, 20, 20]) } }
        ] }]
      });
      report.vision = /\bred\b/i.test(result.content) ? 'supported' : 'accepted image, but answer was unexpected';
    } catch (error) {
      report.vision = error.code === 'unsupported_vision' ? 'not supported' : `check failed: ${error.message}`;
    }
    if (report.tools !== 'supported') report.textTools = await this.#probeTextTools(config);
    report.message = 'Connected.';
    return report;
  }

  async #probeTextTools(config) {
    const ping = { name: 'ping', description: 'Connectivity check', parameters: { type: 'object', properties: {}, required: [] } };
    try {
      const result = await this.chat({
        model: config.chatModel,
        messages: [{ role: 'system', content: textToolPrompt([ping]) }, { role: 'user', content: 'Call the ping tool now.' }]
      });
      const call = extractTextToolCall(result.content, new Set(['ping'])).toolCalls[0];
      return call?.function.name === 'ping' ? 'works' : 'not observed';
    } catch (error) {
      return `check failed: ${error.message}`;
    }
  }
}

function solidPngDataUrl(size, [r, g, b]) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

module.exports = { OpenAiCompatibleClient, AiError, parseExtraParams, readStream };
