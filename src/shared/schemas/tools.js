'use strict';
// The complete set of things the model is able to ask for. There is deliberately
// no tool that runs code, shell commands or opens arbitrary URLs.

const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description, maxLength = 500) => ({ type: 'string', description, maxLength });
const num = (description, minimum, maximum) => ({ type: 'number', description, minimum, maximum });
const int = (description, minimum, maximum) => ({ type: 'integer', description, minimum, maximum });

const displayId = str('display_id of the screenshot the coordinates refer to', 40);
const coordinate = (axis) => num(`${axis} coordinate in pixels of that screenshot`, 0, 20000);
const confidence = {
  type: 'string', enum: ['high', 'medium', 'low'],
  description: 'How sure you are that the target was identified correctly. Use "low" if guessing.'
};
const target = str('What is at the target, e.g. "Save button in the toolbar"', 200);
const consequential = {
  type: 'boolean',
  description: 'True if this sends, deletes, buys, publishes, shares, or changes security settings.'
};
const pointProps = { display_id: displayId, x: coordinate('X'), y: coordinate('Y'), target_description: target, confidence, consequential };
const pointRequired = ['display_id', 'x', 'y', 'target_description', 'confidence'];

/** @type {Array<{name:string, kind:'mouse'|'keyboard'|'visual'|'observe'|'conversation', description:string, parameters:object}>} */
const TOOLS = [
  { name: 'mouse_leftclick', kind: 'mouse', description: 'Left-click a point on screen.',
    parameters: obj({ ...pointProps, click_count: int('1 single, 2 double, 3 triple', 1, 3) }, pointRequired) },
  { name: 'mouse_rightclick', kind: 'mouse', description: 'Right-click a point on screen.', parameters: obj(pointProps, pointRequired) },
  { name: 'mouse_middleclick', kind: 'mouse', description: 'Middle-click a point on screen.', parameters: obj(pointProps, pointRequired) },
  { name: 'mouse_move', kind: 'mouse', description: 'Move the pointer to a point (e.g. to hover).',
    parameters: obj({ ...pointProps, duration_ms: int('Movement duration', 0, 5000) }, pointRequired) },
  { name: 'mouse_drag_drop', kind: 'mouse', description: 'Drag from one point and drop at another on the screen.',
    parameters: obj({
      display_id: displayId, from_x: coordinate('Start X'), from_y: coordinate('Start Y'),
      to_display_id: displayId, to_x: coordinate('End X'), to_y: coordinate('End Y'),
      target_description: target, confidence, consequential
    }, ['display_id', 'from_x', 'from_y', 'to_x', 'to_y', 'target_description', 'confidence']) },
  { name: 'type_text', kind: 'keyboard', description: 'Type text into the focused input. Click the field first. Never use for passwords or codes.',
    parameters: obj({ text: { ...str('Text to type', 4000), minLength: 1 }, target_description: target, consequential }, ['text', 'target_description']) },
  { name: 'press_key', kind: 'keyboard', description: 'Press one key or a key combination.',
    parameters: obj({
      key: { type: 'string', description: 'Key name', enum: [
        ...'abcdefghijklmnopqrstuvwxyz0123456789'.split(''), '-', '=', '[', ']', '\\', ';', "'", ',', '.', '/', '`',
        'enter', 'tab', 'space', 'backspace', 'delete', 'escape', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
        'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'] },
      modifiers: { type: 'array', maxItems: 4, items: { type: 'string', enum: ['cmd', 'ctrl', 'alt', 'shift'] } },
      target_description: target, consequential
    }, ['key', 'target_description']) },
  { name: 'scroll', kind: 'mouse', description: 'Scroll the area under a point.',
    parameters: obj({
      display_id: displayId, x: coordinate('X'), y: coordinate('Y'),
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      amount: int('Distance in pixels', 1, 3000), target_description: target, confidence
    }, ['display_id', 'x', 'y', 'direction', 'amount', 'target_description', 'confidence']) },
  { name: 'circle_highlight', kind: 'visual', description: 'Draw a temporary outline around something to show the user. Does not click.',
    parameters: obj({
      display_id: displayId, x: coordinate('Center X'), y: coordinate('Center Y'),
      radius: num('Radius in screenshot pixels', 4, 2000), label: str('Short label', 80),
      duration_ms: int('How long to show it', 500, 20000)
    }, ['display_id', 'x', 'y', 'radius']) },
  { name: 'draw_mark', kind: 'visual', description: 'Draw a temporary line, arrow, curve, rectangle (or square), ellipse or polygon to show the user something. Does not click. Use circle_highlight for circles.',
    parameters: obj({
      display_id: displayId,
      shape: { type: 'string', enum: ['line', 'arrow', 'curve', 'rectangle', 'ellipse', 'polygon'] },
      points: {
        type: 'array', minItems: 2, maxItems: 32, items: obj({ x: coordinate('X'), y: coordinate('Y') }, ['x', 'y']),
        description: 'line, arrow, curve: points in order (an arrow points at the last one). rectangle, ellipse: two opposite corners of its box. polygon: 3 or more corners.'
      },
      label: str('Short label', 80),
      duration_ms: int('How long to show it', 500, 20000)
    }, ['display_id', 'shape', 'points']) },
  { name: 'take_screenshot', kind: 'observe', description: 'Get a fresh screenshot, e.g. if something is loading or unclear.',
    parameters: obj({ reason: str('Why', 200) }, []) },
  { name: 'reply', kind: 'conversation', description: 'Show a message (Markdown) to the user, such as progress or an explanation.',
    parameters: obj({ message: { ...str('Message', 8000), minLength: 1 } }, ['message']) },
  { name: 'ask_user', kind: 'conversation', description: 'Ask the user a question and wait for the answer.',
    parameters: obj({ question: { ...str('Question', 2000), minLength: 1 } }, ['question']) },
  { name: 'finish_task', kind: 'conversation', description: 'Declare the task complete, only after checking the latest screenshot.',
    parameters: obj({
      summary: { ...str('What was accomplished', 4000), minLength: 1 },
      verified: { type: 'boolean', description: 'True only if a screenshot taken after the last action shows the result.' }
    }, ['summary', 'verified']) }
];

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
const MUTATING_KINDS = new Set(['mouse', 'keyboard']);

function toOpenAiTools(tools) {
  return tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

module.exports = { TOOLS, TOOL_MAP, MUTATING_KINDS, toOpenAiTools };
