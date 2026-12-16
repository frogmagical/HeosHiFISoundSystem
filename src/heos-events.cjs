// Observation only: no amplifier state-changing commands are accepted.
'use strict';
const net = require('node:net');
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { TextDecoder } = require('node:util');
const ST = 'urn:schemas-denon-com:device:ACT-Denon:1';
const allowed = /^(system\/(register_for_change_events\?enable=(on|off)|heart_beat)|player\/get_players|browse\/get_music_sources|player\/(get_player_info|get_volume|get_mute|get_play_state|get_now_playing_media)\?pid=-?\d+)$/;

function parameters(message = '') {
  const result = Object.create(null);
  for (const part of String(message).split('&')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    // Split before decoding; '+' must remain literal, unlike URLSearchParams.
    result[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1));
  }
  return result;
}

async function discover(localAddresses, timeoutMs = 3000, signal) {
  const found = new Set();
  await Promise.all(localAddresses.map(address => new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    let timer;
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      try { socket.close(); } catch {}
      resolve();
    };
    socket.on('error', done);
    socket.on('message', (bytes, remote) => {
      const headers = Object.create(null);
      for (const line of bytes.toString('utf8').split(/\r?\n/)) {
        const at = line.indexOf(':');
        if (at > 0) headers[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
      }
      if (headers.st === ST) found.add(remote.address);
    });
    socket.bind(0, address, () => {
      if (signal?.aborted) return done();
      try { socket.setMulticastInterface(address); socket.setMulticastTTL(2); }
      catch { return done(); }
      const request = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${ST}\r\n\r\n`);
      socket.send(request, 1900, '239.255.255.250');
      socket.send(request, 1900, '239.255.255.250');
      timer = setTimeout(done, timeoutMs);
      signal?.addEventListener('abort', done, { once: true });
    });
  })));
  return [...found];
}

class Session extends EventEmitter {
  constructor({ host, port = 1255, timeoutMs = 4000, maxLineBytes = 1048576, record = () => {} }) {
    super();
    Object.assign(this, { host, port, timeoutMs, maxLineBytes, record });
    this.buffer = Buffer.alloc(0);
    this.pending = null;
    this.tail = Promise.resolve();
    this.closed = false;
  }
  async connect() {
    this.socket = net.createConnection({ host: this.host, port: this.port });
    this.socket.setKeepAlive(true, 30000);
    this.socket.on('data', chunk => this.receive(chunk));
    this.socket.on('error', error => this.fail(error));
    this.socket.on('close', () => this.fail(new Error('Connection closed')));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('Connect timeout')), this.timeoutMs);
      const onClose = error => { clearTimeout(timer); reject(error); };
      this.once('lost', onClose);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        this.removeListener('lost', onClose);
        resolve();
      });
    });
  }
  receive(chunk) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    try {
      let at;
      while ((at = this.buffer.indexOf(10)) >= 0) {
        if (at > this.maxLineBytes) throw new Error('Frame size limit');
        const bytes = this.buffer.subarray(0, at);
        this.buffer = this.buffer.subarray(at + 1);
        const line = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
        if (!line) continue;
        const json = JSON.parse(line);
        if (!json.heos || typeof json.heos.command !== 'string') throw new Error('Invalid HEOS envelope');
        const command = json.heos.command.trim();
        const fields = parameters(json.heos.message);
        const kind = command.startsWith('event/') ? 'event' : 'response';
        this.record(kind, { command, fields, raw: json });
        if (kind === 'event') { this.emit('notification', { command, fields, raw: json }); continue; }
        const p = this.pending;
        if (!p || p.command !== command) continue;
        // Generic HEOS errors may omit the original pid/enable query fields.
        if (json.heos.result === 'success' && p.fields.pid !== undefined && fields.pid !== p.fields.pid) continue;
        if (json.heos.result === 'success' && p.fields.enable !== undefined && fields.enable !== p.fields.enable) continue;
        if (String(json.heos.message).includes('command under process')) continue;
        this.pending = null;
        clearTimeout(p.timer);
        json.heos.result === 'success' ? p.resolve(json) : p.reject(new Error(`HEOS fail: ${command}`));
      }
      if (this.buffer.length > this.maxLineBytes) throw new Error('Frame size limit');
    } catch (error) { this.fail(error); }
  }
  command(uri) {
    if (!this.permits(uri)) return Promise.reject(new Error('Command rejected by observation allowlist'));
    const run = async () => {
      if (this.closed || !this.socket || this.socket.destroyed) throw new Error('Not connected');
      this.beforeSend(uri);
      const [command, query] = uri.split('?');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => this.fail(new Error(`Response timeout: ${command}`)), this.timeoutMs);
        this.pending = { command, fields: parameters(query), resolve, reject, timer };
        this.record('send', { command: uri });
        this.socket.write(`heos://${uri}\r\n`);
      });
    };
    const result = this.tail.then(run);
    this.tail = result.catch(() => {});
    return result;
  }
  permits(uri) { return allowed.test(uri); }
  beforeSend(_uri) {}
  fail(error) {
    if (this.closed) return;
    this.closed = true;
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = null; }
    this.socket?.destroy();
    this.emit('lost', error);
  }
  close() { this.fail(new Error('Session ended')); }
}

