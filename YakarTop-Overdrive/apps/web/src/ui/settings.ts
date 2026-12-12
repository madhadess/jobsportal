import { DEFAULT_AUDIO, type AudioSettings } from '@yt/audio';
import type { QualityLevel } from '@yt/game-engine/render';
import { DEFAULT_BINDINGS, DEFAULT_INPUT_SETTINGS, type Bindings, type InputSettings } from '../game/input';

/** İstemci ayarları: yerelde saklanır, oturum açıksa sunucuyla (PUT /me/settings) eşitlenir. */
export interface ClientSettings {
  v: 1;
  graphics: {
    quality: QualityLevel;
    fov: number;              // derece
    shake: number;            // 0..1.5 kamera sarsıntısı
    showFps: boolean;
    showNet: boolean;
    reduceFlashes: boolean;   // erişilebilirlik: parlama/yanıp sönmeyi azalt
    colorblind: 'off' | 'deutan' | 'tritan';
  };
  audio: AudioSettings;
  input: InputSettings & { bindings: Bindings };
  gameplay: {
    damageNumbers: boolean;
    crosshair: 'dot' | 'cross' | 'circle';
    crosshairColor: string;
    chat: 'all' | 'team' | 'off';
    autoLockOnClick: boolean;
  };
  region: string | null;
  lastName: string;
}

export const DEFAULT_SETTINGS: ClientSettings = {
  v: 1,
  graphics: { quality: 'high', fov: 78, shake: 1, showFps: false, showNet: false, reduceFlashes: false, colorblind: 'off' },
  audio: { ...DEFAULT_AUDIO },
  input: { ...DEFAULT_INPUT_SETTINGS, bindings: structuredClone(DEFAULT_BINDINGS) },
  gameplay: { damageNumbers: true, crosshair: 'cross', crosshairColor: '#ffffff', chat: 'all', autoLockOnClick: true },
  region: null,
  lastName: '',
};

const KEY = 'yt.settings';

function merge<T>(base: T, over: unknown): T {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
  const out = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    if (!(k in out)) continue;
    const b = out[k];
    if (b && typeof b === 'object' && !Array.isArray(b)) out[k] = merge(b, v);
    else if (typeof v === typeof b || (b === null && (typeof v === 'string' || v === null))) out[k] = v;
  }
  return out as T;
}

export function loadSettings(): ClientSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const s = merge(structuredClone(DEFAULT_SETTINGS), JSON.parse(raw));
    // atama listeleri dizi olmalı
    for (const [a, list] of Object.entries(s.input.bindings.keys)) if (!Array.isArray(list)) (s.input.bindings.keys as Record<string, string[]>)[a] = DEFAULT_BINDINGS.keys[a as keyof Bindings['keys']];
    return s;
  } catch { return structuredClone(DEFAULT_SETTINGS); }
}

export function saveSettingsLocal(s: ClientSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* depolama kapalı */ }
}

export function mergeRemote(local: ClientSettings, remote: unknown): ClientSettings {
  return merge(local, remote);
}

/** Renk körlüğü modlarında takım renkleri (mavi/kırmızı yerine ayırt edilebilir çiftler). */
export function teamColors(mode: ClientSettings['graphics']['colorblind']): [string, string] {
  if (mode === 'deutan') return ['#3b9cff', '#ffb000'];
  if (mode === 'tritan') return ['#00c2a8', '#ff3d8a'];
  return ['#38b6ff', '#ff4d5e'];
}
