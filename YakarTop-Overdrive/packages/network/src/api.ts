/** REST API istemcisi: belirteç saklama, 401'de otomatik yenileme, tek uçuşta yenileme. */
export interface TokenStore { get(): { accessToken: string; refreshToken: string } | null; set(t: { accessToken: string; refreshToken: string } | null): void }

export class MemoryTokenStore implements TokenStore {
  private t: { accessToken: string; refreshToken: string } | null = null;
  get() { return this.t; }
  set(t: { accessToken: string; refreshToken: string } | null) { this.t = t; }
}
export class LocalStorageTokenStore implements TokenStore {
  constructor(private key = 'yt.session') {}
  get() { try { const v = globalThis.localStorage?.getItem(this.key); return v ? JSON.parse(v) : null; } catch { return null; } }
  set(t: { accessToken: string; refreshToken: string } | null) { try { if (t) globalThis.localStorage?.setItem(this.key, JSON.stringify(t)); else globalThis.localStorage?.removeItem(this.key); } catch { /* */ } }
}

export class ApiError extends Error { constructor(msg: string, public status: number, public code?: string, public field?: string) { super(msg); } }

export interface SessionResponse { accessToken: string; refreshToken: string; expiresIn: number; user: PublicUserDto }
export interface PublicUserDto { id: number; username: string; guest: boolean; role: string; level: number; xp: number; xpToNext: number; coins: number; title: string | null; cardId: string | null; favoriteChar: string | null; createdAt: string; settings: Record<string, unknown> }

export class ApiClient {
  private refreshing: Promise<boolean> | null = null;
  onSessionChange?: (user: PublicUserDto | null) => void;
  constructor(public baseUrl: string, public tokens: TokenStore = new MemoryTokenStore(), private clientKind: 'web' | 'desktop' = 'web') {}

  get accessToken(): string | null { return this.tokens.get()?.accessToken ?? null; }

  async request<T>(method: string, path: string, body?: unknown, opts: { auth?: boolean; retry?: boolean } = {}): Promise<T> {
    const headers: Record<string, string> = { 'X-Client': this.clientKind };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const tok = this.tokens.get();
    if (tok && opts.auth !== false) headers.Authorization = `Bearer ${tok.accessToken}`;
    const res = await fetch(`${this.baseUrl}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 && tok && opts.retry !== false && !path.startsWith('/auth/')) {
      if (await this.refresh()) return this.request<T>(method, path, body, { ...opts, retry: false });
    }
    const ct = res.headers.get('content-type') ?? '';
    const data = ct.includes('application/json') ? await res.json() : res.status === 204 ? null : await res.text();
    if (!res.ok) {
      const d = data as { error?: string; code?: string; field?: string } | null;
      throw new ApiError(d?.error ?? `HTTP ${res.status}`, res.status, d?.code, d?.field);
    }
    return data as T;
  }

  async refresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    const tok = this.tokens.get();
    if (!tok) return false;
    this.refreshing = (async () => {
      try {
        const s = await this.request<SessionResponse>('POST', '/auth/refresh', { refreshToken: tok.refreshToken }, { auth: false, retry: false });
        this.tokens.set({ accessToken: s.accessToken, refreshToken: s.refreshToken });
        this.onSessionChange?.(s.user);
        return true;
      } catch {
        this.tokens.set(null);
        this.onSessionChange?.(null);
        return false;
      } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }

  private adopt(s: SessionResponse): SessionResponse { this.tokens.set({ accessToken: s.accessToken, refreshToken: s.refreshToken }); this.onSessionChange?.(s.user); return s; }
  async register(username: string, password: string, email?: string) { return this.adopt(await this.request<SessionResponse>('POST', '/auth/register', { username, password, email }, { auth: false })); }
  async login(login: string, password: string) { return this.adopt(await this.request<SessionResponse>('POST', '/auth/login', { login, password }, { auth: false })); }
  async guest() { return this.adopt(await this.request<SessionResponse>('POST', '/auth/guest', {}, { auth: false })); }
  async upgrade(username: string, password: string, email?: string) { return this.adopt(await this.request<SessionResponse>('POST', '/auth/upgrade', { username, password, email })); }
  async logout() { const t = this.tokens.get(); if (t) await this.request('POST', '/auth/logout', { refreshToken: t.refreshToken }, { auth: false }).catch(() => undefined); this.tokens.set(null); this.onSessionChange?.(null); }
  me() { return this.request<PublicUserDto>('GET', '/me'); }
  get<T>(path: string) { return this.request<T>('GET', path); }
  post<T>(path: string, body?: unknown) { return this.request<T>('POST', path, body ?? {}); }
  put<T>(path: string, body?: unknown) { return this.request<T>('PUT', path, body ?? {}); }
  del<T>(path: string) { return this.request<T>('DELETE', path); }

  /** Bölge gecikmesi ölçümü (HTTP RTT, 3 örneğin en iyisi). */
  async pingRegion(url: string): Promise<number> {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      try { await fetch(`${url}/api/ping`, { cache: 'no-store' }); best = Math.min(best, performance.now() - t0); } catch { /* */ }
    }
    return Math.round(best);
  }
}
