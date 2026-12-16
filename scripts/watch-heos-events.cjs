'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { Observer, discover } = require('../src/heos-events.cjs');

async function main() {
  const args = Object.fromEntries(Array.from({ length: (process.argv.length - 2) / 2 }, (_, i) => [process.argv[2 + i * 2], process.argv[3 + i * 2]]));
  const config = JSON.parse(fs.readFileSync(args['--config'], 'utf8').replace(/^\uFEFF/, ''));
  if (!config.device.serial) throw new Error('Set device.serial in the ignored local config first');
  for (const [key, min, max] of [['--duration', 5, 86400], ['--heartbeat', 1, 3600], ['--poll', 5, 3600], ['--recycle-after', 0, 3600]]) {
    if (!Number.isInteger(Number(args[key])) || Number(args[key]) < min || Number(args[key]) > max) throw new Error(`Invalid ${key}`);
  }
  const output = path.resolve(args['--output']);
  // Require an ignored conventional location; never accidentally write raw logs under docs/.
  const logRoot = path.resolve(__dirname, '../logs');
  const relative = path.relative(logRoot, output);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Output must be inside repository logs/');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const fd = fs.openSync(output, 'a');
  const controller = new AbortController();
  let observer;
  let bytesWritten = 0;
  let logLimitReached = false;
  const record = (type, data) => {
    if (logLimitReached) return;
    const line = JSON.stringify({ time: new Date().toISOString(), generation: observer?.state.generation ?? 0, type, ...data }) + '\n';
    bytesWritten += Buffer.byteLength(line);
    if (bytesWritten > 50 * 1024 * 1024) {
      logLimitReached = true;
      fs.writeSync(fd, JSON.stringify({ time: new Date().toISOString(), type: 'log_limit_reached' }) + '\n');
      controller.abort();
      process.exitCode = 1;
      return;
    }
    fs.writeSync(fd, line);
  };
  observer = new Observer({
    model: config.device.expectedModel, serial: config.device.serial,
    timeoutMs: config.connection.timeoutMilliseconds, port: config.connection.port,
    heartbeatMs: Number(args['--heartbeat']) * 1000, pollMs: Number(args['--poll']) * 1000,
    record,
    resolve: signal => config.device.hostOverride ? Promise.resolve([config.device.hostOverride]) : discover(args['--local-addresses'].split(','), config.discovery.timeoutSeconds * 1000, signal)
  });
  let stopping = false;
  const stop = () => { if (!stopping) { stopping = true; void observer.stop(controller); } };
  const timer = setTimeout(stop, Number(args['--duration']) * 1000);
  const recycle = Number(args['--recycle-after']) ? setTimeout(() => {
    record('client_disconnect_test', {});
    observer.session?.close();
  }, Number(args['--recycle-after']) * 1000) : null;
  const input = readline.createInterface({ input: process.stdin });
  input.on('line', line => {
    const text = line.trim();
    if (text === 'stop') stop();
    else if (text) record('user_marker', { label: text.slice(0, 200) });
  });
  process.on('SIGINT', stop);
  let lastConnection;
  observer.on('state', state => {
    if (state.connection !== lastConnection) {
      lastConnection = state.connection;
      console.log(`Connection: ${state.connection}; generation: ${state.generation}; stale: ${state.stale}`);
    }
  });
  try {
    record('observation_start', { durationSeconds: Number(args['--duration']), heartbeatSeconds: Number(args['--heartbeat']), pollSeconds: Number(args['--poll']) });
    console.log('Observation only. Enter labels to mark iPhone actions; enter stop to finish.');
    await observer.run(controller.signal);
    record('observation_end', { metrics: observer.metrics });
    console.log(JSON.stringify(observer.metrics));
    if (!observer.metrics.ready) process.exitCode = 1;
  } finally {
    clearTimeout(timer); clearTimeout(recycle);
    input.close(); process.removeListener('SIGINT', stop);
    fs.closeSync(fd);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
