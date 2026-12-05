import https from 'node:https';
import tls from 'node:tls';

const secret = /^[a-f0-9]{64}$/;

export function deskAddress(data) {
  const url = new URL(data.url);
  const fingerprint = typeof data.fingerprint === 'string' ? data.fingerprint.replaceAll(':', '').toLowerCase() : '';
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash || !secret.test(fingerprint)) throw Error('Invalid LifeLIGHT desk address or certificate');
  return { origin: url.origin, fingerprint };
}

export function pairingAddress(data) {
  if (data?.type !== 'lifeac-pair-v1' || typeof data.code !== 'string' || !secret.test(data.code)) {
    throw Error('Use a LifeLIGHT pairing QR from the desk');
  }
  if (!Number.isFinite(data.expires) || Date.now() >= data.expires) throw Error('Generate a fresh QR at the desk');
  return { ...deskAddress(data), code: data.code };
}

export function requestDesk(desk, action, body) {
  const endpoint = new URL('/api/mobile/' + action, desk.origin);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const agent = new https.Agent();
  // A self-signed desk is trusted only after its exact QR certificate has been verified.
  // Do not give the HTTP request a socket until the check passes.
  agent.createConnection = (options, next) => {
    const socket = tls.connect({ ...options, rejectUnauthorized: false });
    const fail = error => { clearTimeout(timer); next(error); };
    const timer = setTimeout(() => socket.destroy(Error('Desk connection timed out')), 4000);
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const now = Date.now();
      if (cert.fingerprint256?.replaceAll(':', '').toLowerCase() !== desk.fingerprint ||
          !(Date.parse(cert.valid_from) <= now && now <= Date.parse(cert.valid_to))) {
        socket.destroy(Error('Desk certificate could not be verified. Pair again at the desk.'));
        return;
      }
      clearTimeout(timer);
      socket.removeListener('error', fail);
      next(null, socket);
    });
  };
  return new Promise((resolve, reject) => {
    const headers = desk.token ? { Authorization: 'Bearer ' + desk.token } : {};
    if (payload !== undefined) Object.assign(headers, {
      Origin: desk.origin, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload)
    });
    const req = https.request(endpoint, { method: payload === undefined ? 'GET' : 'POST', headers, agent }, res => {
      const chunks = [];
      let length = 0;
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 2_000_000) req.destroy(Error('Desk response exceeds the size limit'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        let result;
        try { result = JSON.parse(Buffer.concat(chunks)); } catch { /* Report the status below. */ }
        if (res.statusCode !== 200 || !result) {
          reject(Object.assign(Error(result?.error || 'Unexpected desk response'), { status: res.statusCode }));
        } else resolve(result);
      });
    });
    const timeout = setTimeout(() => req.destroy(Error('Desk request timed out')), 6500);
    req.on('error', reject);
    req.on('close', () => { clearTimeout(timeout); agent.destroy(); });
    req.end(payload);
  });
}
