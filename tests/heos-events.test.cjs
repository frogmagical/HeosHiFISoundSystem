'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { Session, Observer, parameters } = require('../src/heos-events.cjs');

async function until(predicate, timeout = 3000) {
  const end = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > end) throw new Error('Condition deadline');
    await delay(10);
  }
}
async function fixture(t, custom) {
  const requests = [], sockets = new Set();
  const device = { volume: 10, mute: 'off', state: 'play', mid: 'synthetic:a', pid: '-123', serial: 'SYNTHETIC', model: 'Marantz MODEL M1' };
  let connections = 0;
  const send = (socket, data) => socket.write(JSON.stringify(data) + '\r\n');
  const event = (socket, name, message) => send(socket, { heos: { command: `event/${name}`, message } });
  const server = net.createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = '';
    socket.on('data', bytes => {
      buffer += bytes.toString('utf8');
      let at;
      while ((at = buffer.indexOf('\r\n')) >= 0) {
        const uri = buffer.slice(0, at).replace('heos://', '');
        buffer = buffer.slice(at + 2);
        requests.push(uri);
        const [command, query = ''] = uri.split('?');
        const fields = parameters(query);
        const response = { heos: { command, result: 'success', message: query } };
        const player = { pid: Number(device.pid), model: device.model, serial: device.serial, name: 'テスト' };
        if (command === 'player/get_players') response.payload = [player];
        if (command === 'player/get_player_info') response.payload = player;
        if (command === 'player/get_volume') response.heos.message += `&level=${device.volume}`;
        if (command === 'player/get_mute') response.heos.message += `&state=${device.mute}`;
        if (command === 'player/get_play_state') response.heos.message += `&state=${device.state}`;
        if (command === 'player/get_now_playing_media') response.payload = { song: 'テスト🎵', sid: device.sid ?? 4, mid: device.mid };
        if (command === 'browse/get_music_sources') response.payload = [];
        if (!custom?.({ socket, uri, fields, response, send, event, device, connections })) send(socket, response);
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); });
  return { requests, sockets, device, event, options: { host: '127.0.0.1', port: server.address().port, timeoutMs: 150 }, connections: () => connections };
}
async function observing(t, f, options = {}) {
  const controller = new AbortController();
  const records = [];
  const observer = new Observer({ ...f.options, serial: 'SYNTHETIC', resolve: async () => ['127.0.0.1'],
    heartbeatMs: 50, pollMs: 100, backoffMs: 10, maxBackoffMs: 20, record: (type, data) => records.push({ type, data }), ...options });
  const running = observer.run(controller.signal);
  t.after(async () => { await observer.stop(controller); await running; });
  return { observer, controller, running, records };
}

test('message parsing decodes after splitting and preserves plus and signed pid', () => {
  const p = parameters('pid=-123&text=a%26b%3Dc%25+x&unknown=ok');
  assert.equal(p.pid, '-123'); assert.equal(p.text, 'a&b=c%+x'); assert.equal(p.unknown, 'ok');
});

test('event/response multiplexing, fragmented UTF-8 and command serialization', async t => {
  const f = await fixture(t, ({ socket, response, event }) => {
    event(socket, 'player_state_changed', 'pid=-123&state=pause');
    const b = Buffer.from(JSON.stringify({ ...response, payload: { song: '曲🎵' } }) + '\r\n');
    const at = b.indexOf(Buffer.from('🎵')) + 1;
    socket.write(b.subarray(0, at));
    setTimeout(() => socket.write(b.subarray(at)), 5);
    return true;
  });
  const session = new Session(f.options);
  t.after(() => session.close());
  await session.connect();
  let count = 0;
  session.on('notification', () => count++);
  const results = await Promise.all([session.command('system/heart_beat'), session.command('player/get_players')]);
  assert.equal(results[0].payload.song, '曲🎵'); assert.equal(count, 2);
  assert.deepEqual(f.requests, ['system/heart_beat', 'player/get_players']);
  await assert.rejects(session.command('player/set_volume?pid=-123&level=50'), /allowlist/);
});

for (const mode of ['malformed', 'oversized', 'timeout', 'eof', 'heos-fail']) {
  test(`transport fails safely: ${mode}`, async t => {
    const f = await fixture(t, ({ socket, response, send }) => {
      if (mode === 'malformed') socket.write('{bad}\r\n');
      if (mode === 'oversized') socket.write('x'.repeat(2000));
      if (mode === 'eof') socket.end();
      if (mode === 'heos-fail') send(socket, { ...response, heos: { ...response.heos, result: 'fail' } });
      return true;
    });
    const session = new Session({ ...f.options, maxLineBytes: 1024 });
    t.after(() => session.close());
    await session.connect();
    await assert.rejects(session.command('system/heart_beat'));
    if (mode !== 'heos-fail') assert.equal(session.closed, true);
  });
}

test('generic player error without echoed pid is a HEOS failure rather than a timeout', async t => {
  const f = await fixture(t, ({ socket, response, send }) => {
    send(socket, { heos: { command: response.heos.command, result: 'fail', message: 'eid=2&text=Synthetic failure' } });
    return true;
  });
  const session = new Session(f.options);
  t.after(() => session.close());
  await session.connect();
  await assert.rejects(session.command('player/get_volume?pid=-123'), /HEOS fail/);
  assert.equal(session.closed, false);
});

