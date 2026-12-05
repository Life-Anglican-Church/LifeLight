import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Controller } from '../controller.mjs';
import { readPairingQr } from '../clipboard-image.mjs';
import { pairingAddress, requestDesk } from '../desk.mjs';

const root = process.env.LIFELIGHT_HOST_CHECKOUT;
const fromHost = file => import(pathToFileURL(path.join(root, file)).href);

test('Windows Remote interoperates with the maintained host over pinned HTTPS', {
  skip: !root && 'Set LIFELIGHT_HOST_CHECKOUT to a Lighting checkout'
}, async t => {
  const [{createApp}, {SimTransport}, {default: qrcode}] = await Promise.all([
    fromHost('src/server.mjs'), fromHost('src/transport.mjs'), fromHost('web/vendor/qrcode.js')
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifelight-win-host-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cert = path.join(dir, 'lan.pfx.cer');
  const key = path.join(dir, 'test.key');
  const password = 'local-simulated-host-test';
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', key, '-in', cert,
    '-out', path.join(dir, 'lan.pfx'), '-passout', 'pass:' + password], { stdio: 'ignore' });
  const fingerprint = new X509Certificate(fs.readFileSync(cert)).fingerprint256;
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    lanModeVersion: 3, lanEnabled: true, password, fingerprint
  }));
  const host = await createApp({ root, dataDir: dir, transport: new SimTransport(), testing: true, testLan: {password} });
  try {
    let cookie, csrf;
    const origin = new URL(host.url).origin;
    async function admin(route, body) {
      const response = await fetch(new URL(route, host.url), {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: JSON.stringify(body)
      });
      cookie ??= response.headers.get('set-cookie')?.split(';')[0];
      const data = await response.json();
      csrf = data.csrf ?? csrf;
      assert.equal(response.status, 200, JSON.stringify(data));
      return data;
    }
    const scenes = host.store.show.scenes.filter(scene => !scene.unsupported);
    const [first, second] = scenes;
    await admin('/api/bootstrap', { token: host.bootstrap });
    await admin('/api/command', { op: 'adminUnlock', pin: '5433', revision: host.store.show.revision });
    await admin('/api/command', { op: 'arm', approved: true, sceneId: first.id, revision: host.store.show.revision });
    const issued = await admin('/api/paired-devices', { action: 'issue' });

    const qr = qrcode(0,'M');
    qr.addData(JSON.stringify(issued));
    qr.make();
    const border = 4;
    const scale = 5;
    const side = (qr.getModuleCount() + 2*border) * scale;
    const bitmap = Buffer.alloc(side*side*4, 255);
    for (let y = 0; y < qr.getModuleCount(); y++) {
      for (let x = 0; x < qr.getModuleCount(); x++) {
        if (!qr.isDark(y,x)) continue;
        for (let row = 0; row < scale; row++) {
          const offset = (((y+border)*scale+row)*side + (x+border)*scale)*4;
          bitmap.fill(0, offset, offset+scale*4);
        }
      }
    }
    const clipboard = { read: async () => [{ types: ['image/png'], getType: async () => new Blob(['test image']) }] };
    const nativeImage = { createFromBuffer: () => ({
      isEmpty: () => false, getSize: () => ({width: side, height: side}), toBitmap: () => bitmap
    }) };
    const { code, ...address } = pairingAddress(await readPairingQr(clipboard, nativeImage));
    const paired = await requestDesk(address, 'pair', { code, name: 'Windows integration test' });
    const desk = { ...address, token: paired.token };
    await assert.rejects(requestDesk(address, 'pair', { code, name: 'Replay' }), {status: 401});
    const client = new Controller();
    const other = new Controller();
    client.setDesk(desk);
    other.setDesk(desk);
    const initial = (await client.refresh()).snapshot;
    assert.equal(initial.sceneId, first.id);
    assert.equal((await other.refresh()).live, false);
    await assert.rejects(requestDesk(desk, 'command', { op: 'cue', sceneId: second.id, revision: initial.revision }),
      /Refresh this controller/);
    assert.equal((await client.command({op:'cue', sceneId:second.id, revision:initial.revision})).live,false);
    assert.equal(host.engine.sceneId, first.id);
    assert.equal((await client.goLive()).live,true);
    assert.equal(host.engine.sceneId, first.id);
    const revision = () => client.result().snapshot.revision;
    const command = async (op, data) => {
      const result = await client.command({op, revision: revision(), ...data});
      assert.equal(result.error, undefined);
      return result.snapshot;
    };
    const rgb = initial.fixtures.find(f => f.colour && Object.hasOwn(f.levels,'dimmer:1'));
    const mover = initial.fixtures.find(f => f.id !== rgb.id && Object.hasOwn(f.levels,'pan:1') && Object.hasOwn(f.levels,'tilt:1'));
    assert.ok(rgb && mover);
    assert.equal((await command('cue',{sceneId:second.id})).sceneId, second.id);
    await command('adjust',{ids:[rgb.id],key:'dimmer:1',value:42});
    await command('colour',{ids:[rgb.id],rgb:[255,40,70]});
    await command('movement',{ids:[mover.id],x:.3,y:.7});
    await command('master',{value:82});
    await new Promise(resolve => setTimeout(resolve, 700));
    const after = (await client.refresh()).snapshot;
    assert.equal(after.fixtures.find(f=>f.id===rgb.id).levels['dimmer:1'],42);
    assert.deepEqual(after.fixtures.find(f=>f.id===rgb.id).colour,[255,40,70]);
    assert.equal(Math.round(after.master*100),82);
    assert.ok(after.fixtures.find(f=>f.id===mover.id).held);
    assert.equal((await command('release',{ids:[rgb.id,mover.id]})).fixtures.some(f=>f.held),false);
    const foot = {shape:'Ellipse',falloff:'Radial',x:.5,y:.7,width:.3,height:.2,
      angle:0,hotspotX:.5,hotspotY:.5,softness:.75};
    await admin('/api/command',{op:'setFootprint',id:rgb.id,footprint:foot,revision:revision()});
    assert.equal((await client.command({op:'cue',sceneId:first.id,revision:revision()})).status,'stale');
    assert.equal(host.engine.sceneId,second.id);
    assert.deepEqual((await client.refresh()).snapshot.fixtures.find(f=>f.id===rgb.id).effectiveFootprint,foot);
    assert.equal((await other.refresh()).live,false);
    assert.equal((await other.goLive()).live,true);
    await client.stop();
    assert.equal((await other.command({op:'cue',sceneId:first.id,revision:revision()})).snapshot.sceneId,first.id);
    const restarted = new Controller();
    restarted.setDesk(desk);
    assert.equal((await restarted.refresh()).live,false);
    await admin('/api/paired-devices',{action:'remove',id:paired.id});
    assert.equal((await other.refresh()).status,'revoked');
    assert.equal(other.result().live,false);
  } finally { await host.close(); }
});
