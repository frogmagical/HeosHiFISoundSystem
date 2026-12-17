import streamDeck, { action, SingletonAction, type DialRotateEvent, type DialUpEvent, type KeyUpEvent, type TouchTapEvent, type WillAppearEvent, type WillDisappearEvent, type DidReceiveSettingsEvent, type SendToPluginEvent, type PropertyInspectorDidAppearEvent } from '@elgato/streamdeck';
import { M1Controller, defaults, feedback, normalize, scan, failureCode, type Config, type Input } from './core.js';
import { DeviceSettingsClient, descriptionLocation, type DeviceSettings } from './device-settings.js';
import catalogue from '../actions.json' with { type: 'json' };
import { SpotifyClient, readSpotify, type SpotifyStore } from './spotify.js';
import { SystemMediaWatcher } from './system-media.js';
import { GREY, WHITE, glyph, inputGlyph, speakerBody, spotifyBody, svgDocument, toneBody, waveBody } from './icons.js';
type Settings = { operation?: string; input?: string; step?: number; value?: number; mode?: string; customIcon?: boolean };
type Definition = { id: string; name: string; family?: string; operation?: string; input?: string; readOnly?: boolean; legacy?: boolean; deviceSettings?: boolean; controllers: string[]; glyph: string; help: string; step?: boolean; value?: boolean; mode?: boolean };
let config: Config = { ...defaults }, controller: M1Controller | undefined;
let configuration = Promise.resolve();
let inputs: Input[] = [], inputGeneration = -1, inputLoading: Promise<void> | undefined;
let deviceClient: DeviceSettingsClient | undefined, deviceGeneration = -1, deviceSettings: DeviceSettings | undefined;
let settingBusy = false;
// Spotify credentials live beside the M1 config in the global settings (local only, never sent to the PI).
const spotify = new SpotifyClient(readSpotify(undefined), async store => { await persist(store); });
const SPOTIFY_SID = '4'; // HEOS CLI source id of Spotify (spec value).
async function persist(store: SpotifyStore = spotify.state) { await streamDeck.settings.setGlobalSettings({ ...config, spotify: store }); }
// Provisional Bass/Treble targets: dial ticks aggregate here and are written as one value.
const levelTargets = new Map<'bass' | 'treble' | 'volumeLimit', number>();
// Volume Limit as the HEOS app shows it: ON = 20..95 %, OFF = 100 (device value). The last ON value is restored by push.
const levelRange = (op: string): [number, number] => op === 'volumeLimit' ? [20, 95] : [-5, 5];
const LIMIT_OFF = 100;
let lastLimit = 50;
const limitOn = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 20 && (v as number) <= 95;
let levelTimer: ReturnType<typeof setTimeout> | undefined, levelSent = 0;
let settingsReadGeneration = -1;
const stepOf = (s: Settings = {}) => Number.isInteger(s.step) && s.step! >= 1 && s.step! <= 5 ? s.step! : 1;
const operations: Record<string, string> = {
  play_pause: '再生 / 一時停止', play: '再生', pause: '一時停止', next: '次の曲', previous: '前の曲',
  input: '入力切替', input_cycle: '入力を順送り', heos: 'HEOSキュー再開', mute: 'ミュート', volume_up: '音量＋', volume_down: '音量－',
  bass: 'Bass', treble: 'Treble', direct: 'Direct', bassBoost: 'Bass Boost', soundMode: 'サウンドモード', digitalFilter: 'デジタルフィルター', volumeLimit: '本体Volume Limit'
};
function logFailure(where: string, error: unknown, command?: string) {
  streamDeck.logger.warn(`HEOS ${where}`, { code: failureCode(error), command, message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
}
async function loadInputs() {
  if (!controller || controller.snapshot().connection !== 'ready' || controller.snapshot().stale || inputGeneration === controller.snapshot().generation) return;
  if (inputLoading) return inputLoading;
  const active = controller, generation = active.snapshot().generation;
  inputLoading = (async () => {
    try { const found = await active.inputs(); if (active === controller && generation === active.snapshot().generation) { inputs = found; inputGeneration = generation; } }
    catch (error) { logFailure('inputs', error, 'browse/browse'); }
    finally { inputLoading = undefined; }
  })();
  await inputLoading;
}
async function settingsClient() {
  if (!controller) throw new Error('M1未設定');
  const active = controller, device = active.device();
  if (!deviceClient || deviceGeneration !== device.generation) {
    const location = await descriptionLocation(device.host, device.addresses);
    const client = await new DeviceSettingsClient(new URL(location), device.serial).connect();
    if (controller !== active || active.device().generation !== device.generation) throw new Error('接続変更');
    deviceClient = client; deviceGeneration = device.generation;
  }
  return deviceClient;
}
async function refreshDeviceSettings() {
  const active = controller, client = await settingsClient(), generation = active!.device().generation;
  const observed = await client.read();
  if (active !== controller || generation !== active!.device().generation) throw new Error('接続変更');
  deviceSettings = observed;
  if (limitOn(observed.volumeLimit)) lastLimit = observed.volumeLimit;
  for (const message of observed.errors) logFailure('device_settings_read', new Error(message));
  return observed;
}
function configure(value: unknown) {
  spotify.update(readSpotify(value));
  const next = normalize(value), original = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const migrating = original.schemaVersion !== 2 || Object.hasOwn(original, 'maximumVolume');
  configuration = configuration.then(async () => {
    if (JSON.stringify(next) === JSON.stringify(config) && controller && !migrating) return;
    const previous = controller; controller = undefined; await previous?.stop();
    config = next; inputs = []; inputGeneration = -1; deviceClient = undefined; deviceSettings = undefined; deviceGeneration = -1; settingsReadGeneration = -1;
    if (migrating) await persist();
    if (config.serial) {
      const active = new M1Controller(config); controller = active;
      active.on('diagnostic', entry => { if (['connection', 'backoff'].includes(entry.event)) streamDeck.logger.info('HEOS', entry); else streamDeck.logger.warn('HEOS', entry); });
      active.on('state', () => {
        if (!shown()) levelTargets.clear();
        if (deviceGeneration >= 0 && deviceGeneration !== active.snapshot().generation) { deviceClient = undefined; deviceSettings = undefined; deviceGeneration = -1; }
        void renderAll(); void loadInputs(); maybeReadDeviceSettings();
      });
      void active.start().catch(error => { logFailure('observer_stopped', error); void active.stop(); });
    }
    await renderAll();
  }).catch(error => { logFailure('configuration', error); });
  return configuration;
}
function known() { const state = controller?.snapshot(); return state?.connection === 'ready' && !state.stale ? state : undefined; }
// Display only: while the session stays connected, a routine re-read (60 s poll, now-playing change) marks the state
// stale for a few ms. Keep showing the last confirmed snapshot meanwhile so keys and dials do not flash "unknown".
// Commands keep using known().
let lastShown: ReturnType<typeof known>;
function shown() {
  const state = controller?.snapshot();
  if (state?.connection === 'ready' && !state.stale) lastShown = state;
  else if (state?.connection !== 'ready' || state.generation !== lastShown?.generation) lastShown = undefined;
  return lastShown;
}
function sourceLabel() {
  const state = shown(); if (!state) return '--';
  const media = (state.amplifier.media || {}) as Record<string, unknown>, id = String(media.mid || '');
  const labels: Record<string, string> = { 'inputs/tv': 'HDMI', 'inputs/optical_in_1': '光デジタル', 'inputs/line_in_1': 'アナログ' };
  if (labels[id]) return labels[id];
  if (/bluetooth/i.test(id + ' ' + String(media.type))) return 'Bluetooth';
  if (id.startsWith('inputs/')) return inputs.find(item => item.id === id)?.name || id.slice(7);
  const sources = Array.isArray(state.amplifier.sources) ? state.amplifier.sources as Record<string, unknown>[] : [];
  if (sources.some(source => String(source.sid) === String(media.sid) && /bluetooth/i.test(String(source.name)))) return 'Bluetooth';
  return String(media.sid) === '1027' ? '入力不明' : Number(media.sid) > 0 ? 'HEOS' : '--';
}
async function changeSetting(operation: string, settings: Settings, direction?: number) {
  if (!controller || !config.writesEnabled || settingBusy) return false;
  settingBusy = true;
  try {
  const active = controller, generation = active.device().generation;
  const client = await settingsClient(), current = await refreshDeviceSettings();
  if (controller !== active || active.device().generation !== generation) return false;
  let next: number | string | boolean;
  if (operation === 'bass' || operation === 'treble') {
    const observed = current[operation]; if (observed === null) return false;
    next = direction ? Math.max(-5, Math.min(5, observed + Math.sign(direction) * stepOf(settings))) : settings.value ?? 0;
  } else if (operation === 'volumeLimit') {
    // Device Volume Limit (ON 20..95 / OFF 100); independent of the normal HEOS volume. Only an explicit target is written.
    if (current.volumeLimit === null || !(limitOn(settings.value) || settings.value === LIMIT_OFF)) return false;
    next = settings.value!;
    if (next === current.volumeLimit) return false;
  } else if (operation === 'direct' || operation === 'bassBoost') {
    if (current[operation] === null) return false; next = direction ? direction > 0 : !current[operation];
  } else if (operation === 'soundMode' || operation === 'digitalFilter') {
    const choices = operation === 'soundMode' ? current.soundModes : current.digitalFilters;
    if (!choices.length) return false;
    const index = choices.indexOf(current[operation]);
    // Rotation cycles through the enumerated choices with wrap-around (right: next, left: previous).
    next = direction || !settings.mode ? choices[(index + (direction && direction < 0 ? -1 : 1) + choices.length) % choices.length]! : settings.mode!;
    if (next === current[operation]) return false;
  } else return false;
  const ok = await active.deviceSetting(operation, verify => client.set(operation, next, () => {
    verify();
    if (controller !== active || active.device().host !== client.location.hostname) throw new Error('接続変更');
  }));
  if (ok) { await refreshDeviceSettings(); await renderAll(); }
  return ok;
  } finally { settingBusy = false; }
}
function setLevel(operation: 'bass' | 'treble' | 'volumeLimit', value: (current: number) => number) {
  const current = levelTargets.get(operation) ?? deviceSettings?.[operation];
  if (!controller || !config.writesEnabled || !known() || typeof current !== 'number') return false;
  if (operation === 'volumeLimit' && !limitOn(current)) return false; // OFF: turn it on with push first
  const [low, high] = levelRange(operation) as [number, number];
  levelTargets.set(operation, Math.max(low, Math.min(high, value(current))));
  void renderAll(); scheduleLevels(); return true;
}
// Same pacing as the Volume dial: send as soon as the minimum interval since the last send has passed (ticks aggregate meanwhile).
function scheduleLevels() {
  if (!levelTimer) levelTimer = setTimeout(() => { levelTimer = undefined; void flushLevels(); }, Math.max(0, (controller?.intervalMs ?? 15) - (Date.now() - levelSent)));
}
async function flushLevels() {
  if (settingBusy) return scheduleLevels();
  const entry = levelTargets.entries().next().value;
  if (!entry) return;
  const [operation, target] = entry;
  levelSent = Date.now();
  const ok = deviceSettings?.[operation] === target || await changeSetting(operation, { value: target });
  // On failure the provisional value is discarded and the device value is shown again.
  if (!ok || levelTargets.get(operation) === target) levelTargets.delete(operation);
  await renderAll();
  if (levelTargets.size) scheduleLevels();
}
async function execute(settings: Settings, direction?: number): Promise<boolean> {
  if (settings.operation === 'spotify') {
    // Same gate as M1 commands: this starts playback on the M1.
    if (!config.writesEnabled) return false;
    try { await spotify.transfer(); return true; } catch (error) { logFailure('spotify', error, 'PUT /me/player'); return false; }
  }
  if (!controller) return false;
  const active = controller;
  const operation = settings.operation || 'play_pause';
  try {
    if (operation === 'volumeLimit' && direction) return setLevel('volumeLimit', current => current + direction * stepOf(settings));
    if (operation === 'volumeLimit') { await refreshDeviceSettings(); await renderAll(); return true; }
    if (operation === 'volume_up' || operation === 'volume_down') return active.rotate(direction ?? (operation === 'volume_up' ? 1 : -1), stepOf(settings));
    if (operation === 'mute') return direction ? active.rotate(direction, stepOf(settings)) : active.toggleMute();
    if ((operation === 'bass' || operation === 'treble') && direction) return setLevel(operation, current => current + direction * stepOf(settings));
    if (operation === 'input_cycle' || (operation === 'input' && direction)) {
      await loadInputs(); if (!inputs.length) return false;
      const media = known()?.amplifier.media as Record<string, unknown> | undefined;
      const index = inputs.findIndex(input => input.id === media?.mid);
      return active.control('input', inputs[(index + (direction && direction < 0 ? -1 : 1) + inputs.length) % inputs.length]!.id);
    }
    if (operation === 'input') return active.control('input', settings.input);
    if (['play_pause', 'play', 'pause', 'next', 'previous', 'heos'].includes(operation)) return active.control(operation as 'play_pause');
    return await changeSetting(operation, settings, direction);
  } catch (error) { logFailure('action', error, operation); return false; }
}
const svg = (body: string, w: number, h: number, viewBox = `0 0 ${w} ${h}`) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox}">${body}</svg>`).toString('base64')}`;
const icon = (body: string, size = 144) => `data:image/svg+xml;base64,${Buffer.from(svgDocument(body, size)).toString('base64')}`;
// -5..+5 dB from a centre 0 dB mark.
// Same box as the $B1 indicator (108x20); bar thickness/rounding approximates the native bar.
function centreBar(value: number | null) {
  const w = 108, mid = w / 2, span = value === null ? 0 : (mid - 4) * value / 5;
  return svg(`<rect x="0" y="6" width="${w}" height="8" rx="4" fill="#4d4d4d"/>${span ? `<rect x="${Math.min(mid, mid + span)}" y="6" width="${Math.abs(span)}" height="8" rx="${Math.abs(span) >= 8 ? 4 : 0}" fill="#ffffff"/>` : ''}<rect x="${mid - 1}" y="2" width="2" height="16" rx="1" fill="${value === null ? '#6b6b6b' : '#ffffff'}"/>`, w, 20);
}
const xmlEscape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
// Legacy actions only; transparent background.
function keyImage(title: string, subtitle: string, _glyph: string) {
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><text x="72" y="66" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="20">${xmlEscape(title.slice(0, 12))}</text><text x="72" y="106" text-anchor="middle" fill="#9a9a9a" font-family="sans-serif" font-size="18">${xmlEscape(subtitle.slice(0, 14))}</text></svg>`).toString('base64')}`;
}
const artwork = new Map<string, Promise<string | undefined>>();
function cover(url: string, track: string) {
  if (!/^https?:\/\//i.test(url)) return Promise.resolve(undefined);
  const key = JSON.stringify([url, track]);
  if (!artwork.has(key)) {
    if (artwork.size >= 8) artwork.delete(artwork.keys().next().value!);
    artwork.set(key, (async () => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(3000) }), type = response.headers.get('content-type')?.split(';')[0] || '';
        if (!response.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) return undefined;
        const bytes = Buffer.from(await response.arrayBuffer()); if (bytes.length > 2 * 1024 * 1024) return undefined;
        return `data:${type};base64,${bytes.toString('base64')}`;
      } catch (error) { logFailure('artwork', error, 'GET artwork'); return undefined; }
    })());
  }
  return artwork.get(key)!;
}
class M1Action extends SingletonAction<Settings> {
  readonly family: string;
  constructor(readonly definition: Definition) { super(); this.family = definition.family || 'control'; }
  /** Bass / Treble dial: the tone each instance currently adjusts (push switches; in memory only). */
  private tones = new Map<string, 'bass' | 'treble'>();
  private effective(settings: Settings = {}, id?: string): Settings {
    const operation = this.definition.id === 'tone' ? this.tones.get(id || '') ?? 'bass' : this.definition.operation;
    return { ...settings, ...(operation ? { operation } : {}), ...(this.definition.input ? { input: this.definition.input } : {}) };
  }
  /** Show a live key icon and title, or hand the key back to its manifest/user-defined image and title. */
  private async key(instance: { setImage(image?: string): Promise<void>; setTitle(title?: string): Promise<void> }, settings: Settings, image: string | undefined, title?: string) {
    await instance.setImage(settings.customIcon ? undefined : image);
    await instance.setTitle(settings.customIcon ? undefined : title);
  }
  /** State-linked key icon (centred, no text) and its title; undefined for actions whose static manifest icon is enough. */
  private keyBody(state: ReturnType<typeof known>, media: Record<string, unknown>, value: unknown, display: string): { body: string; title?: string } | undefined {
    const id = this.definition.id, tone = (lit: boolean) => lit ? WHITE : GREY;
    switch (id) {
      case 'mute': return { body: speakerBody(state?.amplifier.mute === 'on', !!state) };
      case 'play-pause': return { body: glyph(state?.amplifier.playState === 'play' ? 'pause' : 'play', tone(!!state)) };
      case 'optical': case 'hdmi': case 'analog':
        return { body: glyph(id, tone(!!state && media.mid === this.definition.input)), title: { optical: 'OPTICAL', hdmi: 'HDMI', analog: 'ANALOG' }[id] };
      // Lit only for an actual HEOS queue item (qid present, not a physical input).
      case 'heos-queue': return { body: glyph('queue', tone(!!state && !['1027', SPOTIFY_SID].includes(String(media.sid)) && /^\d+$/.test(String(media.qid ?? '')))), title: 'HEOS' };
      case 'spotify-connect': return { body: spotifyBody(tone(!!state && String(media.sid) === SPOTIFY_SID)), title: 'SPOTIFY' };
      case 'current-input': return state ? { body: glyph(inputGlyph(String(media.mid || ''))), title: sourceLabel() } : { body: glyph('input', GREY), title: '--' };
      case 'volume-limit': { const ok = !!state && typeof deviceSettings?.volumeLimit === 'number'; return { body: glyph('gauge', tone(ok)), title: `LIMIT ${ok ? (deviceSettings!.volumeLimit === LIMIT_OFF ? 'OFF' : deviceSettings!.volumeLimit) : '--'}` }; }
      case 'bass': case 'treble': { const ok = !!state && typeof value === 'number'; return { body: waveBody(id, ok), title: ok ? display : '--' }; }
      case 'direct': return { body: glyph('direct', tone(!!state && value === true)), title: 'DIRECT' };
      case 'bass-boost': return { body: waveBody('bass', !!state && value === true), title: 'BOOST' };
      case 'sound-mode': case 'digital-filter': { const ok = !!state && !!value; return { body: glyph(id === 'sound-mode' ? 'sliders' : 'filter', tone(ok)), title: ok ? display : '--' }; }
      default: return undefined;
    }
  }
  /** Dedicated Bass/Treble actions use the centre-bar layout and push-to-reset. */
  private level() { return ['bass', 'treble', 'tone'].includes(this.definition.id); }
  private native(settings: Settings) { return !!this.definition.deviceSettings || (this.definition.legacy === true && ['bass', 'treble', 'direct', 'bassBoost', 'soundMode', 'digitalFilter', 'volumeLimit'].includes(settings.operation || '')); }
  needsDeviceSettings() { return [...this.actions].some(instance => this.native(this.effective(this.settings.get(instance.id)))); }
  private settings = new Map<string, Settings>();
  private rendered = new Map<string, string>();
  private rendering = Promise.resolve();
  private pending = false;
  render() {
    if (this.pending) return this.rendering;
    this.pending = true;
    this.rendering = this.rendering.then(async () => {
      this.pending = false;
      for (const instance of this.actions) {
        const settings = this.effective(this.settings.get(instance.id), instance.id), state = shown(), media = (state?.amplifier.media || {}) as Record<string, unknown>;
        const operation = settings.operation || 'play_pause', volume = feedback(state, config, controller?.provisionalVolume());
        const pc = this.family === 'nowplaying' ? pcMedia(state) : null;
        const play = pc ? ({ Playing: '再生中', Paused: '一時停止' } as Record<string, string>)[pc.status] ?? '停止' : state?.amplifier.playState === 'play' ? '再生中' : state?.amplifier.playState === 'pause' ? '一時停止' : state?.amplifier.playState === 'stop' ? '停止' : '--';
        const title = pc ? pc.title : String(media.song || media.station || sourceLabel()), artist = pc ? pc.artist : String(media.artist || ''), album = pc ? pc.album : String(media.album || '');
        const settingValue = levelTargets.get(operation as 'bass') ?? deviceSettings?.[operation as keyof DeviceSettings];
        const display = ['bass', 'treble'].includes(operation) ? (typeof settingValue === 'number' ? `${settingValue > 0 ? '+' : ''}${settingValue} dB` : '--')
          : operation === 'volumeLimit' ? (settingValue === LIMIT_OFF ? 'OFF' : typeof settingValue === 'number' ? String(settingValue) : '--')
          : ['direct', 'bassBoost'].includes(operation) ? (typeof settingValue === 'boolean' ? settingValue ? 'ON' : 'OFF' : '--')
          : ['soundMode', 'digitalFilter'].includes(operation) ? String(settingValue || '--')
          : operation === 'mute' ? (state?.amplifier.mute === 'on' ? 'ON' : state?.amplifier.mute === 'off' ? 'OFF' : '--')
          : ['volume_up', 'volume_down'].includes(operation) ? volume.value
          : operation.startsWith('input') || operation === 'heos' || operation === 'current_input' ? sourceLabel() : play;
        const actionTitle = this.definition.legacy ? operations[operation] || operation : this.definition.name;
        // Fixed-icon keys are handed to their manifest/user image once, not on every state change.
        const fixed = instance.isKey() && !this.definition.legacy && ['volume-up', 'volume-down', 'play', 'pause', 'previous-track', 'next-track'].includes(this.definition.id);
        const signature = JSON.stringify(fixed ? ['fixed', settings] : [this.family, settings, volume, title, artist, album, media.image_url, display, play, deviceSettings?.direct, pc?.image?.slice(-64)]);
        if (this.rendered.get(instance.id) === signature) continue;
        try {
          if (this.family === 'nowplaying') {
            const image = pc ? pc.image : state ? await cover(String(media.image_url || ''), JSON.stringify([title, artist, album, media.mid])) : undefined;
            if (state && (shown()?.generation !== state.generation || JSON.stringify(shown()?.amplifier.media) !== JSON.stringify(state.amplifier.media))) continue;
            if (instance.isDial()) await instance.setFeedback({ cover: image || `imgs/actions/${this.definition.id}.svg`, title, artist, album, status: state ? `${sourceLabel()} · ${play}` : '接続・状態確認中' });
            else if (instance.isKey()) await this.key(instance, settings, image || icon(glyph('note', state ? WHITE : GREY)), image ? '' : state ? title : '--');
          } else if (instance.isDial() && this.family === 'volume') {
            // Built-in $B1: title / icon / value / indicator, the same layout as the standard volume dial.
            await instance.setFeedback({ title: { value: volume.status ? `MODEL M1  ${volume.status}` : 'MODEL M1', color: volume.status ? '#ff5a5a' : '#ffffff' }, icon: icon(speakerBody(volume.mute, !!state), 48), value: volume.level === null ? '--' : `${volume.level}%`, indicator: { value: volume.level ?? 0 } });
            await instance.setImage(icon(speakerBody(volume.mute, !!state && config.writesEnabled)));
          } else if (instance.isDial() && this.definition.id === 'volume-limit') {
            // Built-in $B1, same look as the Volume dial: the device Volume Limit 0..100.
            const limit = state && typeof settingValue === 'number' ? settingValue : null;
            const attention = !state ? '未接続' : config.writesEnabled ? '' : '操作無効';
            await instance.setFeedback({ title: { value: attention ? `Volume Limit  ${attention}` : 'Volume Limit', color: attention ? '#ff5a5a' : '#ffffff' }, icon: icon(glyph('gauge', state ? WHITE : GREY), 48), value: limit === null ? '--' : limit === LIMIT_OFF ? 'OFF' : String(limit), indicator: { value: limit ?? 0 } });
            await instance.setImage(icon(glyph('gauge', !!state && config.writesEnabled ? WHITE : GREY)));
          } else if (instance.isDial() && this.level()) {
            const level = state && typeof settingValue === 'number' ? settingValue : null;
            // Bass / Treble dial: the heading follows the tone being adjusted.
            const attention = !state ? '未接続' : config.writesEnabled ? '' : '操作無効', kind = operation as 'bass';
            const name = this.definition.id === 'tone' ? operations[kind]! : this.definition.name;
            await instance.setFeedback({ title: { value: attention ? `${name}  ${attention}` : name, color: attention ? '#ff5a5a' : '#ffffff' }, icon: icon(this.definition.id === 'tone' ? toneBody(!!state) : waveBody(kind, !!state), 48), value: display, bar: centreBar(level) });
            const lit = !!state && config.writesEnabled;
            await instance.setImage(icon(this.definition.id === 'tone' ? toneBody(lit) : waveBody(kind, lit)));
          } else if (instance.isDial() && this.definition.id === 'digital-filter') {
            // Filter layout: name (attention in red) and the applied filter centred; no status line.
            const attention = !state ? '未接続' : config.writesEnabled ? '' : '操作無効';
            await instance.setFeedback({ title: { value: attention ? `Sound Filter  ${attention}` : 'Sound Filter', color: attention ? '#ff5a5a' : '#ffffff' }, value: state ? (deviceSettings?.direct === true ? 'DIRECT' : display) : '--' });
          } else if (instance.isDial()) await instance.setFeedback({ title: actionTitle, value: state ? display : '--', status: state ? (this.definition.readOnly ? '表示専用' : config.writesEnabled ? sourceLabel() : '操作無効') : '接続・状態確認中' });
          else if (instance.isKey() && !this.definition.legacy) {
            const body = this.keyBody(state, media, settingValue, display);
            await this.key(instance, settings, body && icon(body.body), body?.title);
          } else if (instance.isKey()) { await instance.setTitle(''); await instance.setImage(this.family === 'volume' ? keyImage(`VOL ${volume.value}`, volume.mute ? 'MUTE' : volume.status, this.definition.glyph) : keyImage(actionTitle, state ? display : '--', this.definition.glyph)); }
          this.rendered.set(instance.id, signature);
        } catch (error) { logFailure('display', error); }
      }
    }).catch(error => { this.pending = false; logFailure('render', error); });
    return this.rendering;
  }
  override async onWillAppear(ev: WillAppearEvent<Settings>) { this.settings.set(ev.action.id, ev.payload.settings || {}); this.rendered.delete(ev.action.id); await configuration; maybeReadDeviceSettings(); syncSystemMedia(); await this.render(); }
  override onWillDisappear(ev: WillDisappearEvent<Settings>) { this.settings.delete(ev.action.id); this.rendered.delete(ev.action.id); setTimeout(syncSystemMedia, 0); }
  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>) { this.settings.set(ev.action.id, ev.payload.settings || {}); this.rendered.delete(ev.action.id); await this.render(); }
  override async onDialRotate(ev: DialRotateEvent<Settings>) {
    if (this.definition.readOnly) return;
    if (!Number.isInteger(ev.payload.ticks) || ev.payload.ticks === 0) return;
    const settings = this.effective(ev.payload.settings || this.settings.get(ev.action.id), ev.action.id);
    const ok = this.family === 'volume' ? controller?.rotate(ev.payload.ticks, stepOf(settings))
      : this.definition.legacy && ['play_pause', 'play', 'pause', 'next', 'previous'].includes(settings.operation || 'play_pause') ? await controller?.control(ev.payload.ticks > 0 ? 'next' : 'previous')
      : await execute(settings, ev.payload.ticks);
    if (!ok) await ev.action.showAlert();
  }
  private async press(settings: Settings) { return this.family === 'volume' ? controller?.toggleMute() : execute(this.effective(settings)); }
  override async onDialUp(ev: DialUpEvent<Settings>) {
    // Bass / Treble dial push: switch the adjusted tone (display only, nothing is sent).
    if (this.definition.id === 'tone') { this.tones.set(ev.action.id, this.effective({}, ev.action.id).operation === 'bass' ? 'treble' : 'bass'); await this.render(); return; }
    if (this.level()) { if (!setLevel(this.definition.id as 'bass', () => 0)) await ev.action.showAlert(); return; }
    // Volume Limit dial push: OFF (100) <-> ON at the last observed ON value.
    if (this.definition.id === 'volume-limit') { const v = deviceSettings?.volumeLimit; levelTargets.delete('volumeLimit'); if (typeof v !== 'number' || !await changeSetting('volumeLimit', { value: v === LIMIT_OFF ? lastLimit : LIMIT_OFF })) await ev.action.showAlert(); return; }
    // Digital Filter dial push toggles Direct mode.
    if (this.definition.id === 'digital-filter') { if (!await changeSetting('direct', {})) await ev.action.showAlert(); return; }
    if (this.definition.readOnly || (!this.definition.legacy && this.family !== 'volume')) return; if (!await this.press(ev.payload.settings || this.settings.get(ev.action.id) || {})) await ev.action.showAlert(); }
  override async onKeyUp(ev: KeyUpEvent<Settings>) { if (this.definition.readOnly) return; if (!await this.press(ev.payload.settings || this.settings.get(ev.action.id) || {})) await ev.action.showAlert(); }
  override async onTouchTap(ev: TouchTapEvent<Settings>) { if (!this.definition.legacy) return; if (!await this.press(ev.payload.settings || this.settings.get(ev.action.id) || {})) await ev.action.showAlert(); }
  private async sendConfig(settings: Settings, saved = false, dial = false) { await streamDeck.ui.sendToPropertyInspector({ kind: 'config', config, family: this.family, definition: this.definition, controller: dial ? 'Encoder' : 'Keypad', actionSettings: this.effective(settings), inputs, deviceSettings: deviceSettings || null, connected: !!shown(), spotify: { clientId: spotify.state.clientId, loggedIn: !!spotify.state.refreshToken, device: spotify.state.device }, saved }); }
  override async onPropertyInspectorDidAppear(ev: PropertyInspectorDidAppearEvent) { await this.sendConfig(this.settings.get(ev.action.id) || {}, false, ev.action.isDial()); }
  override async onSendToPlugin(ev: SendToPluginEvent<import('@elgato/utils').JsonValue, Settings>) {
    const message = ev.payload as { kind?: string; config?: unknown; actionSettings?: Settings; localAddress?: string; clientId?: string; device?: string } | null;
    try {
      if (message?.kind === 'load') await this.sendConfig(this.settings.get(ev.action.id) || {}, false, ev.action.isDial());
      if (message?.kind === 'scan') { const players = await scan(typeof message.localAddress === 'string' ? message.localAddress : ''); await streamDeck.ui.sendToPropertyInspector({ kind: 'devices', players: players.map(p => ({ serial: p.serial, name: p.name || 'MODEL M1' })) }); }
      if (message?.kind === 'refresh') { await loadInputs(); if (this.native(this.effective(this.settings.get(ev.action.id)))) await refreshDeviceSettings(); await renderAll(); await this.sendConfig(this.settings.get(ev.action.id) || {}, false, ev.action.isDial()); }
      if (message?.kind === 'spotifyLogin') {
        await spotify.login(String(message.clientId || '').trim(), url => streamDeck.system.openUrl(url).then(() => undefined));
        await this.sendConfig(this.settings.get(ev.action.id) || {}, false, ev.action.isDial());
      }
      if (message?.kind === 'spotifyDevices') await streamDeck.ui.sendToPropertyInspector({ kind: 'spotifyDevices', devices: (await spotify.devices()).map(d => ({ name: d.name, type: d.type, active: d.is_active })) });
      if (message?.kind === 'spotifyDevice') { spotify.update({ ...spotify.state, device: String(message.device || '') }); await persist(); }
      // Action-only settings saved on change from the PI: no reconnect and no command to the amplifier.
      if (message?.kind === 'action') { const settings = message.actionSettings || {}; await ev.action.setSettings(settings); this.settings.set(ev.action.id, settings); await this.render(); }
      if (message?.kind === 'save') {
        await configure({ ...(message.config as object), spotify: spotify.state }); await persist();
        const settings = message.actionSettings || {}; await ev.action.setSettings(settings); this.settings.set(ev.action.id, settings);
        await this.sendConfig(settings, true, ev.action.isDial()); await this.render();
      }
    } catch (error) { logFailure('inspector', error, message?.kind); await streamDeck.ui.sendToPropertyInspector({ kind: 'error', message: error instanceof Error ? error.message : '操作に失敗しました' }); }
  }
}
function createAction(definition: Definition) {
  @action({ UUID: `com.frogmagical.heosm1.${definition.id}` })
  class FunctionAction extends M1Action { constructor() { super(definition); } }
  return new FunctionAction();
}
const actions = (catalogue as Definition[]).map(createAction);
function maybeReadDeviceSettings() {
  const state = known();
  if (!state || settingsReadGeneration === state.generation || !actions.some(instance => instance.needsDeviceSettings())) return;
  settingsReadGeneration = state.generation;
  void refreshDeviceSettings().then(renderAll).catch(error => logFailure('device_settings', error));
}
// Optical input carries no metadata in HEOS: Now Playing then shows this PC's media session (SMTC).
const systemMedia = new SystemMediaWatcher(() => void renderAll(), error => logFailure('system_media', error));
const optical = (state: ReturnType<typeof shown>) => !!state && String((state.amplifier.media as Record<string, unknown> | undefined)?.mid || '').startsWith('inputs/optical');
const pcMedia = (state: ReturnType<typeof shown>) => optical(state) ? systemMedia.current : null;
function syncSystemMedia() { systemMedia.watch(optical(shown()) && actions.some(instance => instance.family === 'nowplaying' && [...instance.actions].length > 0)); }
async function renderAll() { syncSystemMedia(); await Promise.all(actions.map(instance => instance.render())); }
function fatal(context: string, error: unknown) {
  try { streamDeck.logger.error(`HEOS ${context}`, error); } catch {}
  void (async () => { try { await controller?.stop(); } finally { process.exit(1); } })();
}
process.on('unhandledRejection', error => fatal('unhandled_rejection', error));
process.on('uncaughtException', error => fatal('uncaught_exception', error));
streamDeck.logger.info('HEOS M1 diagnostics active');
for (const instance of actions) streamDeck.actions.registerAction(instance);
streamDeck.settings.onDidReceiveGlobalSettings(ev => { void configure(ev.settings); });
await streamDeck.connect();
await configure(await streamDeck.settings.getGlobalSettings());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void (async () => { await controller?.stop(); process.exit(0); })(); });
