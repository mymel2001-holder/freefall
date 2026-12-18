'use strict';
// Compares tiny grayscale thumbnails in memory. Nothing here is uploaded or saved.
const { EventEmitter } = require('node:events');

const SIGNATURE_WIDTH = 160;
const SIGNATURE_HEIGHT = 90;

function toSignature(bgra, mask = []) {
  const out = new Uint8Array(bgra.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = (bgra[i * 4] * 29 + bgra[i * 4 + 1] * 150 + bgra[i * 4 + 2] * 77) >> 8;
  // Blank out our own windows so they never count as change. Mask rects are 0..1 fractions.
  for (const rect of mask) {
    for (let y = Math.max(0, Math.floor(rect.y * SIGNATURE_HEIGHT)); y < Math.min(SIGNATURE_HEIGHT, Math.ceil((rect.y + rect.height) * SIGNATURE_HEIGHT)); y++) {
      for (let x = Math.max(0, Math.floor(rect.x * SIGNATURE_WIDTH)); x < Math.min(SIGNATURE_WIDTH, Math.ceil((rect.x + rect.width) * SIGNATURE_WIDTH)); x++) {
        out[y * SIGNATURE_WIDTH + x] = 0;
      }
    }
  }
  return out;
}

/** Fraction of pixels that differ noticeably, optionally limited to a region (0..1). */
function diffRatio(a, b, region, tolerance = 18) {
  if (!a || !b || a.length !== b.length) return 1;
  const x0 = region ? Math.max(0, Math.floor(region.x * SIGNATURE_WIDTH)) : 0;
  const y0 = region ? Math.max(0, Math.floor(region.y * SIGNATURE_HEIGHT)) : 0;
  const x1 = region ? Math.min(SIGNATURE_WIDTH, Math.ceil((region.x + region.width) * SIGNATURE_WIDTH)) : SIGNATURE_WIDTH;
  const y1 = region ? Math.min(SIGNATURE_HEIGHT, Math.ceil((region.y + region.height) * SIGNATURE_HEIGHT)) : SIGNATURE_HEIGHT;
  let changed = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * SIGNATURE_WIDTH + x;
      if (Math.abs(a[i] - b[i]) > tolerance) changed++;
    }
  }
  return changed / Math.max(1, (x1 - x0) * (y1 - y0));
}

const combinedDiff = (before, after) =>
  Math.max(...after.map((s) => diffRatio(before.find((b) => b.displayId === s.displayId)?.signature, s.signature)));

/**
 * Samples the screen and emits "changed" once a meaningful change has settled
 * (debounced: the frame must stop moving first).
 */
class ScreenChangeDetector extends EventEmitter {
  constructor({ sample, getOptions }) {
    super();
    this.sample = sample;
    this.getOptions = getOptions;
    this.timer = null;
  }

  start() {
    this.stop();
    this.baseline = null;
    this.previous = null;
    const tick = async () => {
      const current = this.timer;
      try {
        await this.tick();
      } catch (error) {
        this.emit('error-sample', error);
      }
      if (this.timer === current) this.timer = setTimeout(tick, this.getOptions().sampleIntervalMs);
    };
    this.timer = setTimeout(tick, 0);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    this.baseline = null;
    this.previous = null;
  }

  async tick() {
    const frames = await this.sample();
    const { changeThreshold } = this.getOptions();
    if (!this.baseline) {
      this.baseline = frames;
    } else if (combinedDiff(this.baseline, frames) >= changeThreshold && combinedDiff(this.previous, frames) < changeThreshold) {
      this.baseline = frames;
      this.emit('changed', frames);
    }
    this.previous = frames;
  }

  /** Resolves once two consecutive samples match, or after timeoutMs. */
  async waitForStable({ signal, settleMs, timeoutMs = 6000 }) {
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const deadline = Date.now() + timeoutMs;
    await pause(settleMs);
    let last = await this.sample();
    while (!signal?.aborted && Date.now() < deadline) {
      await pause(250);
      const next = await this.sample();
      if (combinedDiff(last, next) < this.getOptions().changeThreshold) return;
      last = next;
    }
  }
}

module.exports = { ScreenChangeDetector, toSignature, diffRatio, SIGNATURE_WIDTH, SIGNATURE_HEIGHT };
