import dgram from 'node:dgram';
import { SaxesParser } from 'saxes';

type Xml = { name: string; text: string; children: Xml[] };
export function parseXml(text: string): Xml {
  const root: Xml = { name: '#document', text: '', children: [] }, stack = [root];
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => { throw new Error('XML DTD is unsupported'); });
  parser.on('opentag', tag => { const node = { name: tag.local, text: '', children: [] }; stack.at(-1)!.children.push(node); stack.push(node); });
  parser.on('text', value => { stack.at(-1)!.text += value; });
  parser.on('cdata', value => { stack.at(-1)!.text += value; });
  parser.on('closetag', () => { stack.pop(); });
  parser.write(text).close();
  return root;
}
function nodes(node: Xml, name: string): Xml[] { return [...(node.name === name ? [node] : []), ...node.children.flatMap(child => nodes(child, name))]; }
function child(node: Xml, name: string) { return node.children.find(item => item.name === name)?.text.trim() || ''; }
function value(node: Xml, name: string) { return nodes(node, name)[0]?.text.trim() || ''; }
const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
function serialize(node: Xml): string { return `<${node.name}>${escape(node.text)}${node.children.map(serialize).join('')}</${node.name}>`; }

export async function descriptionLocation(host: string, addresses: string[]): Promise<string> {
  const found = await Promise.all(addresses.map(address => new Promise<string | undefined>(resolve => {
    const socket = dgram.createSocket('udp4');
    const finish = (location?: string) => { clearTimeout(timer); try { socket.close(); } catch {} resolve(location); };
    const timer = setTimeout(() => finish(), 2500);
    socket.on('error', () => finish());
    socket.on('message', (bytes, remote) => {
      if (remote.address !== host) return;
      const location = /^location:\s*(.+)$/im.exec(bytes.toString())?.[1]?.trim();
      if (location) { try { if (new URL(location).hostname === host) finish(location); } catch {} }
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
        socket.send(Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-denon-com:device:ACT-Denon:1\r\n\r\n'), 1900, '239.255.255.250');
      } catch { finish(); }
    });
  })));
  const result = found.find(Boolean);
  if (!result) throw new Error('UPnP description not found');
  return result;
}

