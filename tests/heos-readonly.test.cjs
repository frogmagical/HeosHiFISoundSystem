// Built-in Node test runner; no npm install. Uses only loopback TCP.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawn } = require('node:child_process');
const path = require('node:path');

async function probe(mode) {
  const received = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let pending = '';
    socket.on('data', chunk => {
      pending += chunk.toString('utf8');
      let end;
      while ((end = pending.indexOf('\r\n')) >= 0) {
        const uri = pending.slice(0, end);
        pending = pending.slice(end + 2);
        received.push(uri);
        const command = uri.replace('heos://', '').split('?')[0];
        if (mode === 'timeout') continue;
        if (mode === 'disconnect') { socket.end(); continue; }
        if (mode === 'malformed') { socket.write('{bad json}\r\n'); continue; }
        let payload;
        if (command === 'player/get_players') {
          const player = { pid: -123, model: mode === 'wrong-model' ? 'Other' : 'Marantz MODEL M1', serial: 'SYNTHETIC', name: 'テスト' };
          payload = mode === 'ambiguous' ? [player, { ...player, pid: 456 }] : [player];
        }
        if (command === 'player/get_player_info') payload = { pid: -123, model: 'Marantz MODEL M1', name: 'テスト' };
        if (command === 'browse/get_music_sources') payload = [];
        const response = {
          heos: { command, result: mode === 'failure' && command === 'player/get_volume' ? 'fail' : 'success', message: uri.includes('?') ? 'pid=-123' : '' },
          ...(payload !== undefined ? { payload } : {})
        };
        const bytes = Buffer.from(JSON.stringify(response) + '\r\n');
        if (mode === 'fragmented') {
          socket.write(JSON.stringify({ heos: { command: 'event/player_volume_changed', message: 'pid=-123&level=10&mute=off' } }) + '\r\n');
          socket.write(bytes.subarray(0, bytes.length - 7));
          setTimeout(() => { if (!socket.destroyed) socket.write(bytes.subarray(bytes.length - 7)); }, 10);
        } else socket.write(bytes);
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const modulePath = path.resolve(__dirname, '../src/Heos.ReadOnly.psm1').replaceAll("'", "''");
    const script = `Import-Module '${modulePath}' -Force; Invoke-HeosReadSession -DeviceAddress 127.0.0.1 -Port ${server.address().port} -TimeoutMilliseconds 500 | ConvertTo-Json -Depth 20 -Compress`;
    const output = await new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => stdout += chunk);
      child.stderr.on('data', chunk => stderr += chunk);
      const timeout = setTimeout(() => { child.kill(); reject(new Error('Test process deadline exceeded')); }, 15000);
      child.on('error', error => { clearTimeout(timeout); reject(error); });
      child.on('close', code => { clearTimeout(timeout); code === 0 ? resolve(stdout) : reject(new Error(stderr)); });
    });
    return { report: JSON.parse(output), received };
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
}

for (const mode of ['success', 'fragmented']) {
  test(`seven read-only queries: ${mode}`, async () => {
    const { report, received } = await probe(mode);
    assert.equal(report.Successful, true);
    assert.equal(report.Commands.length, 7);
    assert.deepEqual(received, [
      'heos://player/get_players',
      ...['get_player_info', 'get_volume', 'get_mute', 'get_play_state', 'get_now_playing_media'].map(name => `heos://player/${name}?pid=-123`),
      'heos://browse/get_music_sources'
    ]);
    assert.equal(report.Player.pid, -123);
  });
}
for (const mode of ['wrong-model', 'ambiguous', 'timeout', 'disconnect', 'malformed']) {
  test(`safe failure: ${mode}`, async () => {
    const { report, received } = await probe(mode);
    assert.equal(report.Successful, false);
    assert.ok(report.Error);
    assert.deepEqual(received, ['heos://player/get_players']);
  });
}
test('HEOS fail is retained and fails overall assessment', async () => {
  const { report } = await probe('failure');
  assert.equal(report.Successful, false);
  assert.equal(report.Commands.length, 7);
  assert.equal(report.Commands[2].Response.heos.result, 'fail');
});
