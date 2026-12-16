import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
process.chdir(root);
const metadata = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const locked = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const manifest = JSON.parse(fs.readFileSync('plugin/manifest.json', 'utf8'));
if (locked.version !== metadata.version || locked.packages[''].version !== metadata.version || manifest.Version !== `${metadata.version}.0`) {
  throw new Error('package.json, lockfile and manifest versions must agree');
}
const out = 'dist/com.frogmagical.heosm1.sdPlugin';
fs.mkdirSync(out, { recursive: true });
for (const file of ['.sdignore', 'manifest.json', 'layouts/volume.json', 'layouts/control.json', 'layouts/nowplaying.json', 'ui/index.html', 'ui/inspector.js']) {
  fs.mkdirSync(path.dirname(`${out}/${file}`), { recursive: true });
  fs.copyFileSync(`plugin/${file}`, `${out}/${file}`);
}
fs.writeFileSync(`${out}/package.json`, JSON.stringify({ type: 'module' }));
await build({ entryPoints: ['src/plugin.ts'], outfile: `${out}/bin/plugin.js`, bundle: true, platform: 'node', format: 'esm', target: 'node24',
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' }, legalComments: 'eof' });
await build({ entryPoints: ['src/core.ts'], outfile: 'dist/core.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24',
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' } });
// Original geometric icon, generated locally without image libraries or third-party art.
await build({ entryPoints: ['src/device-settings.ts'], outfile: 'dist/device-settings.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24' });
function crc32(data) { let n = 0xffffffff; for (const byte of data) { n ^= byte; for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0); } return (n ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const body = Buffer.concat([Buffer.from(type), data]), header = Buffer.alloc(4), crc = Buffer.alloc(4); header.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([header, body, crc]); }
function icon(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x / size - 0.5, y / size - 0.5);
    const lit = (r > 0.29 && r < 0.34) || (Math.abs(x / size - 0.5) < 0.035 && y / size > 0.16 && y / size < 0.45);
    const i = y * (size * 4 + 1) + 1 + x * 4;
    rows[i] = lit ? 110 : 18; rows[i + 1] = lit ? 205 : 18; rows[i + 2] = lit ? 255 : 18; rows[i + 3] = 255;
  }
  const h = Buffer.alloc(13); h.writeUInt32BE(size); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', h), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
fs.mkdirSync(`${out}/imgs`, { recursive: true });
fs.writeFileSync(`${out}/imgs/icon.png`, icon(72));
fs.writeFileSync(`${out}/imgs/icon@2x.png`, icon(144));
let notices = 'Bundled third-party runtime licenses\n';
for (const name of ['@elgato/streamdeck', '@elgato/utils', '@streamdeck/core', 'ws', 'xmlchars']) {
  const filename = `node_modules/${name}/LICENSE`;
  notices += `\n=== ${name} ===\n${fs.readFileSync(filename, 'utf8')}\n`;
}
fs.writeFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, notices);
fs.appendFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, `\n=== saxes 6.0.0 ===\n${fs.readFileSync('licenses/saxes.LICENSE', 'utf8')}\n`);
console.log(`Built ${out}`);
