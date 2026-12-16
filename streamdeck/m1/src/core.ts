import { EventEmitter } from 'node:events';
import { networkInterfaces } from 'node:os';
import { Observer, Session, discover, parameters, type State, type SessionOptions, type ObserverOptions, type Player } from '../../../src/heos-events.cjs';

export type Config = { serial: string; maximumVolume: number | null; writesEnabled: boolean; localAddress: string };
export const defaults: Config = { serial: '', maximumVolume: null, writesEnabled: false, localAddress: '' };
export function normalize(value: unknown): Config {
  const c = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    serial: typeof c.serial === 'string' ? c.serial.trim() : '',
    maximumVolume: Number.isInteger(c.maximumVolume) && Number(c.maximumVolume) >= 0 && Number(c.maximumVolume) <= 100 ? Number(c.maximumVolume) : null,
    writesEnabled: c.writesEnabled === true,
    localAddress: typeof c.localAddress === 'string' ? c.localAddress.trim() : ''
  };
}
export function interfaces(explicit = ''): string[] {
  if (explicit) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(explicit) || explicit.split('.').some(x => Number(x) > 255)) throw new Error('LAN IPv4が不正です');
    return [explicit];
  }
  return Object.values(networkInterfaces()).flatMap(entries => (entries || []).filter(e => e.family === 'IPv4' && !e.internal && !e.address.startsWith('169.254.')).map(e => e.address));
}
export async function scan(localAddress = '', signal?: AbortSignal): Promise<Player[]> {
  const hosts = await discover(interfaces(localAddress), 3000, signal);
  const players = new Map<string, Player>();
  for (const host of hosts) {
    if (signal?.aborted) break;
    const session = new Session({ host });
    try {
      await session.connect();
      const response = await session.command('player/get_players');
      if (Array.isArray(response.payload)) for (const p of response.payload as Player[]) {
        if (p.model === 'Marantz MODEL M1' && typeof p.serial === 'string' && p.serial) players.set(p.serial, p);
      }
    } catch { /* A candidate that cannot answer is not selectable. */ }
    finally { session.close(); }
  }
  return [...players.values()];
}

