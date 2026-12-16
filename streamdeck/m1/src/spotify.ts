// Spotify Web API: move playback to a Spotify Connect device (the M1) by name.
// Authorization Code with PKCE (public client, no secret). The callback is received on loopback only.
import http from 'node:http';
import crypto from 'node:crypto';

export const SPOTIFY_REDIRECT = 'http://127.0.0.1:47863/callback';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
export type SpotifyStore = { clientId: string; refreshToken: string; device: string };
export type SpotifyDevice = { id: string; name: string; type: string; is_active: boolean };

export function readSpotify(value: unknown): SpotifyStore {
  const s = (value && typeof value === 'object' ? (value as Record<string, unknown>).spotify : undefined) as Record<string, unknown> | undefined;
  const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
  return { clientId: text(s?.clientId), refreshToken: text(s?.refreshToken), device: text(s?.device) };
}
const base64url = (bytes: Buffer) => bytes.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export class SpotifyClient {
  private access = '';
  private expires = 0;
  private pendingLogin: http.Server | undefined;
  constructor(private store: SpotifyStore, private save: (store: SpotifyStore) => Promise<void>) {}
  update(store: SpotifyStore) {
    if (store.clientId !== this.store.clientId || store.refreshToken !== this.store.refreshToken) { this.access = ''; this.expires = 0; }
    this.store = store;
  }
  get state() { return this.store; }

  /** Opens the Spotify consent page and waits (up to 3 min) for the loopback callback. */
  async login(clientId: string, open: (url: string) => Promise<void>): Promise<void> {
    if (!/^[0-9a-f]{32}$/i.test(clientId)) throw new Error('Client IDの形式が正しくありません');
    this.pendingLogin?.close();
    const verifier = base64url(crypto.randomBytes(64)), state = base64url(crypto.randomBytes(16));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const code = await new Promise<string>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', SPOTIFY_REDIRECT);
        if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
        const ok = url.searchParams.get('state') === state && url.searchParams.get('code');
        res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' })
          .end(`<!doctype html><meta charset="utf-8"><p>${ok ? 'Spotifyへのログインが完了しました。このタブを閉じてください。' : 'ログインできませんでした。'}</p>`);
        clearTimeout(timer); server.close(); this.pendingLogin = undefined;
        if (ok) resolve(url.searchParams.get('code')!); else reject(new Error(`Spotify認可失敗: ${url.searchParams.get('error') || 'state不一致'}`));
      });
      const timer = setTimeout(() => { server.close(); reject(new Error('Spotifyログインがタイムアウトしました')); }, 180_000);
      server.on('error', error => { clearTimeout(timer); reject(error); });
      server.listen(47863, '127.0.0.1', () => {
        this.pendingLogin = server;
        const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: SPOTIFY_REDIRECT, code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state });
        open(`https://accounts.spotify.com/authorize?${query}`).catch(reject);
      });
    });
    const token = await this.token({ grant_type: 'authorization_code', code, redirect_uri: SPOTIFY_REDIRECT, client_id: clientId, code_verifier: verifier });
    if (!token.refresh_token) throw new Error('Spotifyからリフレッシュトークンが返りませんでした');
    this.store = { ...this.store, clientId, refreshToken: token.refresh_token };
    await this.save(this.store);
  }

  private async token(form: Record<string, string>) {
    const response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(10_000) });
    const body = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    if (!response.ok || !body.access_token) throw new Error(`Spotifyトークン取得失敗 (${response.status} ${body.error || ''})`.trim());
    this.access = body.access_token; this.expires = Date.now() + ((body.expires_in || 3600) - 60) * 1000;
    return body;
  }
  private async bearer() {
    if (this.access && Date.now() < this.expires) return this.access;
    if (!this.store.clientId || !this.store.refreshToken) throw new Error('Spotify未ログイン');
    const body = await this.token({ grant_type: 'refresh_token', refresh_token: this.store.refreshToken, client_id: this.store.clientId });
    // Spotify may rotate the refresh token.
    if (body.refresh_token && body.refresh_token !== this.store.refreshToken) { this.store = { ...this.store, refreshToken: body.refresh_token }; await this.save(this.store); }
    return this.access;
  }
  private async api(method: string, path: string, body?: unknown, retry = true): Promise<Response> {
    const response = await fetch(`https://api.spotify.com/v1${path}`, { method, headers: { authorization: `Bearer ${await this.bearer()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
    if (response.status === 401 && retry) { this.access = ''; return this.api(method, path, body, false); }
    if (!response.ok) {
      const detail = await response.json().catch(() => ({})) as { error?: { message?: string; reason?: string } };
      throw new Error(`Spotify API ${method} ${path} 失敗 (${response.status} ${detail.error?.reason || detail.error?.message || ''})`.trim());
    }
    return response;
  }
  async devices(): Promise<SpotifyDevice[]> {
    const body = await (await this.api('GET', '/me/player/devices')).json() as { devices?: SpotifyDevice[] };
    return (body.devices || []).filter(d => d.id && d.name);
  }
  /** Transfers playback to the saved device and starts playing there. */
  async transfer(): Promise<void> {
    if (!this.store.device) throw new Error('Spotifyの再生先が未選択');
    const device = (await this.devices()).find(d => d.name === this.store.device);
    if (!device) throw new Error('Spotifyのデバイス一覧に再生先がありません');
    await this.api('PUT', '/me/player', { device_ids: [device.id], play: true });
  }
}
