import { app, BrowserWindow, clipboard, ipcMain, nativeImage, safeStorage, screen } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsQR from 'jsqr';
import { readClipboardImage } from './clipboard-image.mjs';
import { deskAddress, pairingAddress, requestDesk } from './desk.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
let window;
let desk;
let pairing = false;
let runningCommand = false;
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

async function readQr() {
  const image = await readClipboardImage(clipboard, nativeImage);
  const { width, height } = image.getSize();
  const scaled = Math.max(width, height) > 1800 ? image.resize(width >= height ? { width: 1800 } : { height: 1800 }) : image;
  const size = scaled.getSize();
  const bitmap = scaled.toBitmap({ scaleFactor: 1 });
  const pixels = new Uint8ClampedArray(bitmap.length);
  for (let i = 0; i < bitmap.length; i += 4) {
    pixels[i] = bitmap[i + 2]; pixels[i + 1] = bitmap[i + 1];
    pixels[i + 2] = bitmap[i]; pixels[i + 3] = bitmap[i + 3];
  }
  const qr = jsQR(pixels, size.width, size.height);
  if (!qr) throw Error('No QR found. Use Win + Shift + S and capture just the pairing QR, including its white border.');
  try { return JSON.parse(qr.data); } catch { throw Error('That QR is not a LifeLIGHT pairing code'); }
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
    try {
      const data = JSON.parse(safeStorage.decryptString(fs.readFileSync(approval)));
      if (/^[a-f0-9]{64}$/.test(data.token)) desk = { ...deskAddress({ url: data.origin, fingerprint: data.fingerprint }), token: data.token };
    } catch { /* A missing or invalid approval requires pairing again. */ }
    const { maximized, ...bounds } = restorePlacement();
    window = new BrowserWindow({
      width: 500, height: 820, ...bounds, minWidth: 320, minHeight: 250,
      title: 'LifeLIGHT Remote', backgroundColor: '#101016', autoHideMenuBar: true,
      icon: path.join(root, 'assets', 'lifelight-icon.png'),
      webPreferences: { preload: path.join(root, 'preload.cjs'), sandbox: true, contextIsolation: true }
    });
    window.removeMenu();
    if (maximized) window.maximize();
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    for (const event of ['resize', 'move', 'maximize', 'unmaximize']) {
      window.on(event, () => {
        clearTimeout(placementTimer);
        placementTimer = setTimeout(savePlacement, 200);
      });
    }
    window.on('close', savePlacement);
    ipcMain.handle('remote:approved', () => Boolean(desk));
    ipcMain.handle('remote:pair', async (_event, name) => {
      if (pairing || runningCommand) throw Error('Finish the current desk request first');
      if (!safeStorage.isEncryptionAvailable()) throw Error('Windows credential storage is unavailable');
      pairing = true;
      try {
        const { code, ...address } = pairingAddress(await readQr());
        const { token } = await requestDesk(address, 'pair', { code, name: name?.trim() || os.hostname() });
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid desk approval');
        const next = { ...address, token };
        fs.writeFileSync(approval + '.tmp', safeStorage.encryptString(JSON.stringify(next)));
        fs.renameSync(approval + '.tmp', approval);
        desk = next;
      } finally { pairing = false; }
    });
    ipcMain.handle('remote:desk', async (_event, command) => {
      if (!desk) return { error: 'Pair at the desk first', status: 401 };
      if (command && (pairing || runningCommand)) return { error: 'Another desk request is in progress' };
      if (command) runningCommand = true;
      try { return { snapshot: await requestDesk(desk, command ? 'command' : 'state', command ?? undefined) }; }
      catch (error) { return { error: error.message, status: error.status }; }
      finally { if (command) runningCommand = false; }
    });
    window.loadFile(path.join(root, 'index.html'));
  });
}
app.on('window-all-closed', () => app.quit());
