'use strict';
const path = require('node:path');

/** Picks the input adapter for the current platform. */
function createAdapter({ platform = process.platform, nativeDir, scriptDir, screen }) {
  if (platform === 'darwin') {
    const { MacAdapter } = require('./macos');
    return new MacAdapter({ helperPath: path.join(nativeDir, 'freefall-input') });
  }
  if (platform === 'win32') {
    const { WindowsAdapter } = require('./windows');
    return new WindowsAdapter({ scriptPath: path.join(scriptDir, 'input-helper.ps1'), screen });
  }
  const { LinuxAdapter } = require('./linux');
  return new LinuxAdapter();
}

module.exports = { createAdapter };
