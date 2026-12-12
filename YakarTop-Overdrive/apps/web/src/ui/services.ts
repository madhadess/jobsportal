import { ApiClient, HubClient, LocalStorageTokenStore, type PublicUserDto } from '@yt/network';
import { AudioEngine } from '@yt/audio';
import { loadSettings, saveSettingsLocal, mergeRemote, type ClientSettings } from './settings';

/** Masaüstü (Electron) önyükleme köprüsü — preload.ts tarafından sağlanır. */
export interface DesktopBridge {
  serverUrl?: string;
  version?: string;
  platform?: string;
  setFullscreen?(on: boolean): void;
  quit?(): void;
  openExternal?(url: string): void;
}
export const desktop: DesktopBridge | null = (globalThis as { ytDesktop?: DesktopBridge }).ytDesktop ?? null;
export const clientKind: 'web' | 'desktop' = desktop ? 'desktop' : 'web';

/**
 * Sunucu adresi:
 *  1) ?server=… (geliştirme/test), 2) masaüstü köprüsü, 3) VITE_SERVER_URL (derleme zamanı),
 *  4) Vite geliştirme/önizleme portlarında localhost:2567, 5) aynı köken (üretimde nginx /api ve WebSocket'i yönlendirir).
 */
function detectServer(): string {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q.replace(/\/$/, '');
  if (desktop?.serverUrl) return desktop.serverUrl.replace(/\/$/, '');
  const envUrl = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (envUrl) return envUrl.replace(/\/$/, '');
  if (['5173', '5174', '4173'].includes(location.port)) return `${location.protocol}//${location.hostname}:2567`;
  return location.origin;
}

export const SERVER_URL = detectServer();
export const ASSET_BASE = import.meta.env.BASE_URL ?? '/';
export const VERSION = (import.meta.env.VITE_VERSION as string | undefined) ?? '0.9.0';

export const api = new ApiClient(SERVER_URL, new LocalStorageTokenStore('yt.session'), clientKind);
export const hub = new HubClient(SERVER_URL, api);

export const settings: { current: ClientSettings } = { current: loadSettings() };
export const audio = new AudioEngine(ASSET_BASE, settings.current.audio);

let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** Ayarları kaydet: hemen yerel, 1.5 sn gecikmeyle sunucu (kayıtlı kullanıcıysa). */
export function persistSettings(s: ClientSettings, user: PublicUserDto | null): void {
  settings.current = s;
  saveSettingsLocal(s);
  audio.setSettings(s.audio);
  if (!user) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { void api.put('/me/settings', { settings: s }).catch(() => undefined); }, 1500);
}

export function adoptRemoteSettings(user: PublicUserDto): ClientSettings {
  const s = mergeRemote(settings.current, user.settings);
  settings.current = s;
  saveSettingsLocal(s);
  audio.setSettings(s.audio);
  return s;
}

/** İlk kullanıcı etkileşiminde ses bağlamını başlat (tarayıcı otomatik oynatma politikası). */
let audioStarted = false;
export function ensureAudio(): void {
  if (audioStarted) return;
  audioStarted = true;
  void audio.init().then(() => audio.preloadAll(['ui']));
}

export type UiSoundName = 'ui_click' | 'ui_hover' | 'ui_back' | 'ui_close' | 'ui_open' | 'ui_confirm' | 'ui_error' | 'ui_toggle' | 'ui_select_char' | 'ui_notify' | 'ui_purchase' | 'ui_queue_found' | 'ui_levelup' | 'ui_rankup' | 'ui_reward' | 'ui_type';
let lastHover = 0;
export function uiSound(name: UiSoundName): void {
  if (!audio.ctx) return;
  if (name === 'ui_hover') { const t = performance.now(); if (t - lastHover < 60) return; lastHover = t; }
  audio.play(name, { bus: 'ui' });
}

/** Yakalanmamış hataları sunucuya bildir (oran sınırlı). */
let reported = 0;
export function reportError(message: string, stack?: string): void {
  if (reported++ > 10) return;
  void fetch(`${SERVER_URL}/api/client-error`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client': clientKind }, body: JSON.stringify({ message: message.slice(0, 500), stack: stack?.slice(0, 4000), url: location.pathname, version: VERSION }) }).catch(() => undefined);
}
window.addEventListener('error', (e) => reportError(String(e.message), e.error?.stack));
window.addEventListener('unhandledrejection', (e) => reportError(String((e.reason as Error)?.message ?? e.reason), (e.reason as Error)?.stack));
