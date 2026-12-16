import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { M1Controller, normalize, feedback, failureCode } from '../dist/core.mjs';
export async function until(predicate, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!predicate()) { if (Date.now() > end) throw new Error('Condition deadline'); await sleep(10); }
}
async function fixture(t, custom) {
  const sockets = new Set(), commands = [], writes = [];
  const device = { volume: 10, mute: 'off', serial: 'SYNTHETIC-M1', pid: -123, playState: 'play', input: 'inputs/optical_in_1' };
  const response = (socket, command, message = '', payload) => socket.write(JSON.stringify({ heos: { command, result: 'success', message }, ...(payload !== undefined ? { payload } : {}) }) + '\r\n');
  const event = (socket, name, fields) => socket.write(JSON.stringify({ heos: { command: `event/${name}`, message: `pid=${device.pid}&${fields}` } }) + '\r\n');
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
    let buffer = '';
    socket.on('data', bytes => {
      buffer += bytes.toString('utf8'); let at;
      while ((at = buffer.indexOf('\r\n')) >= 0) {
        const uri = buffer.slice(0, at).replace('heos://', ''); buffer = buffer.slice(at + 2);
        commands.push(uri);
        const [name, query = ''] = uri.split('?'), p = new URLSearchParams(query);
        if (/^player\/(set_|play_)|^browse\/play_input/.test(name)) writes.push({ uri, at: Date.now() });
        if (custom?.({ socket, uri, name, p, response, event, device })) continue;
        const player = { pid: device.pid, model: 'Marantz MODEL M1', serial: device.serial };
        if (name === 'player/get_players') response(socket, name, query, [player]);
        else if (name === 'player/get_player_info') response(socket, name, query, player);
        else if (name === 'player/get_volume') response(socket, name, `${query}&level=${device.volume}`);
        else if (name === 'player/get_mute') response(socket, name, `${query}&state=${device.mute}`);
        else if (name === 'player/get_play_state') response(socket, name, `${query}&state=${device.playState}`);
        else if (name === 'player/get_now_playing_media') response(socket, name, query, { sid: 1027, mid: device.input });
        else if (name === 'browse/browse') response(socket, name, query, p.get('sid') === '1027' ? [{ sid: device.pid }] : [
          { mid: 'inputs/tv', name: 'HDMI', playable: 'yes' }, { mid: 'inputs/optical_in_1', name: 'Optical', playable: 'yes' }, { mid: 'inputs/line_in_1', name: 'Analog', playable: 'yes' }
        ]);
        else if (name === 'player/get_queue') response(socket, name, query, [{ qid: 1 }]);
        else if (name === 'browse/get_music_sources') response(socket, name, '', []);
        else if (name === 'player/set_volume') {
          device.volume = Number(p.get('level')); event(socket, 'player_volume_changed', `level=${device.volume}&mute=${device.mute}`); response(socket, name, query);
        } else if (name === 'player/set_mute') {
          device.mute = p.get('state'); event(socket, 'player_volume_changed', `level=${device.volume}&mute=${device.mute}`); response(socket, name, query);
        } else if (name === 'player/set_play_state') { device.playState = p.get('state'); response(socket, name, query); }
        else if (name === 'browse/play_input') { device.input = p.get('input'); response(socket, name, query); }
        else response(socket, name, query);
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); });
  return { sockets, commands, writes, device, event, port: server.address().port };
}
async function controller(t, f, config = {}, options = {}) {
  const c = new M1Controller(normalize({ schemaVersion: 2, serial: 'SYNTHETIC-M1', writesEnabled: true, ...config }), {
    port: f.port, resolve: async () => ['127.0.0.1'], timeoutMs: 250, backoffMs: 10, maxBackoffMs: 20, heartbeatMs: 500, pollMs: 1000, ...options
  });
  void c.start(); t.after(() => c.stop());
  await until(() => c.snapshot().connection === 'ready');
  return c;
}

