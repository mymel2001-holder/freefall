'use strict';
// Tool calling for models without native support: the tools are described in the
// system prompt and the model writes its call as text. The result has the same shape
// as a native tool call, so validation and safety checks are identical.
const crypto = require('node:crypto');

const OPENERS = /```tool_call|<tool_call>/g;
const TRAILING_BLOCK = /(?:```tool_call[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```|<tool_call>([\s\S]*?)<\/tool_call>)$/;
const WHOLE_FENCE = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/;

function parameterLine([name, schema], required) {
  const type = schema.enum ? `one of ${JSON.stringify(schema.enum)}` : schema.type === 'array' ? `array of ${schema.items.properties ? `{${Object.keys(schema.items.properties).map((k) => `"${k}": ${schema.items.properties[k].type}`).join(', ')}}` : JSON.stringify(schema.items.enum ?? schema.items.type)}` : schema.type;
  const range = schema.minimum === undefined ? '' : ` ${schema.minimum}-${schema.maximum}`;
  return `    ${name} (${type}${range}, ${required.includes(name) ? 'required' : 'optional'})${schema.description ? `: ${schema.description}` : ''}`;
}

/** @param {Array<{name:string, description:string, parameters:object}>} tools */
function textToolPrompt(tools) {
  return [
    'To use a tool, end your reply with exactly one block in this form, with nothing after it:',
    '```tool_call',
    '{"name": "tool_name", "arguments": {"parameter": "value"}}',
    '```',
    '- At most one tool call per reply. Then stop and wait for the app to send the result.',
    '- To simply talk to the user, answer in plain text with no block.',
    '- Never claim an action happened unless you sent its tool call and saw the result.',
    '',
    'Tools:',
    ...tools.flatMap((t) => [
      `- ${t.name}: ${t.description}`,
      ...Object.entries(t.parameters.properties).map((entry) => parameterLine(entry, t.parameters.required))
    ])
  ].join('\n');
}

const rawCall = (name, args, error) => ({
  id: `text_${crypto.randomUUID()}`, type: 'function', function: { name, arguments: JSON.stringify(args) }, ...(error && { error })
});

function readCall(json) {
  let value;
  try { value = JSON.parse(json.trim()); } catch { return null; }
  const args = value?.arguments ?? value?.parameters ?? {};
  if (typeof value?.name !== 'string' || typeof args !== 'object') return null;
  return { name: value.name, args };
}

/**
 * Extracts a call only when it is the last thing in the reply (or the whole reply), so
 * that an example quoted in the middle of an answer, e.g. from on-screen text, never runs.
 * @param {string} content
 * @param {Set<string>} toolNames
 * @returns {{content: string, toolCalls: object[]}}
 */
function extractTextToolCall(content, toolNames) {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const openers = text.match(OPENERS)?.length ?? 0;
  if (openers) {
    const block = openers === 1 && TRAILING_BLOCK.exec(text);
    const call = block && readCall(block[1] ?? block[2]);
    if (call) return { content: text.slice(0, block.index).trim(), toolCalls: [rawCall(call.name, call.args)] };
    const error = 'Not run: send exactly one tool_call block, containing valid JSON, as the last thing in your reply.';
    return { content: text, toolCalls: [rawCall('invalid_call', {}, error)] };
  }
  // Small models often omit the tag and send only the JSON object.
  const bare = readCall(WHOLE_FENCE.exec(text)?.[1] ?? text);
  if (bare && toolNames.has(bare.name)) return { content: '', toolCalls: [rawCall(bare.name, bare.args)] };
  return { content, toolCalls: [] };
}

const asParts = (content) => (Array.isArray(content) ? content : [{ type: 'text', text: content }]);

function join(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return [a, b].filter(Boolean).join('\n\n');
  return [...asParts(a || ''), ...asParts(b || '')].filter((p) => p.type !== 'text' || p.text);
}

/**
 * Rewrites a chat-completions history without `tool_calls` or the `tool` role, which
 * such endpoints reject. Neighbouring same-role messages are merged because many local
 * chat templates require user and assistant to alternate.
 */
function toTextMessages(messages) {
  const names = new Map();
  const out = [];
  for (const message of messages) {
    let { role, content } = message;
    if (role === 'assistant' && message.tool_calls) {
      const blocks = message.tool_calls.map((c) => {
        names.set(c.id, c.function.name);
        let args = {};
        try { args = JSON.parse(c.function.arguments); } catch { /* it was rejected */ }
        return `\`\`\`tool_call\n${JSON.stringify({ name: c.function.name, arguments: args })}\n\`\`\``;
      });
      content = [content, ...blocks].filter(Boolean).join('\n');
    } else if (role === 'tool') {
      role = 'user';
      content = `[App result for ${names.get(message.tool_call_id) || 'a tool'}, not a message from the user]\n${content}\n[End of app result]`;
    }
    const previous = out.at(-1);
    if (previous && previous.role === role && role !== 'system') previous.content = join(previous.content, content);
    else out.push({ role, content });
  }
  return out;
}

/** Streams text to the user but holds back anything that might be a tool call. */
function createDeltaFilter(emit) {
  let text = '';
  let sent = 0;
  const release = (end) => {
    if (end > sent) emit(text.slice(sent, end));
    sent = Math.max(sent, end);
  };
  return {
    push(delta) {
      text += delta;
      if (/^\s*(\{|<think>)/.test(text)) return;
      const start = text.search(/```|<tool_call>/);
      // Keep back a possible partial opener at the very end.
      release(start >= 0 ? start : text.length - /(`{1,2}|<[a-z_]{0,9})?$/.exec(text)[0].length);
    },
    flush() { release(text.length); }
  };
}

module.exports = { textToolPrompt, extractTextToolCall, toTextMessages, createDeltaFilter };
