'use strict';
const { ScreenChangeDetector, toSignature, diffRatio, SIGNATURE_WIDTH, SIGNATURE_HEIGHT } = require('./screenChangeDetector');

const MAX_DIMENSION = 1440;
const TARGET_CHANGE_RATIO = 0.12;

/** Captures displays. Images live only in memory and are replaced by the next capture. */
class ScreenshotManager {
  constructor({ electron, settings, permissions, windows }) {
    this.electron = electron;
    this.settings = settings;
    this.permissions = permissions;
    this.windows = windows;
    this.shots = [];
    this.detector = new ScreenChangeDetector({
      sample: () => this.sample(),
      getOptions: () => this.settings.get().privacy
    });
  }

  lastShots() {
    return this.shots;
  }

  clear() {
    this.shots = [];
    this.detector.stop();
  }

  async #grab(maxDimension) {
    const status = this.permissions.screenStatus();
    if (status === 'denied' || status === 'restricted') {
      throw new Error('Screen Recording permission is denied. Enable it in System Settings, then restart Freefall.');
    }
    const { screen, desktopCapturer } = this.electron;
    const displays = screen.getAllDisplays();
    const largest = Math.max(...displays.map((d) => Math.max(d.size.width, d.size.height) * d.scaleFactor));
    const edge = Math.min(maxDimension, Math.round(largest));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: edge, height: edge } });
    const primaryId = screen.getPrimaryDisplay().id;
    const frames = [];
    for (const [index, display] of displays.entries()) {
      const source = sources.find((s) => s.display_id === String(display.id)) || (sources.length === displays.length ? sources[index] : null);
      if (!source || source.thumbnail.isEmpty()) continue;
      frames.push({ display, image: source.thumbnail, primary: display.id === primaryId });
    }
    if (!frames.length) {
      throw new Error('No screen image was returned. Check the Screen Recording permission.');
    }
    return frames;
  }

  #signature(image, display) {
    const small = image.resize({ width: SIGNATURE_WIDTH, height: SIGNATURE_HEIGHT, quality: 'good' });
    return toSignature(small.toBitmap(), this.windows.maskFor(display));
  }

  /** Low-resolution frames for change detection only. Never transmitted. */
  async sample() {
    const frames = await this.#grab(320);
    return frames.map((f) => ({ displayId: String(f.display.id), signature: this.#signature(f.image, f.display) }));
  }

  /** @returns {Promise<import('../../shared/types').Screenshot[]>} */
  async capture({ signal } = {}) {
    const hide = this.settings.get().automation.hidePanelDuringCapture;
    const restore = hide ? await this.windows.hideForCapture() : null;
    try {
      const frames = await this.#grab(MAX_DIMENSION);
      if (signal?.aborted) return [];
      this.shots = frames.map(({ display, image, primary }) => {
        const size = image.getSize();
        return {
          displayId: String(display.id),
          width: size.width,
          height: size.height,
          bounds: { ...display.bounds },
          scaleFactor: display.scaleFactor,
          primary,
          dataUrl: `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`,
          signature: this.#signature(image, display)
        };
      });
      return this.shots;
    } finally {
      restore?.();
    }
  }

  async waitForStable({ signal }) {
    await this.detector.waitForStable({ signal, settleMs: this.settings.get().automation.settleMs });
  }

  /** True if the area around a target differs from the screenshot the model saw. */
  async hasTargetChanged(shot, point) {
    const frames = await this.sample();
    const current = frames.find((f) => f.displayId === shot.displayId);
    if (!current) return true;
    const region = { x: point.x / shot.width - 0.03, y: point.y / shot.height - 0.04, width: 0.06, height: 0.08 };
    return diffRatio(shot.signature, current.signature, region, 40) > TARGET_CHANGE_RATIO;
  }
}

module.exports = { ScreenshotManager };