test('legacy caps are removed with controls disabled; current settings are idempotent', () => {
  for (const maximumVolume of [null, 0, 20, 100, '20', NaN]) {
    const migrated = normalize({ serial: 'SYNTHETIC-M1', maximumVolume, writesEnabled: true, localAddress: '127.0.0.1' });
    assert.equal(migrated.writesEnabled, false);
    assert.equal(Object.hasOwn(migrated, 'maximumVolume'), false);
    assert.equal(migrated.serial, 'SYNTHETIC-M1');
    assert.equal(migrated.localAddress, '127.0.0.1');
    assert.deepEqual(normalize(migrated), migrated);
  }
  assert.equal(normalize({ writesEnabled: true }).writesEnabled, false);
  assert.equal(normalize({ schemaVersion: 2, writesEnabled: 'true' }).writesEnabled, false);
  assert.equal(normalize({ schemaVersion: 2, writesEnabled: true }).writesEnabled, true);
});

test('diagnostic categories classify faults without echoing private error text', () => {
  const cases = [
    ['Response timeout: player/get_volume?pid=PRIVATE-ID', 'timeout'],
    ['connect ECONNREFUSED PRIVATE-HOST', 'connection_refused'],
    ['read ECONNRESET PRIVATE-HOST', 'connection_closed'],
    ['connect ENETUNREACH PRIVATE-HOST', 'network_unreachable'],
    ['HEOS fail: PRIVATE-COMMAND', 'heos_failure'],
    ['Device identity is not unique or does not match PRIVATE-ID', 'identity_mismatch'],
    ['Unexpected token in JSON PRIVATE-PAYLOAD', 'invalid_response'],
    ['PRIVATE-UNKNOWN', 'unexpected']
  ];
  for (const [message, expected] of cases) assert.equal(failureCode(new Error(message)), expected);
});

for (const config of [{ writesEnabled: false }, { schemaVersion: undefined, maximumVolume: 20 }]) {
  test(`disabled controls: ${JSON.stringify(config)}`, async t => {
    const f = await fixture(t), c = await controller(t, f, config);
    assert.equal(c.rotate(1), false); assert.equal(await c.toggleMute(), false);
    await assert.rejects(c.observer.session.command('player/set_volume?pid=-123&level=99'));
    assert.equal(f.writes.length, 0);
  });
}
test('rotation updates only confirmed state and press uses explicit set_mute', async t => {
  const f = await fixture(t), c = await controller(t, f);
  assert.equal(c.rotate(1), true);
  assert.equal(c.snapshot().amplifier.volume, 10);
  await until(() => c.snapshot().amplifier.volume === 11);
  await sleep(40);
  assert.equal(await c.toggleMute(), true);
  assert.equal(c.snapshot().amplifier.mute, 'on');
  assert.ok(f.writes.some(w => w.uri === 'player/set_mute?pid=-123&state=on'));
  assert.ok(f.writes.every(w => !/volume_up|toggle_mute/.test(w.uri)));
});
test('hundreds of rotation ticks coalesce; write rate and increase are bounded', async t => {
  const f = await fixture(t), c = await controller(t, f);
  for (let i = 0; i < 500; i++) c.rotate(100);
  await until(() => f.writes.length === 1); await sleep(80);
  assert.equal(f.writes.length, 1); assert.equal(f.device.volume, 11);
  c.rotate(1); await until(() => f.writes.length === 2);
  assert.ok(f.writes[1].at - f.writes[0].at >= 190);
  assert.equal(f.device.volume, 12);
  c.rotate(1, 3); await until(() => f.device.volume === 15);
  assert.equal(c.rotate(1, 6), false);
});

