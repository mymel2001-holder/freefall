'use strict';
const fs = require('node:fs');
const path = require('node:path');

/**
 * API key storage backed by the OS keychain via Electron safeStorage.
 * If no secure backend exists the key is held in memory only, never written in plaintext.
 */
class CredentialStore {
  constructor(filePath, safeStorage, { env = {} } = {}) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.envKey = env.FREEFALL_API_KEY || '';
    this.memoryKey = '';
  }

  isSecureAvailable() {
    if (!this.safeStorage.isEncryptionAvailable()) return false;
    // On Linux without a keyring Electron falls back to a hardcoded key.
    return this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }

  setApiKey(key) {
    this.clear();
    if (!key) return { persisted: false };
    if (!this.isSecureAvailable()) {
      this.memoryKey = key;
      return { persisted: false };
    }
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, this.safeStorage.encryptString(key), { mode: 0o600 });
    return { persisted: true };
  }

  getApiKey() {
    if (this.memoryKey) return this.memoryKey;
    try {
      return this.safeStorage.decryptString(fs.readFileSync(this.filePath));
    } catch {
      return this.envKey;
    }
  }

  clear() {
    this.memoryKey = '';
    fs.rmSync(this.filePath, { force: true });
  }
}

module.exports = { CredentialStore };