type Service = { type: string; control: URL; actions: Set<string> };
export type DeviceSettings = { bass: number | null; treble: number | null; volumeLimit: number | null; soundMode: string; soundModes: string[]; direct: boolean | null; bassBoost: boolean | null; digitalFilter: string; digitalFilters: string[]; errors: string[] };
export class DeviceSettingsClient {
  private services = new Map<string, Service>();
  constructor(readonly location: URL, readonly serial: string) {}
  private url(path: string) {
    const url = new URL(path, this.location);
    if (url.protocol !== 'http:' || url.hostname !== this.location.hostname || url.username || url.password) throw new Error('Unexpected UPnP service URL');
    return url;
  }
  private async request(url: URL, init: RequestInit = {}) {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(4000) });
    const text = await response.text();
    if (text.length > 1024 * 1024) throw new Error('UPnP response too large');
    const xml = parseXml(text);
    if (!response.ok || nodes(xml, 'Fault').length) throw new Error(`UPnP ${response.status}: ${value(xml, 'errorCode')} ${value(xml, 'errorDescription')}`);
    return xml;
  }
  async connect() {
    this.url(this.location.href);
    const root = await this.request(this.location);
    if (value(root, 'serialNumber') !== this.serial || !['Marantz MODEL M1', 'MODEL M1'].includes(value(root, 'modelName'))) throw new Error('UPnP identity mismatch');
    const base = value(root, 'URLBase');
    if (base) { this.url(base); /* M1 service URLs are absolute paths. */ }
    for (const node of nodes(root, 'service')) {
      const type = child(node, 'serviceType');
      const name = /:service:(ACT|RenderingControl):\d+$/.exec(type)?.[1];
      if (!name) continue;
      const schema = await this.request(this.url(child(node, 'SCPDURL')));
      this.services.set(name, { type, control: this.url(child(node, 'controlURL')), actions: new Set(nodes(schema, 'action').map(action => child(action, 'name'))) });
    }
    return this;
  }
  private async call(serviceName: string, action: string, args: Record<string, string | number> = {}, verify?: () => void) {
    const service = this.services.get(serviceName);
    if (!service?.actions.has(action)) throw new Error(`Unsupported API: ${serviceName}/${action}`);
    verify?.();
    try { return await this.request(service.control, {
      method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${service.type}#${action}"` },
      body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action} xmlns:u="${service.type}">${Object.entries(args).map(([key, v]) => `<${key}>${escape(String(v))}</${key}>`).join('')}</u:${action}></s:Body></s:Envelope>`
    }); } catch (error) { throw new Error(`${serviceName}/${action}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
  }
  async read(): Promise<DeviceSettings> {
    const result: DeviceSettings = { bass: null, treble: null, volumeLimit: null, soundMode: '', soundModes: [], direct: null, bassBoost: null, digitalFilter: '', digitalFilters: [], errors: [] };
    for (const [field, service, action, tag] of [
      ['bass', 'RenderingControl', 'X_GetBass', 'CurrentBass'], ['treble', 'RenderingControl', 'X_GetTreble', 'CurrentTreble'], ['volumeLimit', 'ACT', 'GetVolumeLimit', 'VolumeLimit']
    ] as const) {
      try {
        const raw = value(await this.call(service, action, service === 'RenderingControl' ? { InstanceID: 0, Channel: 'Master' } : {}), tag);
        if (!/^\d+$/.test(raw)) throw new Error(`Missing ${action} value`);
        const number = Number(raw);
        if (field !== 'volumeLimit' && number > 10) throw new Error(`Unexpected ${action} range`);
        result[field] = field === 'volumeLimit' ? number : number - 5;
      } catch (error) { result.errors.push(`${action}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    try {
      const audio = parseXml(value(await this.call('ACT', 'GetAudioConfig'), 'AudioConfig'));
      result.soundMode = value(audio, 'soundMode');
      result.soundModes = value(audio, 'availableSoundModes').split(',').map(s => s.trim()).filter(Boolean);
      result.digitalFilter = value(audio, 'digitalFilter');
      result.digitalFilters = value(audio, 'availableDigitalFilter').split(',').map(s => s.trim()).filter(Boolean);
      for (const [field, tag] of [['direct', 'sourceDirect'], ['bassBoost', 'bassBoost']] as const) {
        const raw = value(audio, tag); result[field] = raw === '1' ? true : raw === '0' ? false : null;
      }
    } catch (error) { result.errors.push(`GetAudioConfig: ${error instanceof Error ? error.message : String(error)}`); }
    return result;
  }
  async set(name: string, next: string | number | boolean, verify: () => void) {
    if (name === 'bass' || name === 'treble') {
      if (!Number.isInteger(next) || Number(next) < -5 || Number(next) > 5) throw new Error('Bass/Treble must be -5..5 dB');
      const action = name === 'bass' ? 'X_SetBass' : 'X_SetTreble';
      await this.call('RenderingControl', action, { InstanceID: 0, Channel: 'Master', [name === 'bass' ? 'DesiredBass' : 'DesiredTreble']: Number(next) + 5 }, verify);
      return;
    }
    if (name === 'volumeLimit') {
      // HEOS app: ON = 20..95 %, OFF = 100.
      if (!Number.isInteger(next) || !((Number(next) >= 20 && Number(next) <= 95) || Number(next) === 100)) throw new Error('Volume Limit must be 20..95 or 100 (off)');
      await this.call('ACT', 'SetVolumeLimit', { VolumeLimit: Number(next) }, verify);
      return;
    }
    // Read-modify-write preserves unrelated settings in the device's AudioConfig.
    if (!['direct', 'bassBoost', 'soundMode', 'digitalFilter'].includes(name)) throw new Error('Unsupported device setting');
    const audio = parseXml(value(await this.call('ACT', 'GetAudioConfig'), 'AudioConfig')).children[0];
    if (!audio || audio.name !== 'AudioConfig') throw new Error('Invalid AudioConfig');
    const tag = name === 'direct' ? 'sourceDirect' : name;
    if (name === 'direct' || name === 'bassBoost') {
      if (typeof next !== 'boolean' || !['0', '1'].includes(value(audio, tag))) throw new Error('Unsupported audio flag');
    } else {
      const available = value(audio, name === 'soundMode' ? 'availableSoundModes' : 'availableDigitalFilter').split(',').map(s => s.trim());
      if (!available.includes(String(next))) throw new Error('Mode not advertised by device');
    }
    const field = audio.children.find(node => node.name === tag);
    if (!field) throw new Error('Audio setting is unavailable');
    field.text = typeof next === 'boolean' ? (next ? '1' : '0') : String(next);
    await this.call('ACT', 'SetAudioConfig', { AudioConfig: serialize(audio) }, verify);
  }
}