test('playback and advertised inputs use pinned, one-use commands; HEOS resumes an existing queue', async t => {
  const f = await fixture(t), c = await controller(t, f);
  assert.deepEqual((await c.inputs()).map(item => item.id), ['inputs/tv', 'inputs/optical_in_1', 'inputs/line_in_1']);
  assert.equal(await c.control('input', 'inputs/bluetooth'), false);
  assert.equal(f.writes.length, 0);
  assert.equal(await c.control('play_pause'), true);
  await until(() => c.snapshot().amplifier.playState === 'pause' && !c.snapshot().stale);
  assert.equal(await c.control('next'), true);
  await until(() => !c.snapshot().stale);
  assert.equal(await c.control('input', 'inputs/tv'), true);
  await until(() => c.snapshot().amplifier.media.mid === 'inputs/tv' && !c.snapshot().stale);
  assert.equal(await c.control('heos'), true);
  assert.ok(f.writes.some(item => item.uri === 'player/play_queue?pid=-123&qid=1'));
  await assert.rejects(c.observer.session.command('player/play_next?pid=-123'));
});
test('ordinary HEOS levels pass 20 without scaling or clamping external values', async t => {
  const f = await fixture(t); f.device.volume = 20;
  const c = await controller(t, f);
  c.rotate(1); await until(() => f.device.volume === 21); await sleep(50);
  f.device.volume = 40;
  f.event([...f.sockets][0], 'player_volume_changed', 'level=40&mute=off');
  await until(() => c.snapshot().amplifier.volume === 40);
  assert.equal(feedback(c.snapshot(), c.config).value, '40');
  c.rotate(-1); await until(() => f.device.volume === 39);
  assert.deepEqual(f.writes.map(w => new URLSearchParams(w.uri.split('?')[1]).get('level')), ['21', '39']);
});

