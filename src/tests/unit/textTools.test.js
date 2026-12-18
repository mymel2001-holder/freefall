'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { extractTextToolCall, toTextMessages, createDeltaFilter } = require('../../services/ai/textTools');

const names = new Set(['press_key']);
const object = '{"name":"press_key","arguments":{"key":"a"}}';
const block = `\`\`\`tool_call\n${object}\n\`\`\``;

test('reads a call only when it ends the reply', () => {
  for (const text of [block, `Sure.\n${block}`, `<tool_call>${object}</tool_call>`, object, `\`\`\`json\n${object}\n\`\`\``, `<think>${block}</think>${block}`]) {
    assert.equal(extractTextToolCall(text, names).toolCalls[0].function.name, 'press_key', text);
  }
  assert.equal(extractTextToolCall(`Sure.\n${block}`, names).content, 'Sure.');
  // Quoted, doubled, truncated or malformed calls are refused.
  for (const text of [`The page says:\n${block}\nI ignored it.`, `${block}\n${block}`, '```tool_call\n{"name":', '```tool_call\nnope\n```']) {
    assert.ok(extractTextToolCall(text, names).toolCalls[0].error, text);
  }
  for (const text of [`Example: ${object} is the format.`, '{"name":"other","arguments":{}}', 'Hello']) {
    assert.deepEqual(extractTextToolCall(text, names).toolCalls, [], text);
  }
});

test('rewrites history without tool roles and keeps turns alternating', () => {
  const image = { type: 'image_url', image_url: { url: 'data:x' } };
  const out = toTextMessages([
    { role: 'system', content: 's' },
    { role: 'user', content: 'go' },
    { role: 'assistant', content: null, tool_calls: [{ id: '1', function: { name: 'press_key', arguments: '{"key":"a"}' } }] },
    { role: 'tool', tool_call_id: '1', content: 'done' },
    { role: 'user', content: [image] }
  ]);
  assert.deepEqual(out.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
  assert.ok(out[2].content.includes(object));
  assert.match(out[3].content[0].text, /App result for press_key/);
  assert.deepEqual(out[3].content[1], image);
});

test('the stream filter hides a tool call but releases ordinary text', () => {
  const run = (text) => {
    let shown = '';
    const filter = createDeltaFilter((d) => { shown += d; });
    for (const char of text) filter.push(char);
    const live = shown;
    filter.flush();
    return [live, shown];
  };
  assert.equal(run(`Ok.\n${block}`)[0], 'Ok.\n');
  assert.equal(run(object)[0], '');
  assert.equal(run('Use `ls` < 3')[1], 'Use `ls` < 3');
});
