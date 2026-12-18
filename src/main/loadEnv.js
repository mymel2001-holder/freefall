'use strict';
const fs = require('node:fs');

/** Reads FREEFALL_* defaults from a local .env (development convenience only). */
function loadEnv(file, base = process.env) {
  const env = { ...base };
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(FREEFALL_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && match[2] && env[match[1]] === undefined) env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  } catch { /* .env is optional */ }
  return env;
}

module.exports = { loadEnv };