test('ordinary volume reaches 0 and 100 and never leaves that range', async t => {
  const f = await fixture(t); f.device.volume = 99;
  const c = await controller(t, f);
  c.rotate(1); await until(() => f.device.volume === 100); await sleep(50);
  c.rotate(1); await sleep(300); assert.equal(f.writes.length, 1);
  f.device.volume = 1;
  f.event([...f.sockets][0], 'player_volume_changed', 'level=1&mute=off');
  await until(() => c.snapshot().amplifier.volume === 1);
  c.rotate(-1); await until(() => f.device.volume === 0); await sleep(50);
  c.rotate(-1); await sleep(300); assert.equal(f.writes.length, 2);
  assert.deepEqual(f.writes.map(w => new URLSearchParams(w.uri.split('?')[1]).get('level')), ['100', '0']);
});
test('bare write API cannot bypass the controller ticket or command range', async t => {
  const f = await fixture(t), c = await controller(t, f);
  for (const uri of ['player/set_volume?pid=-123&level=-1', 'player/set_volume?pid=-123&level=101', 'player/set_volume?pid=-123&level=100', 'player/set_volume?pid=-123&level=11', 'player/set_mute?pid=-123&state=off', 'system/reboot', 'player/volume_up?pid=-123&step=10']) await assert.rejects(c.observer.session.command(uri));
  assert.equal(f.writes.length, 0);
});
test('external mute/volume event changes the display; unknown/stale values are hidden', async t => {
  const f = await fixture(t), c = await controller(t, f);
  f.device.volume = 8; f.device.mute = 'on';
  f.event([...f.sockets][0], 'player_volume_changed', 'level=8&mute=on');
  await until(() => c.snapshot().amplifier.volume === 8);
  assert.equal(feedback(c.snapshot(), c.config).value, '8');
  assert.equal(feedback(c.snapshot(), c.config).status, 'MUTE');
  const old = c.snapshot(); old.stale = true;
  assert.equal(feedback(old, c.config).value, '--');
  assert.equal(feedback(undefined, c.config).value, '--');
});
test('pending dial requests are discarded across disconnect and never replayed', async t => {
  const f = await fixture(t), c = await controller(t, f);
  const diagnostics = [];
  c.on('diagnostic', entry => diagnostics.push(entry));
  c.rotate(1); [...f.sockets][0].destroy();
  await until(() => c.snapshot().generation >= 2 && c.snapshot().connection === 'ready');
  await sleep(300);
  assert.equal(f.writes.length, 0); assert.equal(c.snapshot().amplifier.volume, 10);
  assert.ok(diagnostics.some(entry => entry.event === 'connection' && entry.connection === 'disconnected'));
  assert.ok(diagnostics.some(entry => entry.event === 'transport_lost' && entry.code === 'connection_closed'));
  assert.ok(diagnostics.some(entry => entry.event === 'backoff' && entry.retryMs > 0));
  assert.ok(diagnostics.some(entry => entry.event === 'connection' && entry.connection === 'ready' && entry.generation >= 2));
});
test('timed out write and queued turns are not resent after reconnect', async t => {
  const f = await fixture(t, ({ name }) => name === 'player/set_volume');
  const c = await controller(t, f);
  const diagnostics = [];
  c.on('diagnostic', entry => diagnostics.push(entry));
  c.rotate(1); await until(() => f.writes.length === 1);
  c.rotate(20);
  await until(() => c.snapshot().generation >= 2 && c.snapshot().connection === 'ready');
  await sleep(300);
  assert.equal(f.writes.length, 1);
  assert.ok(diagnostics.some(entry => entry.event === 'operation_failed' && entry.code === 'timeout' && entry.phase === 'write' && entry.operation === 'volume'));
  assert.ok(!/SYNTHETIC|127\.0\.0\.1|pid=-123/.test(JSON.stringify(diagnostics)));
});
test('known mute can be released at HEOS level 50 without an independent cap', async t => {
  const f = await fixture(t); f.device.volume = 50; f.device.mute = 'on';
  const c = await controller(t, f);
  assert.equal(await c.toggleMute(), true);
  assert.equal(f.writes.length, 1);
  assert.equal(f.device.volume, 50);
  assert.equal(f.device.mute, 'off');
  assert.equal(c.snapshot().connection, 'ready');
  assert.equal(c.snapshot().generation, 1);
});
test('external transition crossing preflight read drops the intended adjustment', async t => {
  let volumeReads = 0;
  const f = await fixture(t, ({ socket, name, response, event, device }) => {
    if (name === 'player/get_volume' && ++volumeReads === 2) {
      device.volume = 1; event(socket, 'player_volume_changed', 'level=1&mute=off');
      setTimeout(() => response(socket, name, 'pid=-123&level=10'), 5);
      return true;
    }
  });
  const c = await controller(t, f); c.rotate(1); await sleep(350);
  assert.equal(f.writes.length, 0); assert.equal(c.snapshot().amplifier.volume, 1);
});
test('success acknowledgement alone never becomes a predicted volume', async t => {
  const f = await fixture(t, ({ socket, name, p, response }) => {
    if (name === 'player/set_volume') { response(socket, name, `pid=${p.get('pid')}&level=${p.get('level')}`); return true; }
  });
  const c = await controller(t, f); c.rotate(1);
  await until(() => f.writes.length === 1); await sleep(100);
  assert.equal(c.snapshot().amplifier.volume, 10);
});

