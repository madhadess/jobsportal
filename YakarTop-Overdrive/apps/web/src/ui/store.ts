import { useSyncExternalStore } from 'react';
import { ColyseusMatchTransport, ReplayTransport, type PublicUserDto, type LocalMatchOptions } from '@yt/network';
import type { ReplayData } from '@yt/game-engine/sim';
import type { InviteMsg, PartyMsg, QueueStatusMsg, MatchFoundMsg, QueueRequest } from '@yt/shared';
import { api, hub, settings as settingsRef, persistSettings, adoptRemoteSettings, uiSound, clientKind } from './services';
import type { ClientSettings } from './settings';

export type Screen =
  | { id: 'login' }
  | { id: 'home' }
  | { id: 'play' }
  | { id: 'local-select'; opts: Omit<LocalMatchOptions, 'players' | 'you'> & { bots: number; botLevel: 'easy' | 'normal' | 'hard' | 'pro' } }
  | { id: 'match' }
  | { id: 'collection'; char?: string }
  | { id: 'shop' }
  | { id: 'pass' }
  | { id: 'profile'; userId?: number }
  | { id: 'leaderboard' }
  | { id: 'settings' }
  | { id: 'tournaments' }
  | { id: 'replay'; matchId: string }
  | { id: 'social' };

type Room = ColyseusMatchTransport['room'];

export type MatchLaunch =
  | { type: 'local'; opts: LocalMatchOptions; again?: Screen }
  | { type: 'room'; room: Room; transport: ColyseusMatchTransport; spectate?: boolean }
  | { type: 'replay'; transport: ReplayTransport; nonce: number };

export interface ServerStatus {
  version: string; region: { id: string; name: string }; regions: { id: string; name: string; url: string }[];
  maintenance: { enabled: boolean; message: string }; motd: string; online: number; activeMatches: number; season: { id: number; name: string; endsAt: string };
}

export interface FriendEntry { userId: number; username: string; level: number; title: string | null; favoriteChar: string | null; status: string; direction: 'in' | 'out'; presence: { status: string; since: number } }
export interface FriendsDto { friends: FriendEntry[]; incoming: FriendEntry[]; outgoing: FriendEntry[]; blocked: FriendEntry[] }

export interface Toast { id: number; kind: 'info' | 'ok' | 'warn' | 'error'; text: string; at: number; action?: { label: string; run: () => void } }

export interface AppState {
  boot: 'loading' | 'ready';
  server: 'unknown' | 'online' | 'offline';
  status: ServerStatus | null;
  user: PublicUserDto | null;
  offline: boolean;
  screen: Screen;
  history: Screen[];
  hubConnected: boolean;
  online: number;
  motd: string;
  maintenance: { enabled: boolean; message: string } | null;
  party: PartyMsg | null;
  queue: QueueStatusMsg;
  friends: FriendsDto | null;
  invites: InviteMsg[];
  toasts: Toast[];
  settings: ClientSettings;
  match: MatchLaunch | null;
  matchFound: MatchFoundMsg | null;
}

let state: AppState = {
  boot: 'loading', server: 'unknown', status: null, user: null, offline: false,
  screen: { id: 'login' }, history: [],
  hubConnected: false, online: 0, motd: '', maintenance: null, party: null, queue: { state: 'idle' }, friends: null,
  invites: [], toasts: [], settings: settingsRef.current, match: null, matchFound: null,
};
const listeners = new Set<() => void>();

export function getState(): AppState { return state; }
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  for (const l of listeners) l();
}
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => sel(state), () => sel(state));
}

// ───────────────────────── gezinme ─────────────────────────
export function navigate(screen: Screen, replace = false): void {
  setState((s) => ({ screen, history: replace ? s.history : [...s.history.slice(-20), s.screen] }));
}
export function back(): void {
  setState((s) => {
    const h = [...s.history];
    let prev = h.pop();
    while (prev && (prev.id === 'match' || prev.id === 'login' || prev.id === 'local-select')) prev = h.pop();
    return { screen: prev ?? { id: 'home' }, history: h };
  });
  uiSound('ui_back');
}

