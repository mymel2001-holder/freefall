'use strict';
// Maps each validated desktop tool to one adapter operation in desktop coordinates.
const { imageToDesktop, isInsideImage } = require('../desktop/coordinates');
const mouse = require('./mouse');
const keyboard = require('./keyboard');

const REGISTRY = {
  mouse_leftclick: mouse.click('left'),
  mouse_rightclick: mouse.click('right'),
  mouse_middleclick: mouse.click('middle'),
  mouse_move: mouse.move,
  mouse_drag_drop: mouse.drag,
  scroll: mouse.scroll,
  type_text: keyboard.typeText,
  press_key: keyboard.pressKey
};

class ActionError extends Error {}

/** Resolves screenshot coordinates to desktop points, rejecting anything off-screen. */
function resolvePoint(shots, displayId, x, y) {
  const shot = shots.find((s) => s.displayId === displayId);
  if (!shot) throw new ActionError(`Unknown display_id "${displayId}". Use one from the latest screenshot.`);
  if (!isInsideImage(x, y, shot)) throw new ActionError(`(${x}, ${y}) is outside the ${shot.width}x${shot.height} screenshot.`);
  return { shot, image: { x, y }, desktop: imageToDesktop(x, y, shot) };
}

module.exports = { REGISTRY, resolvePoint, ActionError };
