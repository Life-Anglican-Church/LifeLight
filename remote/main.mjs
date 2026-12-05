import { app, BrowserWindow, clipboard, ipcMain, nativeImage, powerMonitor, safeStorage, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPairingQr } from './clipboard-image.mjs';
import { pairingAddress, requestDesk } from './desk.mjs';
import { Controller, advertisedDesks } from './controller.mjs';
import { loadApproval, saveApproval } from './approval.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
let window;
let pairing = false;
let placementTimer;
let placementFile;

function savePlacement() {
  if (!window || window.isDestroyed() || window.isMinimized()) return;
  const data = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
  try { fs.writeFileSync(placementFile, JSON.stringify(data)); } catch { /* Window placement is optional. */ }
}

function restorePlacement() {
  try {
    const data = JSON.parse(fs.readFileSync(placementFile, 'utf8'));
    const { x, y, width, height } = data.bounds;
    if (![x, y, width, height].every(Number.isInteger) || width < 320 || height < 250) return {};
    const { workArea } = screen.getDisplayMatching(data.bounds);
    const fittedWidth = Math.min(width, workArea.width);
    const fittedHeight = Math.min(height, workArea.height);
    return {
      x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - fittedWidth)),
      y: Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - fittedHeight)),
      width: fittedWidth, height: fittedHeight, maximized: data.maximized === true
    };
  } catch { return {}; }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    const approval = path.join(app.getPath('userData'), 'desk-approval');
    placementFile = path.join(app.getPath('userData'), 'window.json');
    let saved = loadApproval(approval, safeStorage);
    const controller = new Controller({ savePeers(peers) {
      if (!saved) return;
      try { saveApproval(approval, safeStorage, saved.desk, peers); } catch { /* Failover still works in this session. */ }
    } });
    if (saved) controller.setDesk(saved.desk, saved.peers);
    const timer = setInterval(() => controller.tick(), 250);
    powerMonitor.on('suspend', () => controller.monitor());
    const { maximized, ...bounds } = restorePlacement();
    window = new BrowserWindow({
      width: 500, height: 820, ...bounds, minWidth: 320, minHeight: 250,
      title: 'LifeLIGHT Remote ' + app.getVersion(), backgroundColor: '#101016', autoHideMenuBar: true,
      icon: path.join(root, 'assets', 'lifelight-icon.png'),
      webPreferences: { preload: path.join(root, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false }
    });
    window.removeMenu();
    if (maximized) window.maximize();
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('page-title-updated', event => event.preventDefault());
    window.webContents.on('will-navigate', event => event.preventDefault());
    for (const event of ['resize', 'move', 'maximize', 'unmaximize']) {
      window.on(event, () => {
        clearTimeout(placementTimer);
        placementTimer = setTimeout(savePlacement, 200);
      });
    }
    window.on('close', () => {
      savePlacement();
      controller.monitor();
      clearInterval(timer);
    });
    window.webContents.on('render-process-gone', () => controller.monitor());
    window.webContents.on('did-start-loading', () => controller.monitor());
    ipcMain.handle('remote:approved', () => Boolean(saved));
    ipcMain.handle('remote:pair', async (_event, name) => {
      if (pairing || controller.busy) throw Error('Finish the current desk request first');
      if (!safeStorage.isEncryptionAvailable()) throw Error('Windows credential storage is unavailable');
      pairing = true;
      try {
        const { code, ...address } = pairingAddress(await readPairingQr(clipboard, nativeImage));
        await controller.stop();
        const { token, hosts } = await requestDesk(address, 'pair', { code, name: name?.trim() || os.hostname() });
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid desk approval');
        const next = { ...address, token };
        const peers = advertisedDesks(hosts);
        saveApproval(approval, safeStorage, next, peers);
        saved = { desk: next, peers };
        controller.setDesk(next, peers);
      } finally { pairing = false; }
    });
    ipcMain.handle('remote:state', () => pairing ? controller.result() : controller.refresh());
    ipcMain.handle('remote:mode', (_event, live) => live === true && !pairing ? controller.goLive() : controller.stop());
    ipcMain.handle('remote:command', (_event, command) => pairing ? controller.result() : controller.command(command));
    window.loadFile(path.join(root, 'index.html'));
  });
}
app.on('window-all-closed', () => app.quit());
