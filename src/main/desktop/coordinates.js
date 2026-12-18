'use strict';
// Converts between screenshot pixels and desktop points. Each screenshot records the
// bounds of its display, so negative origins and mixed scale factors work.

function isInsideImage(x, y, shot) {
  return x >= 0 && y >= 0 && x < shot.width && y < shot.height;
}

function imageToDesktop(x, y, shot) {
  const { bounds } = shot;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    x: clamp(Math.round(bounds.x + (x / shot.width) * bounds.width), bounds.x, bounds.x + bounds.width - 1),
    y: clamp(Math.round(bounds.y + (y / shot.height) * bounds.height), bounds.y, bounds.y + bounds.height - 1)
  };
}

function lengthToDesktop(length, shot) {
  return (length / shot.width) * shot.bounds.width;
}

function rectContains(rect, point) {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

module.exports = { isInsideImage, imageToDesktop, lengthToDesktop, rectContains };
