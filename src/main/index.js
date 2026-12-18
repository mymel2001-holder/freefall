'use strict';
const path = require('node:path');
const electron = require('electron');
const { registerScheme, handleProtocol } = require('./protocol');
const { loadEnv } = require('./loadEnv');

const { app, protocol } = electron;

// Lets tests run against an isolated profile.
if (process.env.FREEFALL_USER_DATA) app.setPath('userData', process.env.FREEFALL_USER_DATA);

registerScheme(protocol);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let application;
  app.whenReady().then(() => {
    handleProtocol(protocol, path.join(__dirname, '..'));
    const env = app.isPackaged ? process.env : loadEnv(path.join(__dirname, '..', '..', '.env'));
    application = require('./app').createApp(electron, env);
    application.start();
  });
  app.on('second-instance', () => application?.show());
  app.on('activate', () => application?.show());
  app.on('before-quit', () => application?.shutdown());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
