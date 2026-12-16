// Line-art dial icons on a 144 viewBox: white strokes, red cross for mute, grey when unknown.
// Shared by the plugin (live dial/touch icons) and build.mjs (static manifest icons).
const stroke = (color: string, d: string) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`;
export const svgDocument = (body: string, size = 144) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 144 144">${body}</svg>`;
export function speakerBody(mute: boolean, known = true) {
  const color = known ? '#ffffff' : '#6b6b6b';
  const cone = stroke(color, 'M18 54h22l30-28v92l-30-28H18z');
  if (mute && known) return cone + stroke('#e5383b', 'M90 54l36 36M126 54l-36 36');
  return cone + (known ? stroke(color, 'M88 52a28 28 0 0 1 0 40M102 36a50 50 0 0 1 0 72') : '');
}
// Bass: one slow period. Treble: four fast periods. Same width, stroke and height.
export function waveBody(kind: 'bass' | 'treble', known = true) {
  const periods = kind === 'bass' ? 1 : 4, amplitude = kind === 'bass' ? 34 : 22, points: string[] = [];
  for (let i = 0; i <= 96; i++) { const x = 20 + i * 104 / 96; points.push(`${x.toFixed(1)} ${(72 - amplitude * Math.sin(2 * Math.PI * periods * i / 96)).toFixed(1)}`); }
  return stroke(known ? '#ffffff' : '#6b6b6b', `M${points.join('L')}`);
}

// Keypad icons: same 144 viewBox, stroke and padding; transparent background (no rect).
export const WHITE = '#ffffff', GREY = '#6b6b6b';
const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const glyphs: Record<string, string> = {
  play: 'M50 32v80l64-40z',
  pause: 'M54 36v72M90 36v72',
  playPause: 'M24 40v64l44-32zM92 40v64M116 40v64',
  next: 'M32 36v72l56-36zM108 36v72',
  previous: 'M112 36v72l-56-36zM36 36v72',
  volumeUp: 'M18 54h22l30-28v92l-30-28H18zM90 72h36M108 54v36',
  volumeDown: 'M18 54h22l30-28v92l-30-28H18zM90 72h36',
  optical: 'M38 36h68v48l-16 22H54L38 84zM72 56a10 10 0 1 0 0.1 0',
  hdmi: 'M24 50h96v26l-14 20H38L24 76zM46 66h52',
  analog: 'M46 50a22 22 0 1 0 0.1 0M46 66a6 6 0 1 0 0.1 0M98 50a22 22 0 1 0 0.1 0M98 66a6 6 0 1 0 0.1 0',
  queue: 'M22 40h64M22 72h64M22 104h40M90 84v36l30-18z',
  note: 'M58 104V36l56-12v68M44 90a14 14 0 1 0 0.1 0M100 78a14 14 0 1 0 0.1 0',
  input: 'M84 32h30v80H84M22 72h66M66 50l22 22-22 22',
  gauge: 'M24 100a48 48 0 1 1 96 0M72 100l28-34',
  direct: 'M18 72h104M100 50l22 22-22 22',
  sliders: 'M36 28v88M72 28v88M108 28v88M24 92h24M60 48h24M96 72h24',
  filter: 'M18 48h60c22 0 30 50 48 62M18 116h108'
};
export function glyph(name: string, color = WHITE) {
  return `<path d="${glyphs[name]}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`;
}
// Icon shrunk into the upper area with a small name underneath (inputs, values, modes).
export function labeled(body: string, label: string, color = WHITE) {
  const text = label.length > 10 ? `${label.slice(0, 9)}…` : label;
  return `<g transform="translate(22 0) scale(0.694)">${body}</g><text x="72" y="132" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="600" fill="${color}">${esc(text)}</text>`;
}
// Large value with a small caption, for information keys.
export function valueBody(value: string, caption: string, color = WHITE) {
  return `<text x="72" y="84" text-anchor="middle" font-family="sans-serif" font-size="44" font-weight="600" fill="${color}">${esc(value.slice(0, 6))}</text><text x="72" y="124" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="600" fill="${GREY}">${esc(caption)}</text>`;
}
export const inputGlyph = (id: string) => id === 'inputs/optical_in_1' ? 'optical' : id === 'inputs/tv' ? 'hdmi' : id === 'inputs/line_in_1' ? 'analog' : id.startsWith('inputs/') ? 'input' : 'queue';
// Static manifest icon per action id (also the fallback when no live state is shown).
export function staticIcon(id: string) {
  const g = (name: string) => glyph(name);
  const map: Record<string, string> = {
    'volume-dial': speakerBody(false), volume: speakerBody(false), mute: speakerBody(false),
    'volume-up': g('volumeUp'), 'volume-down': g('volumeDown'),
    optical: labeled(g('optical'), 'OPTICAL'), hdmi: labeled(g('hdmi'), 'HDMI'), analog: labeled(g('analog'), 'ANALOG'),
    'heos-queue': labeled(g('queue'), 'HEOS'), 'input-selector': g('input'),
    play: g('play'), pause: g('pause'), 'play-pause': g('playPause'), 'previous-track': g('previous'), 'next-track': g('next'),
    nowplaying: g('note'), 'current-input': g('input'), 'volume-limit': g('gauge'),
    bass: waveBody('bass'), treble: waveBody('treble'), direct: labeled(g('direct'), 'DIRECT'), 'bass-boost': labeled(waveBody('bass'), 'BOOST'),
    'sound-mode': g('sliders'), 'digital-filter': g('filter'), control: g('sliders')
  };
  return map[id] ?? g('sliders');
}
