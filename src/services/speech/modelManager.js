'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MODELS = [
  { id: 'tiny.en', label: 'Tiny (English)', sizeMb: 75, note: 'Fastest' },
  { id: 'tiny', label: 'Tiny (multilingual)', sizeMb: 75, note: 'Fastest' },
  { id: 'base.en', label: 'Base (English)', sizeMb: 142, note: 'Recommended' },
  { id: 'base', label: 'Base (multilingual)', sizeMb: 142, note: 'Recommended' },
  { id: 'small.en', label: 'Small (English)', sizeMb: 466, note: 'More accurate' },
  { id: 'small', label: 'Small (multilingual)', sizeMb: 466, note: 'More accurate' },
  { id: 'medium', label: 'Medium (multilingual)', sizeMb: 1500, note: 'Slow' },
  { id: 'large-v3-turbo', label: 'Large v3 Turbo', sizeMb: 1620, note: 'Most accurate' }
];
const BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const GGML_MAGIC = 'lmgg'; // 0x67676d6c little-endian

class ModelManager {
  constructor(directory, { fetchImpl = fetch } = {}) {
    this.directory = directory;
    this.fetch = fetchImpl;
    this.download = null;
  }

  pathFor(id) {
    if (!MODELS.some((m) => m.id === id)) throw new Error('Unknown model.');
    return path.join(this.directory, `ggml-${id}.bin`);
  }

  resolve({ model, customModelPath }) {
    if (model === 'custom') return customModelPath;
    try { return this.pathFor(model); } catch { return ''; }
  }

  list() {
    return MODELS.map((m) => ({ ...m, installed: fs.existsSync(this.pathFor(m.id)) }));
  }

  /** Downloads a model (needs internet once). Partial files never count as installed. */
  async fetchModel(id, onProgress) {
    if (this.download) throw new Error('A model download is already running.');
    const target = this.pathFor(id);
    const partial = `${target}.part`;
    const controller = new AbortController();
    this.download = controller;
    try {
      await fs.promises.mkdir(this.directory, { recursive: true });
      const response = await this.fetch(`${BASE_URL}/ggml-${id}.bin`, { signal: controller.signal });
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      const total = Number(response.headers.get('content-length')) || 0;
      let received = 0;
      let lastPercent = -1;
      const source = Readable.fromWeb(response.body);
      source.on('data', (chunk) => {
        received += chunk.length;
        const percent = total ? Math.floor((received / total) * 100) : 0;
        if (percent !== lastPercent) { lastPercent = percent; onProgress?.(percent); }
      });
      await pipeline(source, fs.createWriteStream(partial), { signal: controller.signal });
      if (total && received !== total) throw new Error('Download was incomplete.');
      const handle = await fs.promises.open(partial, 'r');
      const magic = Buffer.alloc(4);
      await handle.read(magic, 0, 4, 0);
      await handle.close();
      if (magic.toString('latin1') !== GGML_MAGIC) throw new Error('The downloaded file is not a Whisper model.');
      await fs.promises.rename(partial, target);
      return target;
    } finally {
      await fs.promises.rm(partial, { force: true });
      this.download = null;
    }
  }

  cancel() {
    this.download?.abort();
  }
}

module.exports = { ModelManager, MODELS };