test('a volume notification during post-write confirmation preserves the connection and observed value', async t => {
  let confirming = false;
  const f = await fixture(t, ({ socket, name, p, response, event, device }) => {
    if (name === 'player/set_volume') {
      device.volume = Number(p.get('level'));
      confirming = true;
      response(socket, name, `pid=${device.pid}&level=${device.volume}`);
      return true;
    }
    if (name === 'player/get_volume' && confirming) {
      confirming = false;
      event(socket, 'player_volume_changed', `level=${device.volume}&mute=${device.mute}`);
      response(socket, name, `pid=${device.pid}&level=10`);
      return true;
    }
  });
  const c = await controller(t, f);
  const states = [];
  c.on('state', state => states.push(state));
  c.rotate(1);
  await until(() => f.writes.length === 1);
  await sleep(250);
  assert.equal(c.snapshot().generation, 1);
  assert.equal(c.snapshot().amplifier.volume, 11);
  assert.ok(states.every(state => state.connection === 'ready' && !state.stale));
  assert.equal(f.writes.length, 1);
});
test('saved settings survive a controller restart with no implicit writes', async t => {
  const f = await fixture(t), c = await controller(t, f);
  const saved = JSON.parse(JSON.stringify(c.config)); await c.stop();
  const next = await controller(t, f, saved);
  assert.equal(next.config.serial, 'SYNTHETIC-M1');
  assert.equal(next.config.schemaVersion, 2);
  assert.equal(next.config.writesEnabled, true);
  assert.equal(Object.hasOwn(next.config, 'maximumVolume'), false);
  assert.equal(next.snapshot().amplifier.volume, 10);
  assert.equal(f.writes.length, 0);
});

test('a mismatching serial is never subscribed or writable', async t => {
  const f = await fixture(t); f.device.serial = 'OTHER-SYNTHETIC';
  const c = new M1Controller(normalize({ schemaVersion: 2, serial: 'SYNTHETIC-M1', writesEnabled: true }), {
    port: f.port, resolve: async () => ['127.0.0.1'], backoffMs: 10, maxBackoffMs: 20
  });
  void c.start(); t.after(() => c.stop());
  await until(() => f.commands.length >= 2);
  assert.equal(c.rotate(1), false);
  assert.equal(f.commands.some(uri => uri.includes('register_for_change_events')), false);
  assert.equal(f.writes.length, 0);
});
test('settings replacement stops old pending turns before a new controller starts', async t => {
  const f = await fixture(t), old = await controller(t, f);
  old.rotate(1); await old.stop();
  const next = await controller(t, f, { writesEnabled: false });
  await sleep(300);
  assert.equal(old.rotate(1), false); assert.equal(next.config.writesEnabled, false);
  assert.equal(f.writes.length, 0);
});
test('the send-time guard rechecks an external change after preflight', async t => {
  const f = await fixture(t), c = await controller(t, f);
  const session = c.observer.session, guard = session.beforeSend.bind(session);
  session.beforeSend = uri => {
    if (uri.startsWith('player/set_volume')) c.observer.setField('volume', 1, 'event/player_volume_changed');
    guard(uri);
  };
  c.rotate(1); await sleep(350);
  assert.equal(f.writes.length, 0);
});

test('a complete resynchronization on the same socket invalidates an in-flight intent', async t => {
  let active, reads = 0;
  const f = await fixture(t, ({ socket, name, response }) => {
    if (name === 'player/get_volume' && ++reads === 2) {
      active.observer.state.stale = true; active.observer.publish();
      active.observer.state.stale = false; active.observer.publish();
      response(socket, name, 'pid=-123&level=10');
      return true;
    }
  });
  active = await controller(t, f);
  const generation = active.snapshot().generation;
  active.rotate(1); await sleep(350);
  assert.equal(active.snapshot().generation, generation);
  assert.equal(f.writes.length, 0);
});

test('a send permission is bound to one exact command and consumed once', async t => {
  const f = await fixture(t), c = await controller(t, f);
  const session = c.observer.session, guard = session.beforeSend.bind(session);
  let differentBlocked = false, replayBlocked = false;
  session.beforeSend = uri => {
    if (!uri.startsWith('player/set_volume')) return guard(uri);
    try { guard('player/set_volume?pid=-123&level=9'); } catch { differentBlocked = true; }
    guard(uri);
    try { guard(uri); } catch { replayBlocked = true; }
  };
  c.rotate(1); await until(() => f.writes.length === 1);
  assert.equal(differentBlocked, true);
  assert.equal(replayBlocked, true);
  assert.equal(f.writes[0].uri, 'player/set_volume?pid=-123&level=11');
});
