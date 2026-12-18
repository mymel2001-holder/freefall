'use strict';
// Renders the original Freefall mark to assets/icon.png.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect x="96" y="96" width="832" height="832" rx="190" fill="#3457d5"/>
<path d="M512 262c-154 0-276 107-276 240h552c0-133-122-240-276-240Z" fill="#fff"/>
<path d="M248 514 512 790 776 514M400 514 512 790 624 514" fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1024, height: 1024, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,<body style="margin:0;background:transparent">${encodeURIComponent(svg)}</body>`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const image = (await win.webContents.capturePage()).resize({ width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, '..', 'assets', 'icon.png'), image.toPNG());
  app.quit();
});
