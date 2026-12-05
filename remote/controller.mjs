import { randomUUID } from 'node:crypto';
import { deskAddress, requestDesk } from './desk.mjs';

const LIVE_MS = 15_000;
const RENEW_MS = 5_000;
const actions = new Set(['cue', 'adjust', 'colour', 'movement', 'master', 'release']);
export const usable = snapshot => snapshot?.available !== false &&
  ['active', 'simulation'].includes(snapshot?.output) && !snapshot.preview && !snapshot.maintenance;

export function advertisedDesks(hosts) {
  const peers = new Map();
  for (const host of Array.isArray(hosts) ? hosts.slice(0, 20) : []) {
    if (!['primary', 'backup'].includes(host?.role)) continue;
    try { const address = deskAddress(host); peers.set(address.origin, address); }
    catch { /* A peer needs a valid pinned HTTPS address. */ }
  }
  return [...peers.values()].slice(0, 3);
}

function snapshotOf({ control, ...snapshot }) {
  if (!Array.isArray(snapshot.fixtures) || !Array.isArray(snapshot.scenes) || !Array.isArray(snapshot.folders)) {
    throw Object.assign(Error('Incompatible lighting host response.'), { code: 'incompatible' });
  }
  return snapshot;
}

export class Controller {
  constructor({ request = requestDesk, now = () => performance.now(), savePeers = () => {} } = {}) {
    Object.assign(this, { request, now, savePeers, clientId: randomUUID(), epoch: 0, busy: false });
    this.setDesk(null);
  }

  setDesk(desk, peers = []) {
    this.monitor();
    this.home = desk;
    this.desk = desk;
    this.peers = peers;
    this.snapshot = null;
    this.status = desk ? 'reconnecting' : 'disconnected';
  }

  monitor() {
    const token = this.grant?.token;
    this.grant = null;
    this.epoch++;
    return token;
  }

  result(error) {
    if (this.grant && this.now() >= this.grant.expires) this.monitor();
    return { snapshot: this.snapshot, status: this.status, live: Boolean(this.grant), error };
  }

  failure(error, uncertain = false) {
    let message = error.message;
    if (!error.status || error.status === 401 || error.status === 403) this.monitor();
    if (error.status === 401) this.status = 'revoked';
    else if (error.code === 'incompatible') this.status = 'incompatible';
    else if (!error.status) {
      this.status = 'reconnecting';
      if (uncertain) message = 'Command not confirmed. Check the lights before trying again.';
    } else if (error.status === 409) {
      if (/Show changed/i.test(message)) {
        this.status = 'stale';
        message = 'Show changed. The remote is synchronising. Select the action again once ready.';
      } else if (/unavailable at the desk/i.test(message)) {
        this.monitor();
        this.status = 'unavailable';
      }
    } else if (/monitor mode|refresh this controller/i.test(message)) {
      message = 'Live authorisation ended. Press Go Live to resume.';
    }
    return this.result(message);
  }

  async run(job) {
    if (this.busy) return this.result('Desk request in progress. Try again shortly.');
    this.busy = true;
    const epoch = this.epoch;
    try { return await job(epoch); }
    finally { this.busy = false; }
  }

  apply(raw, desk) {
    const snapshot = snapshotOf(raw);
    if (this.snapshot && (this.desk.origin !== desk.origin || this.snapshot.streamId !== snapshot.streamId ||
        this.snapshot.hostRole !== snapshot.hostRole)) this.monitor();
    this.desk = desk;
    this.snapshot = snapshot;
    if (Array.isArray(snapshot.hosts)) {
      const peers = advertisedDesks(snapshot.hosts);
      if (JSON.stringify(peers) !== JSON.stringify(this.peers)) {
        this.peers = peers;
        this.savePeers(peers);
      }
    }
    if (snapshot.controlProtocol !== 1 || typeof snapshot.streamId !== 'string' || !snapshot.streamId ||
        !Number.isInteger(snapshot.revision)) this.status = 'incompatible';
    else if (!usable(snapshot)) this.status = 'unavailable';
    else this.status = 'connected';
    if (this.status !== 'connected' || snapshot.permission === 'viewer') {
      if (this.grant) this.monitor();
    }
  }

