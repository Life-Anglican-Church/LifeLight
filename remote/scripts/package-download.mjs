import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const [installer, output] = process.argv.slice(2);
const name = path.basename(installer ?? '');
if (!output || !/^LifeLIGHT-Remote-Setup-\d+\.\d+\.\d+-x64\.exe$/.test(name)) {
  throw Error('Usage: node scripts/package-download.mjs <versioned installer.exe> <new output folder>');
}

const size = 45 * 1024 * 1024;
const hash = createHash('sha256');
const parts = [];
fs.mkdirSync(output);
const fd = fs.openSync(installer, 'r');
try {
  const buffer = Buffer.alloc(size);
  while (true) {
    const bytes = fs.readSync(fd, buffer, 0, size, null);
    if (!bytes) break;
    const name = 'installer.part' + String(parts.length).padStart(2, '0');
    const part = buffer.subarray(0, bytes);
    hash.update(part);
    fs.writeFileSync(path.join(output, name), part);
    parts.push(name);
  }
} finally { fs.closeSync(fd); }
if (!parts.length) throw Error('Installer is empty');

const sha = hash.digest('hex');
const join = parts.map(part => '"' + part + '"').join('+');
fs.writeFileSync(path.join(output, 'Build installer.cmd'), [
  '@echo off', 'setlocal', 'cd /d "%~dp0"', 'copy /b /y ' + join + ' "' + name + '" >nul',
  'if errorlevel 1 (', '  echo Could not reconstruct the installer. Extract the entire ZIP first.',
  '  pause', '  exit /b 1', ')', 'echo Installer ready. Run ' + name + ' in this folder.', 'pause', ''
].join('\r\n'));
fs.writeFileSync(path.join(output, 'README.md'), [
  '# LifeLIGHT Remote for Windows x64', '',
  'Extract the entire ZIP, run **Build installer.cmd**, then run **' + name + '** from the same folder.', '',
  'Installer SHA-256: ' + sha, ''
].join('\n'));
console.log(sha);
