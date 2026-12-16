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
