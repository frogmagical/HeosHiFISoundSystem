import { EventEmitter } from 'node:events';
import { networkInterfaces } from 'node:os';
import { Observer, Session, discover, parameters, type State, type SessionOptions, type ObserverOptions, type Player } from '../../../src/heos-events.cjs';

export type Config = { schemaVersion: 2; serial: string; writesEnabled: boolean; localAddress: string };
export const defaults: Config = { schemaVersion: 2, serial: '', writesEnabled: false, localAddress: '' };
export function normalize(value: unknown): Config {
  const c = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    schemaVersion: 2,
    serial: typeof c.serial === 'string' ? c.serial.trim() : '',
    // A legacy cap must never silently become unrestricted enabled control.
    writesEnabled: c.schemaVersion === 2 && !Object.hasOwn(c, 'maximumVolume') && c.writesEnabled === true,
    localAddress: typeof c.localAddress === 'string' ? c.localAddress.trim() : ''
  };
}

// Log categories, never raw protocol messages, addresses, IDs or media metadata.
export function failureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/timeout|timed out/i.test(message)) return 'timeout';
  if (/ECONNREFUSED/i.test(message)) return 'connection_refused';
  if (/ENETUNREACH|EHOSTUNREACH|ENETDOWN/i.test(message)) return 'network_unreachable';
  if (/ECONNRESET|EPIPE|closed|ended|Not connected/i.test(message)) return 'connection_closed';
  if (/HEOS fail/i.test(message)) return 'heos_failure';
  if (/identity|Player ID|機器ID/i.test(message)) return 'identity_mismatch';
  if (/JSON|UTF-8|envelope|Frame size|Invalid .*observation|不正な状態応答/i.test(message)) return 'invalid_response';
  if (/競合/i.test(message)) return 'concurrent_update';
  if (/失効|接続変更/i.test(message)) return 'intent_expired';
  if (/未接続|状態確認中|状態不明|音量不明|期限切れ/i.test(message)) return 'state_unavailable';
  return 'unexpected';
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
      record: (type, data) => {
        options.record?.(type, data);
        const d = data as Record<string, unknown>;
        if (['session_error', 'discovery_error', 'unsubscribe_error'].includes(type)) this.diagnostic(type, d.message);
        else if (type === 'snapshot_unstable') this.diagnostic(type);
        else if (type === 'connection') this.diagnostic(type);
        else if (type === 'backoff') this.diagnostic(type, undefined, { retryMs: Number(d.milliseconds) });
      },
      resolve: options.resolve || (signal => discover(interfaces(this.config.localAddress), 3000, signal)),
      createSession: opts => {
        const session = new ControlSession(opts, (uri, active) => this.authorize(uri, active));
        session.on('lost', error => { if (!this.disposed) this.diagnostic('transport_lost', error); });
        return session;
      }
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
  private diagnostic(event: string, error?: unknown, details: Record<string, string | number> = {}) {
    try {
      this.emit('diagnostic', {
        event, ...details, code: error === undefined ? undefined : failureCode(error),
        connection: this.observer.state.connection, generation: this.observer.state.generation
      });
    } catch { /* A diagnostic sink failure must not change command handling. */ }
  }
  private ready(): State {
    const state = this.snapshot();
    if (this.disposed || state.connection !== 'ready' || state.stale || !this.observer.session || this.observer.session.closed) throw new Error('未接続または状態確認中');
    if (state.amplifier.identity?.serial !== this.config.serial || state.amplifier.playerInfo?.serial !== this.config.serial || state.amplifier.identity.model !== 'Marantz MODEL M1') throw new Error('機器ID不一致');
    return state;
  }
  private writable(): State {
    const state = this.ready();
    if (!this.config.writesEnabled) throw new Error('操作無効');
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
      if (ticket.kind !== 'volume' || !Number.isInteger(next) || next < 0 || next > 100 || next > Number(volume) + 1) throw new Error('音量制限');
    } else {
      this.fresh(state, 'mute');
      if (ticket.kind !== 'mute' || !['on', 'off'].includes(state.amplifier.mute || '')) throw new Error('ミュート状態不明');
    }
    ticket.consumed = true;
  }
  private async read(field: 'volume' | 'mute', ticket: Ticket, confirming = false) {
    if (ticket.epoch !== this.intentEpoch || this.observer.session !== ticket.session || this.observer.state.generation !== ticket.generation) throw new Error('操作要求の失効または接続変更');
    const revision = this.observer.eventRevision;
    const response = await ticket.session.command(`player/get_${field}?pid=${ticket.pid}`);
    this.ready();
    if (ticket.epoch !== this.intentEpoch || this.observer.state.generation !== ticket.generation || this.observer.session !== ticket.session) throw new Error('操作要求の失効または接続変更');
    // An external event crossing the read is retained; never overwrite it with a potentially older reply.
    if (this.observer.eventRevision !== revision) {
      // A notification can be the result of our acknowledged write. Keep the
      // device observation and discard the possibly older reply, without reconnecting.
      if (confirming) return;
      throw new Error('外部操作と競合、操作を破棄');
    }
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
    let phase = 'preflight';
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
        if (delta > 0 && current >= 100) return false;
        const next = Math.max(0, Math.min(100, current + delta));
        if (next === current) return false;
        uri = `player/set_volume?pid=${ticket.pid}&level=${next}`;
      } else uri = `player/set_mute?pid=${ticket.pid}&state=${state.amplifier.mute === 'on' ? 'off' : 'on'}`;
      ticket.uri = uri;
      this.ticket = ticket;
      this.lastSend = Date.now();
      phase = 'write';
      await session.command(uri);
      this.ticket = null;
      phase = 'confirmation';
      await this.read(kind, ticket, true);
      return true;
    } catch (error) {
      this.diagnostic('operation_failed', error, { operation: kind, phase });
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
    status: !known ? '接続・状態確認中' : state!.amplifier.mute === 'on' ? 'MUTE' : !config.writesEnabled ? '操作無効' : '操作有効'
  };
}