const writePattern = /^player\/(set_volume\?pid=-?\d+&level=\d+|set_mute\?pid=-?\d+&state=(on|off))$/;
class ControlSession extends Session {
  guard: (uri: string, session: Session) => void;
  constructor(options: SessionOptions, guard: (uri: string, session: Session) => void) { super(options); this.guard = guard; }
  override permits(uri: string) { return super.permits(uri) || writePattern.test(uri); }
  override beforeSend(uri: string) { if (writePattern.test(uri)) this.guard(uri, this); }
}
type Ticket = { session: Session; generation: number; epoch: number; pid: string; kind: 'volume' | 'mute'; uri: string; consumed: boolean };
export class M1Controller extends EventEmitter {
  readonly observer: Observer;
  readonly config: Config;
  readonly abort = new AbortController();
  private ticket: Ticket | null = null;
  private intentEpoch = 0;
  private pending = 0;
  private busy = false;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private lastSend = 0;
  private runPromise?: Promise<void>;
  readonly intervalMs: number;
  constructor(config: Config, options: Partial<ObserverOptions> & { intervalMs?: number } = {}) {
    super();
    this.config = Object.freeze(normalize(config));
    // Production cannot lower this rate limit. Test code may use a longer interval.
    this.intervalMs = Math.max(200, options.intervalMs || 200);
    this.observer = new Observer({
      ...options, serial: this.config.serial, model: 'Marantz MODEL M1',
      resolve: options.resolve || (signal => discover(interfaces(this.config.localAddress), 3000, signal)),
      createSession: opts => new ControlSession(opts, (uri, session) => this.authorize(uri, session))
    });
    this.observer.on('state', (state: State) => {
      if (state.stale || state.connection !== 'ready') {
        this.intentEpoch++;
        this.pending = 0; clearTimeout(this.timer); this.timer = undefined;
      }
      this.emit('state', state);
    });
  }
  start() { this.runPromise ??= this.observer.run(this.abort.signal); return this.runPromise; }
  snapshot() { return this.observer.snapshot(); }
  private ready(): State {
    const state = this.snapshot();
    if (this.disposed || state.connection !== 'ready' || state.stale || !this.observer.session || this.observer.session.closed) throw new Error('未接続または状態確認中');
    if (state.amplifier.identity?.serial !== this.config.serial || state.amplifier.playerInfo?.serial !== this.config.serial || state.amplifier.identity.model !== 'Marantz MODEL M1') throw new Error('機器ID不一致');
    return state;
  }
  private writable(): State {
    const state = this.ready();
    if (!this.config.writesEnabled || this.config.maximumVolume === null) throw new Error('操作無効または最大音量未設定');
    return state;
  }
  private fresh(state: State, field: 'volume' | 'mute') {
    const observed = state.observedAt[field];
    const age = observed ? Date.now() - Date.parse(observed.time) : NaN;
    if (!observed || observed.generation !== state.generation || !Number.isFinite(age) || age < 0 || age > 5000) throw new Error('状態の有効期限切れ');
  }
  private authorize(uri: string, session: Session) {
    const state = this.writable(), ticket = this.ticket;
    const [command, query] = uri.split('?'), fields = parameters(query);
    if (!ticket || ticket.consumed || ticket.uri !== uri || ticket.epoch !== this.intentEpoch || ticket.session !== session || this.observer.session !== session || ticket.generation !== state.generation || ticket.pid !== this.observer.pid || fields.pid !== ticket.pid) throw new Error('失効した操作要求');
    this.fresh(state, 'volume');
    const volume = state.amplifier.volume;
    if (!Number.isInteger(volume) || Number(volume) < 0 || Number(volume) > 100) throw new Error('音量不明');
    if (command === 'player/set_volume') {
      const next = Number(fields.level);
      if (ticket.kind !== 'volume' || !Number.isInteger(next) || next < 0 || next > this.config.maximumVolume! || next > Number(volume) + 1) throw new Error('音量制限');
    } else {
      this.fresh(state, 'mute');
      if (ticket.kind !== 'mute' || !['on', 'off'].includes(state.amplifier.mute || '')) throw new Error('ミュート状態不明');
      if (fields.state === 'off' && Number(volume) > this.config.maximumVolume!) throw new Error('上限超過時の解除禁止');
    }
    ticket.consumed = true;
  }
  private async read(field: 'volume' | 'mute', ticket: Ticket) {
    if (ticket.epoch !== this.intentEpoch || this.observer.session !== ticket.session || this.observer.state.generation !== ticket.generation) throw new Error('操作要求の失効または接続変更');
    const revision = this.observer.eventRevision;
    const response = await ticket.session.command(`player/get_${field}?pid=${ticket.pid}`);
    this.ready();
    if (ticket.epoch !== this.intentEpoch || this.observer.state.generation !== ticket.generation || this.observer.session !== ticket.session) throw new Error('操作要求の失効または接続変更');
    // An external event crossing the read is retained; never overwrite it with a potentially older reply.
    if (this.observer.eventRevision !== revision) throw new Error('外部操作と競合、操作を破棄');
    const p = parameters(response.heos.message);
    const value = field === 'volume' ? Number(p.level) : p.state;
    if (field === 'volume' ? !/^\d+$/.test(p.level || '') || Number(value) > 100 : !['on', 'off'].includes(String(value))) throw new Error('不正な状態応答');
    this.observer.setField(field, value, `player/get_${field}`);
    this.observer.publish();
  }
  rotate(ticks: number): boolean {
    try { this.writable(); } catch { return false; }
    if (!Number.isInteger(ticks) || ticks === 0) return false;
    // No unbounded backlog. A burst and its trailing request are capped to one step.
    this.pending = Math.max(-1, Math.min(1, this.pending + Math.sign(ticks)));
    this.schedule();
    return true;
  }
  private schedule() {
    if (this.busy || this.timer || !this.pending || this.disposed) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.perform('volume'); }, Math.max(50, this.intervalMs - (Date.now() - this.lastSend)));
  }
  async toggleMute(): Promise<boolean> {
    if (this.busy || this.disposed) return false;
    try { this.writable(); } catch { return false; }
    this.pending = 0; clearTimeout(this.timer); this.timer = undefined;
    return this.perform('mute');
  }
  private async perform(kind: 'volume' | 'mute'): Promise<boolean> {
    if (this.busy || this.disposed) return false;
    this.busy = true;
    const delta = this.pending; this.pending = 0;
    const session = this.observer.session;
    const generation = this.observer.state.generation;
    let ticket: Ticket | null = null;
    try {
      this.writable();
      if (!session || !this.observer.pid) throw new Error('未接続');
      ticket = { session, generation, epoch: this.intentEpoch, pid: this.observer.pid, kind, uri: '', consumed: false };
      await this.read('volume', ticket);
      if (kind === 'mute') await this.read('mute', ticket);
      const state = this.writable();
      let uri: string;
      if (kind === 'volume') {
        if (!delta) return false;
        const current = state.amplifier.volume!;
        if (delta > 0 && current >= this.config.maximumVolume!) return false;
        const next = Math.max(0, Math.min(this.config.maximumVolume!, current + delta));
        if (next === current) return false;
        uri = `player/set_volume?pid=${ticket.pid}&level=${next}`;
      } else uri = `player/set_mute?pid=${ticket.pid}&state=${state.amplifier.mute === 'on' ? 'off' : 'on'}`;
      ticket.uri = uri;
      this.ticket = ticket;
      this.lastSend = Date.now();
      await session.command(uri);
      this.ticket = null;
      await this.read(kind, ticket);
      return true;
    } catch {
      this.pending = 0;
      // Never retry a write. If its outcome is uncertain, reconnect and observe from scratch.
      if (ticket?.consumed && this.observer.session === session) session?.close();
      return false;
    } finally {
      this.ticket = null; this.busy = false;
      this.schedule();
    }
  }
  async stop() {
    this.disposed = true; this.pending = 0; this.ticket = null;
    clearTimeout(this.timer); this.timer = undefined;
    this.abort.abort();
    await this.runPromise;
    this.removeAllListeners();
  }
}

export function feedback(state: State | undefined, config: Config) {
  const known = !!state && state.connection === 'ready' && !state.stale && Number.isInteger(state.amplifier.volume) && ['on', 'off'].includes(state.amplifier.mute || '');
  return {
    title: 'MODEL M1', value: known ? String(state!.amplifier.volume) : '--',
    status: !known ? '接続・状態確認中' : state!.amplifier.mute === 'on' ? 'MUTE' : !config.writesEnabled || config.maximumVolume === null ? '操作無効' : `上限 ${config.maximumVolume}`
  };
}
