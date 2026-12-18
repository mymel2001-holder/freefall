'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { DEFAULT_SETTINGS } = require('../../shared/constants');

const RANGES = {
  'ai.timeoutSeconds': [5, 600], 'ai.maxRetries': [0, 5], 'speech.silenceMs': [300, 4000], 'speech.sensitivity': [0, 1],
  'automation.moveDurationMs': [0, 3000], 'automation.maxSteps': [1, 100], 'automation.settleMs': [100, 10000],
  'automation.highlightMs': [500, 20000], 'automation.takeoverThresholdPx': [3, 200],
  'privacy.sampleIntervalMs': [500, 30000], 'privacy.changeThreshold': [0.0005, 0.5]
};
const ENUMS = {
  'ai.adapter': ['openai-compatible', 'azure-openai'],
  'ai.toolMode': ['auto', 'native', 'text'],
  'automation.confirmMode': ['consequential', 'every-action'],
  'appearance.theme': ['system', 'light', 'dark']
};

/** Keeps only known keys with the right type; anything else falls back to `base`. */
function sanitize(base, patch, prefix = '') {
  const out = {};
  for (const [key, current] of Object.entries(base)) {
    const name = prefix ? `${prefix}.${key}` : key;
    const next = patch?.[key];
    if (Array.isArray(current)) {
      out[key] = Array.isArray(next) ? next.filter((v) => typeof v === 'string').slice(0, 8) : [...current];
    } else if (current !== null && typeof current === 'object') {
      out[key] = sanitize(current, next, name);
    } else if (typeof next !== typeof current || (typeof next === 'number' && !Number.isFinite(next))) {
      out[key] = current;
    } else if (RANGES[name]) {
      out[key] = Math.min(RANGES[name][1], Math.max(RANGES[name][0], next));
    } else if (ENUMS[name] && !ENUMS[name].includes(next)) {
      out[key] = current;
    } else {
      out[key] = typeof next === 'string' ? next.slice(0, 4000) : next;
    }
  }
  return out;
}

class SettingsStore extends EventEmitter {
  constructor(filePath, { env = {} } = {}) {
    super();
    this.filePath = filePath;
    let stored = {};
    try {
      stored = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        // Keep the unreadable file for the user instead of silently overwriting it.
        try { fs.copyFileSync(filePath, `${filePath}.corrupt`); } catch { /* nothing to back up */ }
      }
    }
    const defaults = structuredClone(DEFAULT_SETTINGS);
    defaults.ai.baseUrl = env.FREEFALL_API_BASE_URL || '';
    defaults.ai.chatModel = env.FREEFALL_CHAT_MODEL || '';
    defaults.ai.visionModel = env.FREEFALL_VISION_MODEL || '';
    defaults.speech.binaryPath = env.FREEFALL_WHISPER_BIN || '';
    this.data = sanitize(defaults, stored);
  }

  get() {
    return structuredClone(this.data);
  }

  update(patch) {
    this.data = sanitize(this.data, patch);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.filePath);
    this.emit('change', this.get());
    return this.get();
  }
}

module.exports = { SettingsStore, sanitize };
