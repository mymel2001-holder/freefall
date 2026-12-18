'use strict';
// Without a signing certificate electron-builder leaves Electron's original signature on
// the macOS app: identifier "Electron" and no sealed resources. macOS then cannot match
// a granted permission to the app. An ad-hoc signature over the whole bundle fixes that.
// A real certificate, when configured, re-signs after this hook.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