  async refresh() {
    if (!this.desk || this.busy) return this.result();
    return this.run(async epoch => {
      const current = this.desk;
      const candidates = [current, this.home, ...this.peers.map(peer => ({ ...peer, token: this.home.token }))];
      const tried = new Set();
      let failure;
      let standby;
      for (const candidate of candidates) {
        if (tried.has(candidate.origin)) continue;
        tried.add(candidate.origin);
        try {
          const raw = await this.request(candidate, 'state');
          if (epoch !== this.epoch) return this.result();
          snapshotOf(raw);
          if (raw.available === false) {
            standby ??= { raw, candidate };
            this.grant = null;
            this.status = 'unavailable';
            continue;
          }
          this.apply(raw, candidate);
          return this.result();
        } catch (error) {
          if (epoch !== this.epoch) return this.result();
          if (candidate.origin === this.home.origin && error.status === 401) return this.failure(error);
          this.grant = null;
          this.status = 'reconnecting';
          failure ??= error;
        }
      }
      if (standby) { this.apply(standby.raw, standby.candidate); return this.result(); }
      return this.failure(failure ?? Error('Could not reach the lighting desk.'));
    });
  }

  async goLive() {
    if (this.status !== 'connected' || this.snapshot.permission === 'viewer' || this.grant) return this.result();
    return this.run(epoch => this.authorise(epoch, null));
  }

  async authorise(epoch, token) {
    const start = this.now();
    const previous = this.snapshot.streamId;
    const revision = this.snapshot.revision;
    try {
      const raw = await this.request(this.desk, 'command', {
        op: 'controlMode', live: true, clientId: this.clientId, revision, ...(token ? { liveToken: token } : {})
      });
      if (epoch !== this.epoch) return this.result();
      this.apply(raw, this.desk);
      if (epoch !== this.epoch || raw.streamId !== previous || this.status !== 'connected' ||
          raw.permission === 'viewer' || this.now() >= start + LIVE_MS ||
          raw.control?.mode !== 'live' || !/^[a-f0-9]{48}$/.test(raw.control.liveToken) ||
          (token && raw.control.liveToken !== token)) {
        this.monitor();
        return this.result('Live authorisation could not be confirmed. Press Go Live when the desk is ready.');
      }
      this.grant = { token: raw.control.liveToken, expires: start + LIVE_MS, renewAt: start + RENEW_MS };
      return this.result();
    } catch (error) {
      if (epoch !== this.epoch) return this.result();
      this.monitor();
      return this.failure(error);
    }
  }

  tick() {
    this.result();
    if (!this.grant || this.busy || this.now() < this.grant.renewAt) return;
    return this.run(epoch => this.authorise(epoch, this.grant.token));
  }

  async stop() {
    const token = this.monitor();
    if (!token || this.busy || this.status !== 'connected') return this.result();
    return this.run(async epoch => {
      try {
        const raw = await this.request(this.desk, 'command', {
          op: 'controlMode', live: false, clientId: this.clientId, liveToken: token, revision: this.snapshot.revision
        });
        if (epoch === this.epoch) this.apply(raw, this.desk);
        return this.result();
      } catch (error) { return epoch === this.epoch ? this.failure(error) : this.result(); }
    });
  }

  async command(command) {
    if (!actions.has(command?.op)) return this.result('Unsupported lighting action.');
    if (!this.result().live || this.status !== 'connected') return this.result('Monitor Mode. Press Go Live to change lighting.');
    if (command.revision !== this.snapshot.revision) return this.result('Show changed. Select the action again.');
    return this.run(async epoch => {
      try {
        const raw = await this.request(this.desk, 'command', {
          ...command, revision: this.snapshot.revision, clientId: this.clientId, liveToken: this.grant.token
        });
        if (epoch === this.epoch) this.apply(raw, this.desk);
        return this.result();
      } catch (error) { return epoch === this.epoch ? this.failure(error, true) : this.result(); }
    });
  }
}
