'use strict';
// Local transcription. An engine only needs `locate()` and `transcribe(samples, options)`,
// so another local Whisper implementation can be swapped in.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SAMPLE_RATE = 16000;
const MAX_SECONDS = 60;

function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buffer;
}

// Whisper emits these for silence or noise.
const NOISE = /^[\s.,!?-]*$|^[[(*].*[\])*]$/;
const HALLUCINATIONS = new Set(['you', 'thank you.', 'thanks for watching!', 'thank you for watching.', 'bye.']);

function cleanTranscript(text) {
  const joined = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !NOISE.test(l)).join(' ').trim();
  return HALLUCINATIONS.has(joined.toLowerCase()) ? '' : joined;
}

class WhisperCppEngine {
  constructor({ getBinaryPath = () => '', extraDirs = [], env = process.env } = {}) {
    this.id = 'whisper.cpp';
    this.getBinaryPath = getBinaryPath;
    this.extraDirs = extraDirs;
    this.env = env;
  }

  locate() {
    const configured = this.getBinaryPath();
    if (configured) return fs.existsSync(configured) ? configured : null;
    const names = process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'whisper-cpp'];
    // Desktop apps launched from the dock do not inherit the shell PATH.
    const dirs = [...this.extraDirs, ...(this.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
    for (const dir of dirs) {
      for (const name of names) {
        if (!dir) continue;
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return null;
  }

  async transcribe(samples, { modelPath, language = 'auto', signal } = {}) {
    const binary = this.locate();
    if (!binary) throw new Error('whisper.cpp was not found. Install it (macOS: brew install whisper-cpp) or set its path in Settings.');
    if (!modelPath || !fs.existsSync(modelPath)) throw new Error('The selected Whisper model is not installed. Download it in Settings.');
    if (!samples.length || samples.length > SAMPLE_RATE * MAX_SECONDS) throw new Error('Audio clip has an unsupported length.');
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'freefall-'));
    const wav = path.join(directory, 'utterance.wav');
    try {
      await fs.promises.writeFile(wav, encodeWav(samples), { mode: 0o600 });
      const english = /\.en\.bin$/.test(modelPath);
      const args = ['-m', modelPath, '-f', wav, '-l', english ? 'en' : language || 'auto', '-nt', '-np'];
      const stdout = await new Promise((resolve, reject) => {
        execFile(binary, args, { timeout: 120000, maxBuffer: 1 << 20, signal }, (error, out, err) => {
          if (error) reject(new Error(`Transcription failed: ${(err || error.message).trim().split('\n').pop()}`));
          else resolve(out);
        });
      });
      return cleanTranscript(stdout);
    } finally {
      await fs.promises.rm(directory, { recursive: true, force: true });
    }
  }
}

module.exports = { WhisperCppEngine, encodeWav, cleanTranscript, SAMPLE_RATE };
