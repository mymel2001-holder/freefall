'use strict';
// macOS 27 (Golden Gate) renamed the Accessibility privacy list.

/** @param {string} [version] e.g. "27.2.1"; unknown versions get both names. */
function accessibilityPaneName(version = process.getSystemVersion?.()) {
  const major = Number.parseInt(version, 10);
  if (!major) return 'Device Control and Data Access (called Accessibility before macOS 27)';
  return major >= 27 ? 'Device Control and Data Access' : 'Accessibility';
}

module.exports = { accessibilityPaneName };
