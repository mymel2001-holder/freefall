'use strict';
const path = require('node:path');
const { EVENT_CHANNEL } = require('../../shared/constants');
const { rectContains } = require('../desktop/coordinates');

const ORIGIN = 'app://freefall';
const PANEL = { width: 420, height: 700, collapsedHeight: 76 };

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Owns the assistant panel, the control pill and the click-through overlays. */
class WindowManager {
  constructor({ electron, settings, preload }) {
    this.electron = electron;
    this.settings = settings;
    this.preload = preload;
    this.panel = null;
    this.pill = null;
    this.overlays = new Map();
    this.expandedHeight = PANEL.height;
    this.quitting = false;
  }

  #create(page, options, role) {
    const win = new this.electron.BrowserWindow({
      show: false,
      ...options,
      webPreferences: {
        preload: this.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: true,
        backgroundThrottling: false
      }
    });
    win.role = role;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.loadURL(`${ORIGIN}/renderer/${page}`);
    return win;
  }

  createPanel() {
    if (this.panel) return this.panel;
    const mac = process.platform === 'darwin';
    const area = this.electron.screen.getPrimaryDisplay().workArea;
    this.panel = this.#create('app/index.html', {
      width: PANEL.width,
      height: Math.min(PANEL.height, area.height - 40),
      x: area.x + area.width - PANEL.width - 20,
      y: area.y + 20,
      minWidth: 360,
      minHeight: PANEL.collapsedHeight,
      title: 'Freefall',
      // A non-activating panel lets the target app stay active while you type here.
      ...(mac ? { type: 'panel', titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 18 } } : { autoHideMenuBar: true }),
      backgroundColor: this.electron.nativeTheme.shouldUseDarkColors ? '#17181c' : '#f7f7f8'
    }, 'panel');
    const panel = this.panel;
    panel.once('ready-to-show', () => panel.show());
    panel.setContentProtection(true);
    this.applyAlwaysOnTop();
    panel.on('close', (event) => {
      if (!this.quitting && mac) { event.preventDefault(); panel.hide(); }
    });
    panel.on('closed', () => {
      this.panel = null;
      if (!this.quitting && !mac) this.electron.app.quit();
    });
    return panel;
  }

  applyAlwaysOnTop() {
    this.panel?.setAlwaysOnTop(this.settings.get().appearance.alwaysOnTop, 'floating');
  }

  togglePanel() {
    if (!this.panel) return this.createPanel();
    if (this.panel.isVisible()) this.panel.hide();
    else this.panel.show();
  }

  setCollapsed(collapsed) {
    if (!this.panel) return;
    const [width, height] = this.panel.getSize();
    if (collapsed && height > PANEL.collapsedHeight) this.expandedHeight = height;
    this.panel.setSize(width, collapsed ? PANEL.collapsedHeight : this.expandedHeight, false);
  }

  send(event) {
    for (const win of [this.panel, this.pill]) {
      if (win && !win.isDestroyed()) win.webContents.send(EVENT_CHANNEL, event);
    }
  }

  setPillVisible(visible) {
    if (!visible) return void this.pill?.hide();
    const area = this.electron.screen.getPrimaryDisplay().workArea;
    const width = 380;
    if (!this.pill) {
      const pill = this.#create('overlays/pill.html', {
        width, height: 52, x: Math.round(area.x + (area.width - width) / 2), y: area.y + 8,
        frame: false, transparent: true, resizable: false, hasShadow: false, skipTaskbar: true,
        focusable: false, ...(process.platform === 'darwin' ? { type: 'panel' } : {})
      }, 'pill');
      pill.setAlwaysOnTop(true, 'screen-saver');
      pill.setContentProtection(true);
      pill.on('closed', () => { this.pill = null; });
      pill.once('ready-to-show', () => { pill.showInactive(); this.onPillReady?.(); });
      this.pill = pill;
    } else {
      this.pill.showInactive();
    }
  }

  #overlayFor(display) {
    let entry = this.overlays.get(display.id);
    if (entry) return entry;
    const win = this.#create('overlays/overlay.html', {
      ...display.bounds,
      frame: false, transparent: true, resizable: false, movable: false, hasShadow: false,
      focusable: false, skipTaskbar: true, enableLargerThanScreen: true
    }, 'overlay');
    // Purely visual: never intercepts clicks meant for the app underneath.
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.setContentProtection(true);
    const ready = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    entry = { win, ready, display };
    this.overlays.set(display.id, entry);
    win.on('closed', () => this.overlays.delete(display.id));
    return entry;
  }

  async #drawOn(point, payload) {
    const display = this.electron.screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) });
    const { win, ready } = this.#overlayFor(display);
    await ready;
    if (win.isDestroyed()) return;
    win.setBounds(display.bounds);
    const origin = win.getBounds();
    const local = (p) => ({ x: p.x - origin.x, y: p.y - origin.y });
    win.showInactive();
    win.webContents.send(EVENT_CHANNEL, {
      ...payload,
      point: local(point),
      to: payload.to ? local(payload.to) : undefined,
      points: payload.points?.map(local),
      reduceMotion: this.settings.get().appearance.reduceMotion
    });
  }

  overlayApi() {
    return {
      target: (point, to, label) => this.#drawOn(point, { type: 'target', to, label }),
      circle: (point, radius, label, durationMs) => this.#drawOn(point, { type: 'circle', radius, label, durationMs }),
      shape: (shape, points, label, durationMs) => this.#drawOn(points[0], { type: 'shape', shape, points, label, durationMs }),
      clear: () => {
        // Circles and shapes fade by themselves; only the action cursor is removed.
        for (const { win } of this.overlays.values()) {
          if (!win.isDestroyed()) win.webContents.send(EVENT_CHANNEL, { type: 'clear-target' });
        }
      }
    };
  }

  destroyOverlays() {
    for (const { win } of this.overlays.values()) if (!win.isDestroyed()) win.destroy();
    this.overlays.clear();
  }

  #ownWindows() {
    return [this.panel, this.pill].filter((w) => w && !w.isDestroyed() && w.isVisible());
  }

  /** Window-related services used by the executor and screenshot manager. */
  automationApi() {
    return {
      ownPids: () => new Set([process.pid, ...this.electron.app.getAppMetrics().map((m) => m.pid)]),
      releaseFocus: async () => {
        const focused = this.electron.BrowserWindow.getFocusedWindow();
        if (!focused) return;
        if (process.platform === 'darwin') {
          this.electron.app.hide(); // hands activation back to the previous app
          await delay(120);
          this.panel?.showInactive();
        } else {
          focused.blur();
        }
        await delay(150);
      },
      // Never click our own UI (including the confirm button): get out of the way first.
      prepare: async (point) => {
        const covering = this.#ownWindows().filter((w) => rectContains(w.getBounds(), point));
        if (!covering.length) return null;
        covering.forEach((w) => w.hide());
        await delay(150);
        return () => covering.forEach((w) => !w.isDestroyed() && w.showInactive());
      },
      hideForCapture: async () => {
        const panel = this.panel;
        if (!panel?.isVisible() || process.platform === 'linux') return null;
        panel.setOpacity(0);
        await delay(90);
        return () => !panel.isDestroyed() && panel.setOpacity(1);
      },
      maskFor: (display) => this.#ownWindows().map((w) => {
        const b = w.getBounds();
        const d = display.bounds;
        return { x: (b.x - d.x) / d.width, y: (b.y - d.y) / d.height, width: b.width / d.width, height: b.height / d.height };
      })
    };
  }
}

module.exports = { WindowManager, ORIGIN };
