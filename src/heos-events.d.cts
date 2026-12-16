import { EventEmitter } from 'node:events';
export interface Player { pid: number | string; serial: string; model: string; name?: string; }
export interface State {
  connection: string; generation: number; stale: boolean;
  amplifier: { identity?: Player; playerInfo?: Player; volume?: number; mute?: string; [key: string]: unknown };
  observedAt: Record<string, { time: string; generation: number; source: string }>;
}
export interface Response { heos: { command: string; result: string; message?: string }; payload?: unknown; }
export interface SessionOptions { host: string; port?: number; timeoutMs?: number; record?: (type: string, data: unknown) => void; }
export class Session extends EventEmitter {
  constructor(options: SessionOptions);
  closed: boolean;
  host: string;
  connect(): Promise<void>;
  command(uri: string): Promise<Response>;
  permits(uri: string): boolean;
  beforeSend(uri: string): void;
  close(): void;
}
export interface ObserverOptions {
  serial: string; model?: string; port?: number; timeoutMs?: number;
  heartbeatMs?: number; pollMs?: number; backoffMs?: number; maxBackoffMs?: number; stableResetMs?: number;
  resolve: (signal: AbortSignal) => Promise<string[]>;
  createSession?: (options: SessionOptions) => Session;
  record?: (type: string, data: unknown) => void;
}
export class Observer extends EventEmitter {
  constructor(options: ObserverOptions);
  state: State; session: Session | null; pid: string | null; eventRevision: number;
  dirty: boolean;
  snapshot(): State;
  publish(): void;
  setField(field: string, value: unknown, source: string): void;
  run(signal: AbortSignal): Promise<void>;
  stop(controller: AbortController): Promise<void>;
}
export function parameters(message?: string): Record<string, string>;
export function discover(addresses: string[], timeoutMs?: number, signal?: AbortSignal): Promise<string[]>;