// ───────────────────────── bildirimler ─────────────────────────
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ttl = 4500): void {
  const t: Toast = { id: ++toastId, kind, text, at: Date.now(), action };
  setState((s) => ({ toasts: [...s.toasts.slice(-4), t] }));
  if (kind === 'error') uiSound('ui_error'); else uiSound('ui_notify');
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })), ttl);
}
export function errText(e: unknown): string {
  if (e instanceof Error) return e.message === 'Failed to fetch' ? 'Sunucuya ulaşılamadı' : e.message;
  return String(e);
}

// ───────────────────────── ayarlar ─────────────────────────
export function updateSettings(fn: (s: ClientSettings) => ClientSettings): void {
  const next = fn(structuredClone(state.settings));
  persistSettings(next, state.user && !state.user.guest ? state.user : null);
  setState({ settings: next });
}

// ───────────────────────── oturum ─────────────────────────
async function fetchStatus(): Promise<ServerStatus | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4500);
  try {
    const r = await fetch(`${api.baseUrl}/api/status`, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) return null;
    return (await r.json()) as ServerStatus;
  } catch { return null; } finally { clearTimeout(timer); }
}

let hubWired = false;
function wireHub(): void {
  if (hubWired) return;
  hubWired = true;
  const ev = hub.events;
  ev.on('connected', () => setState({ hubConnected: true }));
  ev.on('disconnected', (code) => { setState({ hubConnected: false, queue: { state: 'idle' } }); if (code === 4001) toast('Hesabına başka bir yerden giriş yapıldı', 'warn'); });
  ev.on('state', (s) => setState({ online: s.online, motd: s.motd, maintenance: s.maintenance, party: s.party, queue: s.queue, friends: (s.friends as FriendsDto) ?? state.friends }));
  ev.on('queue', (q) => setState({ queue: q }));
  ev.on('party', (p) => setState({ party: p }));
  ev.on('friends', (f) => setState({ friends: f as FriendsDto }));
  ev.on('notify', (n) => toast(n.text, n.kind === 'error' ? 'error' : n.kind === 'warn' ? 'warn' : 'info'));
  ev.on('error', (e) => toast(e.text, 'error'));
  ev.on('invite', (i) => {
    setState((s) => ({ invites: [...s.invites.filter((x) => !(x.from.userId === i.from.userId && x.kind === i.kind)), i] }));
    uiSound('ui_notify');
    setTimeout(() => setState((s) => ({ invites: s.invites.filter((x) => x !== i) })), Math.max(1000, i.expiresAt - Date.now()));
  });
  ev.on('matchFound', (m) => void onMatchFound(m));
  ev.on('tournament', (t) => toast(`Turnuva maçın hazır: ${t.name} — rakip ${t.opponent}`, 'ok', { label: 'Katıl', run: () => void joinRoom(t.roomId) }, 30000));
}

async function onMatchFound(m: MatchFoundMsg): Promise<void> {
  uiSound('ui_queue_found');
  setState({ matchFound: m, queue: { state: 'found' } });
  try {
    const room = await hub.consume(m.reservation);
    await enterRoom(room);
  } catch (e) {
    toast(`Maça bağlanılamadı: ${errText(e)}`, 'error');
  } finally {
    setTimeout(() => setState({ matchFound: null }), 1500);
  }
}

export async function enterRoom(room: Room, spectate = false): Promise<void> {
  // Taşıyıcı hemen oluşturulur: odanın ilk lobi/hoş geldin mesajları kaçırılmasın
  const transport = new ColyseusMatchTransport(room);
  setState({ match: { type: 'room', room, transport, spectate } });
  navigate({ id: 'match' });
}

