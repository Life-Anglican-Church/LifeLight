import fs from 'node:fs';
import { deskAddress } from './desk.mjs';

export function loadApproval(file, safeStorage) {
  try {
    const data = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) return null;
    const desk = { ...deskAddress({ url: data.origin, fingerprint: data.fingerprint }), token: data.token };
    const peers = Array.isArray(data.peers) ? data.peers.slice(0, 3).flatMap(peer => {
      try { return [deskAddress({ url: peer.origin, fingerprint: peer.fingerprint })]; }
      catch { return []; }
    }) : [];
    return { desk, peers };
  } catch { return null; }
}

export function saveApproval(file, safeStorage, { origin, fingerprint, token }, peers) {
  fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify({ origin, fingerprint, token, peers })));
  fs.renameSync(file + '.tmp', file);
}
