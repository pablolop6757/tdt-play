'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, shell, dialog } = require('electron');

let mainWindow = null;
let serverHandle = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createWindow() {
  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  process.env.TDTPLAY_DATA_DIR = userDataDir;
  process.env.HOST = '127.0.0.1';

  const { startServer } = require('./app-core/server');
  serverHandle = await startServer(0);

  const iconPath = path.join(__dirname, 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 860,
    minHeight: 600,
    title: 'TDT Play — Developed by Pablo.L',
    backgroundColor: '#080b12',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${serverHandle.port}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (err) {
    dialog.showErrorBox('Error al iniciar TDT Play', err && err.message ? err.message : String(err));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (serverHandle && serverHandle.server) {
    try { serverHandle.server.close(); } catch { /* ignore */ }
  }
  app.quit();
});
