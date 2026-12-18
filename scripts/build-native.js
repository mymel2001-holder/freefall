'use strict';
// Compiles the macOS input helper. Other platforms need no compile step.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'native', 'bin');
fs.mkdirSync(outDir, { recursive: true });

if (process.platform !== 'darwin') {
  console.log('[build:native] nothing to compile on', process.platform);
  process.exit(0);
}

const source = path.join(root, 'native', 'macos', 'input-helper.swift');
const output = path.join(outDir, 'freefall-input');
const upToDate = fs.existsSync(output) && fs.statSync(output).mtimeMs > fs.statSync(source).mtimeMs;
if (upToDate) process.exit(0);

try {
  execFileSync('swiftc', ['-O', source, '-o', output], { stdio: 'inherit' });
  console.log('[build:native] built', output);
} catch {
  console.error('[build:native] swiftc failed. Install the Xcode Command Line Tools: xcode-select --install');
  console.error('[build:native] The app will still run, but desktop automation will be unavailable.');
}
