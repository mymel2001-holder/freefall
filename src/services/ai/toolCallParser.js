'use strict';
const { TOOL_MAP } = require('../../shared/schemas/tools');
const { validate } = require('../../shared/schemas/validate');

/**
 * Turns raw model tool calls into validated calls. Invalid calls carry `error`
 * and are never executed.
 * @returns {import('../../shared/types').ToolCall[]}
 */
function parseToolCalls(rawCalls, offeredNames) {
  return rawCalls.map((raw, index) => {
    const id = raw.id || `call_${Date.now()}_${index}`;
    const name = raw.function?.name || '';
    const fail = (error) => ({ id, name, args: {}, error });
    if (raw.error) return fail(raw.error);
    const tool = TOOL_MAP.get(name);
    if (!tool) return fail(`Unknown tool "${name}".`);
    if (offeredNames && !offeredNames.has(name)) return fail(`The tool "${name}" is not available right now.`);
    let args;
    try {
      args = JSON.parse(raw.function.arguments || '{}');
    } catch {
      return fail('Arguments were not valid JSON.');
    }
    const errors = validate(tool.parameters, args);
    return errors.length ? fail(`Invalid arguments: ${errors.slice(0, 4).join('; ')}`) : { id, name, args };
  });
}

module.exports = { parseToolCalls };
