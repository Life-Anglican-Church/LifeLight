import test from 'node:test';
import assert from 'node:assert/strict';
import { Controller } from '../controller.mjs';
import { readClipboardImage } from '../clipboard-image.mjs';
import { pairingAddress } from '../desk.mjs';
import { loadApproval, saveApproval } from '../approval.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fingerprint = 'ab'.repeat(32);
const home = { origin: 'https://127.0.0.1:4321', fingerprint, token: 'cd'.repeat(32) };
const peer = { url: 'https://127.0.0.1:4322/', role: 'backup', fingerprint };
const liveToken = 'ef'.repeat(24);
const state = { output: 'active', controlProtocol: 1, streamId: 'host-a', hostRole: 'primary',
  available: true, permission: 'operator', revision: 1, fixtures: [], scenes: [], folders: [], hosts: [peer] };

function setup() {
  const calls = [];
  let now = 0;
  let respond = (_, route, command) => route === 'state' || command.op !== 'controlMode' ? state
    : { ...state, control: command.live ? { mode: 'live', liveToken } : { mode: 'monitor' } };
  const controller = new Controller({ now: () => now, request: async (desk, route, command) => {
    calls.push({ desk, route, command });
    return respond(desk, route, command);
  } });
  controller.setDesk(home);
  return { controller, calls, time: n => { now = n; }, respond: fn => { respond = fn; } };
}

test('per-launch IDs, explicit authorisation, five-second renewal and 15-second expiry', async () => {
  const { controller: c, calls, time } = setup();
  assert.notEqual(c.clientId, new Controller().clientId);
  assert.match(c.clientId, /^[0-9a-f-]{36}$/);
  assert.equal((await c.refresh()).live, false);
  await c.command({ op: 'cue', revision: 1 });
  assert.equal(calls.length, 1);
  const armed = await c.goLive();
  assert.equal(armed.live, true);
  assert.equal(JSON.stringify(armed).includes(liveToken), false);
  assert.deepEqual(calls.at(-1).command, { op: 'controlMode', live: true, clientId: c.clientId, revision: 1 });
  time(4999);
  assert.equal(c.tick(), undefined);
  time(5000);
  assert.equal((await c.tick()).live, true);
  assert.equal(calls.at(-1).command.liveToken, liveToken);
  await c.command({ op: 'cue', revision: 1, clientId: 'override', liveToken: 'override' });
  assert.equal(calls.at(-1).command.clientId, c.clientId);
  assert.equal(calls.at(-1).command.liveToken, liveToken);
  time(20000);
  await c.command({ op: 'cue', revision: 1 });
  assert.equal(c.result().live, false);
  assert.equal(calls.length, 4);
});

test('network loss and failover discard grants, preserve pairing and never replay a cue', async () => {
  const { controller: c, calls, respond } = setup();
  await c.refresh();
  await c.goLive();
  respond((desk, route) => {
    if (desk.origin === home.origin) throw Error('Connection refused');
    assert.equal(route, 'state');
    assert.equal(desk.token, home.token);
    return { ...state, streamId: 'host-b', hostRole: 'backup' };
  });
  assert.match((await c.command({ op: 'cue', revision: 1 })).error, /not confirmed/);
  const backup = await c.refresh();
  assert.equal(backup.snapshot.hostRole, 'backup');
  assert.equal(backup.live, false);
  await c.command({ op: 'cue', revision: 1 });
  assert.equal(calls.filter(call => call.command?.op === 'cue').length, 1);
  assert.equal(calls.filter(call => call.command?.op === 'controlMode').length, 1);
});

test('renewal failure and host restart require another Go Live', async () => {
  const { controller: c, time, respond } = setup();
  await c.refresh();
  await c.goLive();
  respond(() => { throw Object.assign(Error('Monitor Mode · press Go Live'), { status: 403 }); });
  time(5000);
  assert.equal((await c.tick()).live, false);
  respond(() => ({ ...state, streamId: 'restarted' }));
  assert.equal((await c.refresh()).live, false);
});

test('stale and unavailable responses block changes, refresh and never replay', async () => {
  const { controller: c, respond, calls } = setup();
  await c.refresh();
  await c.goLive();
  respond(() => { throw Object.assign(Error('Show changed. Refresh and try again.'), { status: 409 }); });
  assert.equal((await c.command({ op: 'cue', revision: 1 })).status, 'stale');
  respond(() => ({ ...state, revision: 2 }));
  assert.equal((await c.refresh()).snapshot.revision, 2);
  await c.command({ op: 'cue', revision: 1 });
  assert.equal(calls.filter(call => call.command?.op === 'cue').length, 1);
  respond(() => ({ ...state, revision: 2, preview: true }));
  assert.equal((await c.refresh()).status, 'unavailable');
  assert.equal(c.result().live, false);
});

test('rejects old hosts and revoked credentials', async () => {
  const { controller: c, respond, calls } = setup();
  respond(() => ({ ...state, controlProtocol: undefined }));
  assert.equal((await c.refresh()).status, 'incompatible');
  assert.equal((await c.goLive()).live, false);
  assert.equal(calls.length, 1);
  respond(() => { throw Object.assign(Error('Device approval required'), { status: 401 }); });
  assert.equal((await c.refresh()).status, 'revoked');
});

test('switching to Monitor Mode invalidates pending Go Live responses', async () => {
  const { controller: c, respond } = setup();
  await c.refresh();
  let finish;
  respond(() => new Promise(resolve => { finish = resolve; }));
  const arming = c.goLive();
  await c.stop();
  finish({ ...state, control: { mode: 'live', liveToken } });
  assert.equal((await arming).live, false);
});

test('reads the modern Electron clipboard and keeps 0.1.1 pairing files compatible', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifelight-approval-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'desk-approval');
  const storage = { decryptString: value => value.toString(), encryptString: value => Buffer.from(value) };
  fs.writeFileSync(file, storage.encryptString(JSON.stringify(home)));
  assert.deepEqual(loadApproval(file, storage), { desk: home, peers: [] });
  saveApproval(file, storage, home, [{ origin: new URL(peer.url).origin, fingerprint }]);
  assert.equal(loadApproval(file, storage).peers.length, 1);
  const code = '98'.repeat(32);
  const qr = { type: 'lifeac-pair-v1', url: home.origin, fingerprint, code, expires: Date.now() + 10000 };
  const clipboard = { read: async () => [{ types: ['image/png'], getType: async () => new Blob([JSON.stringify(qr)]) }] };
  const image = await readClipboardImage(clipboard, { createFromBuffer: bytes => ({ bytes, isEmpty: () => false }) });
  assert.equal(pairingAddress(JSON.parse(image.bytes)).code, code);
  await assert.rejects(readClipboardImage({ read: async () => [] }, {}), /Copy a screenshot/);
});