export async function joinRoom(roomId: string, spectate = false): Promise<void> {
  try {
    const room = await hub.joinMatch(roomId, { platform: clientKind, spectate });
    await enterRoom(room, spectate);
  } catch (e) { toast(`Odaya katılınamadı: ${errText(e)}`, 'error'); }
}

export function launchLocal(opts: LocalMatchOptions, again?: Screen): void {
  setState({ match: { type: 'local', opts, again } });
  navigate({ id: 'match' });
}

let replayNonce = 0;
/** Kaydedilmiş bir maçı (sunucu .ytr.gz veya yerel kayıt) izleyici olarak oynatır. */
export function launchReplay(data: ReplayData): void {
  let transport: ReplayTransport;
  try { transport = new ReplayTransport(data); } catch (e) { toast(`Replay açılamadı: ${errText(e)}`, 'error'); return; }
  setState({ match: { type: 'replay', transport, nonce: ++replayNonce } });
  navigate({ id: 'match' });
}

export function leaveMatch(): void {
  setState({ match: null });
  setState((s) => {
    const h = [...s.history];
    let prev = h.pop();
    while (prev && (prev.id === 'match' || prev.id === 'local-select')) prev = h.pop();
    return { screen: prev ?? { id: 'home' }, history: h };
  });
}

async function afterLogin(user: PublicUserDto): Promise<void> {
  const s = adoptRemoteSettings(user);
  setState({ user, settings: s, offline: false });
  wireHub();
  try { await hub.connect(); } catch (e) { toast(`Çevrimiçi servise bağlanılamadı: ${errText(e)}`, 'warn'); }
  void refreshFriends();
  navigate({ id: 'home' }, true);
}

export async function refreshFriends(): Promise<void> {
  if (!state.user || state.user.guest) return;
  try { setState({ friends: await api.get<FriendsDto>('/friends') }); } catch { /* */ }
}

export async function refreshUser(): Promise<void> {
  try { const u = await api.me(); setState({ user: u }); } catch { /* */ }
}

export async function boot(): Promise<void> {
  api.onSessionChange = (u) => { if (u) setState({ user: u }); else if (state.user) { setState({ user: null }); void hub.disconnect(); navigate({ id: 'login' }, true); } };
  const status = await fetchStatus();
  setState({ status, server: status ? 'online' : 'offline' });
  if (status && api.accessToken) {
    try {
      const u = await api.me();
      setState({ boot: 'ready' });
      await afterLogin(u);
      return;
    } catch { api.tokens.set(null); }
  }
  setState({ boot: 'ready', screen: { id: 'login' } });
}

export async function retryServer(): Promise<boolean> {
  const status = await fetchStatus();
  setState({ status, server: status ? 'online' : 'offline' });
  return !!status;
}

export async function login(name: string, password: string): Promise<void> { const s = await api.login(name, password); await afterLogin(s.user); }
export async function register(name: string, password: string, email?: string): Promise<void> { const s = await api.register(name, password, email || undefined); await afterLogin(s.user); }
export async function guest(): Promise<void> { const s = await api.guest(); await afterLogin(s.user); }
export async function upgrade(name: string, password: string, email?: string): Promise<void> { const s = await api.upgrade(name, password, email || undefined); setState({ user: s.user }); toast('Hesabın kalıcı hale getirildi', 'ok'); }
export function playOffline(): void {
  setState({ offline: true, user: null });
  navigate({ id: 'home' }, true);
}
export async function logout(): Promise<void> {
  await hub.disconnect();
  await api.logout();
  setState({ user: null, party: null, queue: { state: 'idle' }, friends: null, invites: [], hubConnected: false });
  navigate({ id: 'login' }, true);
}

// ───────────────────────── sıra ─────────────────────────
export function queueFor(req: QueueRequest): void {
  if (!state.hubConnected) { toast('Çevrimiçi servise bağlı değilsin', 'error'); return; }
  hub.queue({ ...req, region: state.settings.region ?? undefined });
}
export function cancelQueue(): void { hub.cancelQueue(); }
