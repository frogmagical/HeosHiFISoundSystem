// The actual bundled official SDK connects only to a fake Stream Deck host on loopback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function until(predicate) { const end = Date.now() + 5000; while (!predicate()) { if (Date.now() > end) throw new Error('SDK host deadline'); await sleep(10); } }
test('official SDK registration, unknown display, dial events and persisted settings after restart', async t => {
  const host = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => host.once('listening', resolve));
  let saved = { serial: '', maximumVolume: 20, writesEnabled: true, localAddress: '' };
  const action = 'com.frogmagical.heosm1.volume', context = 'synthetic-action', device = 'synthetic-deck';
  const clients = [];
  t.after(async () => { for (const c of clients) c.kill('SIGKILL'); for (const s of host.clients) s.terminate(); await new Promise(resolve => host.close(resolve)); });
  async function start(extraArguments = []) {
    const info = { application: { language: 'ja', platform: 'windows', platformVersion: '10', version: '8.0.0.24582' },
      plugin: { uuid: 'com.frogmagical.heosm1', version: '0.3.0.0' }, devices: [{ id: device, name: 'Synthetic Deck', type: 5, size: { columns: 4, rows: 2 } }] };
    const messages = []; let socket, errors = '';
    const connected = new Promise(resolve => host.once('connection', s => {
      socket = s;
      s.on('message', raw => {
        const m = JSON.parse(raw); messages.push(m);
        if (m.event === 'getGlobalSettings') s.send(JSON.stringify({ event: 'didReceiveGlobalSettings', context: m.context, id: m.id, payload: { settings: saved } }));
        if (m.event === 'setGlobalSettings') saved = m.payload;
      }); resolve();
    }));
    const child = spawn(process.execPath, [...extraArguments, 'bin/plugin.js', '-port', String(host.address().port), '-pluginUUID', 'com.frogmagical.heosm1', '-registerEvent', 'registerPlugin', '-info', JSON.stringify(info)], {
      cwd: path.join(root, 'dist/com.frogmagical.heosm1.sdPlugin'), stdio: ['ignore', 'ignore', 'pipe']
    });
    clients.push(child); child.stderr.on('data', chunk => errors += chunk);
    await Promise.race([connected, new Promise((_, reject) => child.once('exit', () => reject(new Error(errors || 'SDK process exited'))))]);
    await until(() => messages.some(m => m.event === 'getGlobalSettings'));
    const send = (event, payload = {}, selectedAction = action, selectedContext = context) => socket.send(JSON.stringify({ event, action: selectedAction, context: selectedContext, device, payload }));
    send('willAppear', { settings: {}, coordinates: { column: 0, row: 0 }, controller: 'Encoder', isInMultiAction: false });
    await until(() => messages.some(m => m.event === 'setFeedback' && m.payload.value === '--'));
    send('propertyInspectorDidAppear');
    await until(() => messages.some(m => m.event === 'sendToPropertyInspector' && m.payload.kind === 'config'));
    return { child, messages, send };
  }
  const first = await start();
  const logPath = path.join(root, 'dist/com.frogmagical.heosm1.sdPlugin/logs/com.frogmagical.heosm1.0.log');
  await until(() => fs.existsSync(logPath) && fs.readFileSync(logPath, 'utf8').includes('HEOS M1 diagnostics active'));
  assert.ok(first.messages.some(m => m.event === 'registerPlugin'));
  first.send('willAppear', { settings: { operation: 'pause' }, coordinates: { column: 1, row: 0 }, controller: 'Keypad', isInMultiAction: false, state: 0 }, 'com.frogmagical.heosm1.control', 'synthetic-control');
  await until(() => first.messages.some(m => m.event === 'setImage' && m.context === 'synthetic-control'));
  first.send('keyUp', { settings: { operation: 'pause' }, coordinates: { column: 1, row: 0 }, controller: 'Keypad', isInMultiAction: false, state: 0 }, 'com.frogmagical.heosm1.control', 'synthetic-control');
  await until(() => first.messages.some(m => m.event === 'showAlert' && m.context === 'synthetic-control'));
  first.send('willAppear', { settings: {}, coordinates: { column: 2, row: 0 }, controller: 'Encoder', isInMultiAction: false }, 'com.frogmagical.heosm1.nowplaying', 'synthetic-media');
  await until(() => first.messages.some(m => m.event === 'setFeedback' && m.context === 'synthetic-media' && m.payload.title === '--'));
  await until(() => saved.schemaVersion === 2 && !Object.hasOwn(saved, 'maximumVolume'));
  assert.equal(saved.writesEnabled, false);
  first.send('dialRotate', { ticks: 200, pressed: false }); first.send('dialUp', { pressed: false });
  await until(() => first.messages.filter(m => m.event === 'showAlert').length >= 2);
  first.send('sendToPlugin', { kind: 'save', config: { ...saved, writesEnabled: true } });
  await until(() => saved.writesEnabled === true);
  first.child.kill('SIGKILL');
  const second = await start();
  const restored = second.messages.find(m => m.event === 'sendToPropertyInspector' && m.payload.kind === 'config');
  assert.equal(restored.payload.config.schemaVersion, 2);
  assert.equal(Object.hasOwn(restored.payload.config, 'maximumVolume'), false);
  assert.equal(restored.payload.config.writesEnabled, true);
  assert.ok(second.messages.filter(m => m.event === 'setFeedback').every(m => m.payload.value === '--'));
  second.child.kill('SIGKILL');
  const third = await start(['--import', "data:text/javascript,setTimeout(() => { Promise.reject(new Error('SYNTHETIC-PRIVATE-ERROR')); }, 1000);"]);
  const exitCode = await new Promise(resolve => third.child.once('exit', code => resolve(code)));
  assert.equal(exitCode, 1);
  const log = fs.readFileSync(logPath, 'utf8');
  assert.ok(log.includes('HEOS unhandled_rejection'));
  assert.ok(log.includes('SYNTHETIC-PRIVATE-ERROR')); // Local logs retain the requested error detail.
  assert.ok(log.includes('Error:'));
});