// One event-loop owner. Expose copies; consumers cannot mutate the store.
class Observer extends EventEmitter {
  constructor(options) {
    super();
    this.options = { timeoutMs: 4000, heartbeatMs: 30000, pollMs: 60000, backoffMs: 1000, maxBackoffMs: 30000, stableResetMs: 30000, ...options };
    if (!this.options.serial) throw new Error('Expected serial is required');
    this.state = { connection: 'disconnected', generation: 0, stale: true, amplifier: { power: null, input: null }, observedAt: {} };
    this.record = options.record || (() => {});
    this.metrics = { connections: 0, ready: 0, events: {}, reconciliations: 0, heartbeats: 0, unsubscribed: 0 };
  }
  snapshot() { return structuredClone(this.state); }
  publish() { this.emit('state', this.snapshot()); }
  status(value) { this.state.connection = value; this.record('connection', { value }); this.publish(); }
  setField(field, value, source) {
    // Values are device observations, never command predictions.
    this.state.amplifier[field] = structuredClone(value);
    this.state.observedAt[field] = { time: new Date().toISOString(), generation: this.state.generation, source };
  }
  onEvent(event) {
    this.metrics.events[event.command] = (this.metrics.events[event.command] || 0) + 1;
    const { command, fields } = event;
    if (['event/players_changed', 'event/sources_changed', 'event/groups_changed'].includes(command)) {
      this.dirty = true;
      this.state.stale = true;
      this.publish();
    }
    if (fields.pid !== this.pid) return;
    if (command === 'event/player_volume_changed') {
      this.eventRevision++;
      if (/^\d+$/.test(fields.level) && Number(fields.level) <= 100) this.setField('volume', Number(fields.level), command);
      else { this.dirty = true; this.state.stale = true; }
      if (['on', 'off'].includes(fields.mute)) this.setField('mute', fields.mute, command);
    } else if (command === 'event/player_state_changed') {
      this.eventRevision++;
      if (typeof fields.state === 'string' && fields.state.length) {
        this.setField('playStateRaw', fields.state, command);
        this.setField('playState', ['play', 'pause', 'stop'].includes(fields.state) ? fields.state : null, command);
      } else { this.dirty = true; this.state.stale = true; }
    } else if (command === 'event/player_now_playing_changed') {
      this.eventRevision++;
      this.dirty = true;
      this.state.stale = true;
    } else if (command === 'event/player_playback_error') {
      this.setField('playbackError', fields.error || null, command);
      this.dirty = true;
    }
    this.publish();
  }
  async identify(session) {
    const response = await session.command('player/get_players');
    const matches = (response.payload || []).filter(p => p.model === (this.options.model || 'Marantz MODEL M1') && p.serial === this.options.serial);
    if (matches.length !== 1 || !/^-?\d+$/.test(String(matches[0].pid))) throw new Error('Device identity is not unique or does not match');
    if (this.pid && this.pid !== String(matches[0].pid)) throw new Error('Player ID changed; reconnect required');
    this.pid = String(matches[0].pid);
    this.setField('identity', matches[0], 'player/get_players');
  }
  async reconcile(session) {
    this.state.stale = true;
    this.publish();
    // A snapshot is several device reads, not a transactional whole-device read.
    // Events crossing any read win; repeat a bounded pass if a transition occurs.
    for (let attempt = 0; attempt < 3; attempt++) {
      this.dirty = false;
      await this.identify(session);
      const startRevision = this.eventRevision;
      for (const [name, field, key] of [
        ['get_volume', 'volume', 'level'], ['get_mute', 'mute', 'state'],
        ['get_play_state', 'playState', 'state'], ['get_now_playing_media', 'media', null],
        ['get_player_info', 'playerInfo', null]
      ]) {
        const before = this.eventRevision;
        const result = await session.command(`player/${name}?pid=${this.pid}`);
        if (before !== this.eventRevision) { this.dirty = true; continue; }
        const fields = parameters(result.heos.message);
        let value = key ? fields[key] : result.payload;
        if (field === 'volume') {
          if (!/^\d+$/.test(value) || Number(value) > 100) throw new Error('Invalid volume observation');
          value = Number(value);
        }
        if (field === 'mute' && !['on', 'off'].includes(value)) throw new Error('Invalid mute observation');
        if (field === 'playState') {
          if (typeof value !== 'string' || !value.length) throw new Error('Missing play state observation');
          this.setField('playStateRaw', value, `player/${name}`);
          if (!['play', 'pause', 'stop'].includes(value)) {
            this.record('unknown_play_state', { value });
            value = null;
          }
        }
        if (field === 'playerInfo' && (value?.serial !== this.options.serial || value?.model !== (this.options.model || 'Marantz MODEL M1') || String(value?.pid) !== this.pid)) throw new Error('Player info identity mismatch');
        if (value === undefined) throw new Error(`Missing ${field} observation`);
        this.setField(field, value, `player/${name}`);
        if (field === 'media') {
          this.setField('source', { sid: value.sid ?? null, mid: value.mid ?? null }, `player/${name}`);
          this.setField('input', Number(value.sid) === 1027 && typeof value.mid === 'string' && value.mid.startsWith('inputs/') ? value.mid : null, `player/${name}`);
        }
      }
      const sources = await session.command('browse/get_music_sources');
      this.setField('sources', sources.payload || [], 'browse/get_music_sources');
      this.metrics.reconciliations++;
      if (this.eventRevision === startRevision && !this.dirty) {
        this.state.stale = false;
        this.record('snapshot', this.snapshot());
        this.publish();
        return;
      }
    }
    this.dirty = true;
    this.record('snapshot_unstable', {});
  }
  async run(signal) {
    let failures = 0;
    while (!signal.aborted) {
      this.status('discovering');
      let candidates;
      try { candidates = await this.options.resolve(signal); }
      catch (error) { this.record('discovery_error', { message: error.message }); candidates = []; }
      for (const host of candidates) {
        if (signal.aborted) break;
        const sessionOptions = { ...this.options, host, record: this.record };
        const session = this.options.createSession ? this.options.createSession(sessionOptions) : new Session(sessionOptions);
        const abort = () => session.close();
        this.session = session;
        let subscribed = false;
        let readySince = null;
        const onLost = () => {
          if (readySince !== null && performance.now() - readySince >= this.options.stableResetMs) failures = 0;
          this.state.stale = true; this.status('disconnected');
        };
        session.on('lost', onLost);
        signal.addEventListener('abort', abort, { once: true });
        try {
          this.status('connecting');
          await session.connect();
          this.state.generation++;
          this.metrics.connections++;
          this.state.amplifier = { power: null, input: null };
          this.state.observedAt = {};
          this.eventRevision = 0;
          this.pid = null;
          this.status('synchronizing');
          await this.identify(session);
          session.on('notification', event => this.onEvent(event));
          await session.command('system/register_for_change_events?enable=on');
          subscribed = true;
          await this.reconcile(session);
          this.status(this.state.stale ? 'synchronizing' : 'ready');
          if (!this.state.stale) { this.metrics.ready++; readySince = performance.now(); }
          let lastBeat = Date.now(), lastPoll = Date.now();
          while (!signal.aborted && !session.closed) {
            await delay(100, undefined, { signal }).catch(() => {});
            if (signal.aborted || session.closed) break;
            if (Date.now() - lastBeat >= this.options.heartbeatMs) {
              await session.command('system/heart_beat');
              this.metrics.heartbeats++;
              lastBeat = Date.now();
            }
            if (this.dirty || Date.now() - lastPoll >= this.options.pollMs) {
              await this.reconcile(session);
              lastPoll = Date.now();
              if (!this.state.stale && this.state.connection !== 'ready') {
                this.status('ready'); this.metrics.ready++;
                readySince ??= performance.now();
              }
            }
          }
        } catch (error) {
          this.record('session_error', { message: error.message });
        } finally {
          signal.removeEventListener('abort', abort);
          // Abort closes immediately. stop() requests unsubscribe before aborting.
          if (subscribed && !session.closed) {
            try { await session.command('system/register_for_change_events?enable=off'); this.metrics.unsubscribed++; }
            catch (error) { this.record('unsubscribe_error', { message: error.message }); }
          }
          session.close();
          this.session = null;
        }
      }
      if (signal.aborted) break;
      this.state.stale = true;
      this.status('backoff');
      const ceiling = Math.min(this.options.maxBackoffMs, this.options.backoffMs * 2 ** Math.min(failures++, 10));
      const wait = Math.round(ceiling * (0.8 + Math.random() * 0.2));
      this.record('backoff', { milliseconds: wait });
      await delay(wait, undefined, { signal }).catch(() => {});
    }
    this.state.stale = true;
    this.status('stopped');
  }
  async stop(controller) {
    // Called by the CLI after ending observation. Serialize behind any in-flight read.
    const session = this.session;
    if (session && !session.closed) {
      try { await session.command('system/register_for_change_events?enable=off'); this.metrics.unsubscribed++; }
      catch (error) { this.record('unsubscribe_error', { message: error.message }); }
    }
    controller.abort();
  }
}

module.exports = { Session, Observer, parameters, discover };