test('observed values, duplicate idempotency, other-player isolation and missed-event repair', async t => {
  const f = await fixture(t);
  const { observer, controller, running } = await observing(t, f, { pollMs: 300 });
  await until(() => observer.state.connection === 'ready');
  const socket = [...f.sockets][0];
  f.device.volume = 9;
  f.event(socket, 'player_volume_changed', 'pid=-123&level=9&mute=on');
  f.device.mute = 'on';
  f.event(socket, 'player_volume_changed', 'pid=-123&level=9&mute=on');
  f.event(socket, 'player_volume_changed', 'pid=456&level=99&mute=off');
  await until(() => observer.state.amplifier.volume === 9);
  assert.equal(observer.state.amplifier.mute, 'on');
  const copy = observer.snapshot(); copy.amplifier.volume = 99;
  assert.equal(observer.state.amplifier.volume, 9);
  assert.equal(observer.state.amplifier.power, null);
  assert.equal(observer.state.amplifier.input, null);
  f.device.volume = 8; // Deliberately omit event: polling must restore truth.
  await until(() => observer.state.amplifier.volume === 8);
  f.device.mid = 'synthetic:b';
  f.event(socket, 'player_now_playing_changed', 'pid=-123');
  await until(() => observer.state.amplifier.source.mid === 'synthetic:b');
  await until(() => observer.metrics.heartbeats > 0);
  await observer.stop(controller); await running;
  assert.equal(observer.metrics.unsubscribed, 1);
  assert.ok(f.requests.includes('system/register_for_change_events?enable=off'));
});

test('disconnect rediscovery, serial pinning, new pid, resubscription and full snapshot', async t => {
  const f = await fixture(t);
  let resolutions = 0;
  const { observer } = await observing(t, f, { resolve: async () => { resolutions++; return ['127.0.0.1']; } });
  await until(() => observer.state.connection === 'ready');
  f.device.volume = 6; f.device.pid = '-456';
  [...f.sockets][0].destroy();
  await until(() => observer.metrics.ready === 2);
  assert.equal(observer.state.generation, 2);
  assert.equal(observer.state.amplifier.volume, 6);
  assert.equal(observer.pid, '-456');
  assert.equal(observer.state.stale, false);
  assert.ok(resolutions >= 2);
  assert.equal(f.requests.filter(x => x === 'system/register_for_change_events?enable=on').length, 2);
  assert.ok(f.requests.includes('player/get_volume?pid=-456'));
});

test('wrong device is never subscribed; stop interrupts backoff', async t => {
  const f = await fixture(t); f.device.serial = 'WRONG';
  const { observer, controller, running } = await observing(t, f);
  await until(() => f.requests.length >= 2);
  assert.equal(observer.metrics.ready, 0);
  assert.equal(f.requests.some(x => x.includes('register_for_change_events')), false);
  await observer.stop(controller); await running;
  assert.equal(observer.state.connection, 'stopped');
});

test('an event crossing snapshot read cannot be overwritten by old response', async t => {
  let once = false;
  const f = await fixture(t, ({ socket, uri, response, event, send, device }) => {
    if (!once && uri.startsWith('player/get_volume')) {
      once = true; device.volume = 20;
      event(socket, 'player_volume_changed', 'pid=-123&level=20&mute=off');
      setTimeout(() => send(socket, response), 5); // Old value 10 arrives after event.
      return true;
    }
  });
  const { observer } = await observing(t, f);
  await until(() => observer.state.connection === 'ready');
  assert.equal(observer.state.amplifier.volume, 20);
  assert.equal(observer.state.stale, false);
  assert.ok(observer.metrics.reconciliations >= 2);
});

test('M1 input transition unknown is an observation, not a disconnect or guessed stop', async t => {
  const f = await fixture(t);
  f.device.state = 'unknown'; f.device.sid = 1027; f.device.mid = 'inputs/optical_in_1';
  const { observer, records } = await observing(t, f);
  await until(() => observer.state.connection === 'ready');
  assert.equal(observer.state.amplifier.playState, null);
  assert.equal(observer.state.amplifier.playStateRaw, 'unknown');
  assert.equal(observer.state.amplifier.input, 'inputs/optical_in_1');
  assert.equal(observer.state.amplifier.power, null);
  assert.equal(observer.state.stale, false);
  assert.ok(records.some(r => r.type === 'unknown_play_state'));
  f.device.state = 'play';
  f.event([...f.sockets][0], 'player_state_changed', 'pid=-123&state=play');
  await until(() => observer.state.amplifier.playState === 'play');
  assert.equal(observer.state.amplifier.playStateRaw, 'play');
  assert.equal(f.connections(), 1);
});

test('repeated disconnects after ready increase backoff rather than resetting it', async t => {
  const f = await fixture(t, ({ socket, uri }) => {
    if (uri === 'browse/get_music_sources') setTimeout(() => socket.destroy(), 40);
  });
  const { observer, records } = await observing(t, f, { backoffMs: 20, maxBackoffMs: 80, stableResetMs: 60000, pollMs: 1000 });
  await until(() => records.filter(r => r.type === 'backoff').length >= 3);
  assert.ok(observer.metrics.ready >= 3);
  const waits = records.filter(r => r.type === 'backoff').slice(0, 3).map(r => r.data.milliseconds);
  assert.ok(waits[0] >= 16 && waits[0] <= 20);
  assert.ok(waits[1] >= 32 && waits[1] <= 40);
  assert.ok(waits[2] >= 64 && waits[2] <= 80);
});

test('a stable ready connection resets the retry backoff', async t => {
  const f = await fixture(t, ({ socket, uri }) => {
    if (uri === 'browse/get_music_sources') setTimeout(() => socket.destroy(), 80);
  });
  const { records } = await observing(t, f, { backoffMs: 20, maxBackoffMs: 80, stableResetMs: 25, pollMs: 1000 });
  await until(() => records.filter(r => r.type === 'backoff').length >= 2);
  const waits = records.filter(r => r.type === 'backoff').slice(0, 2).map(r => r.data.milliseconds);
  assert.ok(waits.every(ms => ms >= 16 && ms <= 20));
});
