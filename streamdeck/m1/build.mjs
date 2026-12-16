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
const definitions = JSON.parse(fs.readFileSync('actions.json', 'utf8'));
if (manifest.Actions.length !== definitions.length || definitions.some(d => !manifest.Actions.some(a => a.UUID === `com.frogmagical.heosm1.${d.id}` && a.Icon === `imgs/actions/${d.id}` && JSON.stringify(a.Controllers) === JSON.stringify(d.controllers)))) throw new Error('Action catalogue and manifest must agree');
if (locked.version !== metadata.version || locked.packages[''].version !== metadata.version || manifest.Version !== `${metadata.version}.0`) {
  throw new Error('package.json, lockfile and manifest versions must agree');
}
const out = 'dist/com.frogmagical.heosm1.sdPlugin';
fs.mkdirSync(out, { recursive: true });
for (const file of ['.sdignore', 'manifest.json', 'layouts/control.json', 'layouts/nowplaying.json', 'layouts/level.json', 'ui/index.html', 'ui/inspector.js']) {
  fs.mkdirSync(path.dirname(`${out}/${file}`), { recursive: true });
  fs.copyFileSync(`plugin/${file}`, `${out}/${file}`);
}
fs.writeFileSync(`${out}/package.json`, JSON.stringify({ type: 'module' }));
await build({ entryPoints: ['src/plugin.ts'], outfile: `${out}/bin/plugin.js`, bundle: true, platform: 'node', format: 'esm', target: 'node24',
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' }, legalComments: 'eof' });
await build({ entryPoints: ['src/core.ts'], outfile: 'dist/core.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24',
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' } });
await build({ entryPoints: ['src/icons.ts'], outfile: 'dist/icons.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24' });
const lineIcons = await import(`./dist/icons.mjs?${Date.now()}`);
// Line-art SVG dial icons, identical to the live images the plugin sets.
const svgIcons = { 'volume-dial': lineIcons.speakerBody(false), volume: lineIcons.speakerBody(false), bass: lineIcons.waveBody('bass'), treble: lineIcons.waveBody('treble') };
// Original geometric icon, generated locally without image libraries or third-party art.
await build({ entryPoints: ['src/device-settings.ts'], outfile: 'dist/device-settings.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24' });
function crc32(data) { let n = 0xffffffff; for (const byte of data) { n ^= byte; for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0); } return (n ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const body = Buffer.concat([Buffer.from(type), data]), header = Buffer.alloc(4), crc = Buffer.alloc(4); header.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([header, body, crc]); }
const font = {
  A:'01110/10001/10001/11111/10001/10001/10001', B:'11110/10001/10001/11110/10001/10001/11110', C:'01111/10000/10000/10000/10000/10000/01111', D:'11110/10001/10001/10001/10001/10001/11110',
  E:'11111/10000/10000/11110/10000/10000/11111', F:'11111/10000/10000/11110/10000/10000/10000', H:'10001/10001/10001/11111/10001/10001/10001', I:'11111/00100/00100/00100/00100/00100/11111',
  L:'10000/10000/10000/10000/10000/10000/11111', M:'10001/11011/10101/10101/10001/10001/10001', N:'10001/11001/11001/10101/10011/10011/10001', O:'01110/10001/10001/10001/10001/10001/01110',
  P:'11110/10001/10001/11110/10000/10000/10000', Q:'01110/10001/10001/10001/10101/10010/01101', R:'11110/10001/10001/11110/10100/10010/10001', S:'01111/10000/10000/01110/00001/00001/11110',
  T:'11111/00100/00100/00100/00100/00100/00100', U:'10001/10001/10001/10001/10001/10001/01110', V:'10001/10001/10001/10001/10001/01010/00100', X:'10001/10001/01010/00100/01010/10001/10001',
  Y:'10001/10001/01010/00100/00100/00100/00100', '+':'00000/00100/00100/11111/00100/00100/00000', '-':'00000/00000/00000/11111/00000/00000/00000', '/':'00001/00010/00010/00100/01000/01000/10000'
};
function icon(size, label = '') {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const scale = Math.max(1, Math.floor((size - 12) / Math.max(label.length * 6 - 1, 7)));
  const left = Math.floor((size - (label.length * 6 - 1) * scale) / 2), top = Math.floor((size - 7 * scale) / 2);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x / size - 0.5, y / size - 0.5);
    const col = Math.floor((x - left) / scale), row = Math.floor((y - top) / scale);
    const glyph = font[label[Math.floor(col / 6)]]?.split('/');
    const lit = label ? row >= 0 && row < 7 && col >= 0 && col % 6 < 5 && glyph?.[row]?.[col % 6] === '1' : (r > 0.29 && r < 0.34) || (Math.abs(x / size - 0.5) < 0.035 && y / size > 0.16 && y / size < 0.45);
    const i = y * (size * 4 + 1) + 1 + x * 4;
    rows[i] = rows[i + 1] = rows[i + 2] = lit ? 240 : 18; rows[i + 3] = 255;
  }
  const h = Buffer.alloc(13); h.writeUInt32BE(size); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', h), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
fs.mkdirSync(`${out}/imgs`, { recursive: true });
fs.writeFileSync(`${out}/imgs/icon.png`, icon(72));
fs.writeFileSync(`${out}/imgs/icon@2x.png`, icon(144));
fs.mkdirSync(`${out}/imgs/actions`, { recursive: true });
const expectedIcons = new Set(definitions.flatMap(d => svgIcons[d.id] ? [`${d.id}.svg`] : [`${d.id}.png`, `${d.id}@2x.png`]));
for (const file of fs.readdirSync(`${out}/imgs/actions`)) {
  if (/\.(png|svg)$/.test(file) && !expectedIcons.has(file)) fs.unlinkSync(`${out}/imgs/actions/${file}`);
}
for (const definition of definitions) {
  if (svgIcons[definition.id]) { fs.writeFileSync(`${out}/imgs/actions/${definition.id}.svg`, lineIcons.svgDocument(svgIcons[definition.id])); continue; }
  fs.writeFileSync(`${out}/imgs/actions/${definition.id}.png`, icon(72, definition.glyph));
  fs.writeFileSync(`${out}/imgs/actions/${definition.id}@2x.png`, icon(144, definition.glyph));
}
let notices = 'Bundled third-party runtime licenses\n';
for (const name of ['@elgato/streamdeck', '@elgato/utils', '@streamdeck/core', 'ws', 'xmlchars']) {
  const filename = `node_modules/${name}/LICENSE`;
  notices += `\n=== ${name} ===\n${fs.readFileSync(filename, 'utf8')}\n`;
}
fs.writeFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, notices);
fs.appendFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, `\n=== saxes 6.0.0 ===\n${fs.readFileSync('licenses/saxes.LICENSE', 'utf8')}\n`);
console.log(`Built ${out}`);
