import { exec, query, json, parseJson, type Row } from '../db/pool';
import { COMPETITIVE_ARENAS, applyBalanceOverrides, CHARACTERS, type AbilityDef, type ArenaId, type MatchRules, type MatchKind } from '@yt/shared';

/**
 * Sunucu tarafı yapılandırılabilir ayarlar (yönetim panelinden değiştirilir):
 *  - rules:<kind>    MatchRules kısmi geçersiz kılmaları (tur sayısı, süre, can, top sayısı...)
 *  - maintenance     { enabled, message }
 *  - motd            ana menü mesajı
 *  - matchmaking     { botFillSec, maxMmrWindow }
 */
interface SettingsState {
  rules: Partial<Record<MatchKind | 'all', Partial<MatchRules>>>;
  maintenance: { enabled: boolean; message: string };
  motd: string;
  matchmaking: { botFillSec: number; maxMmrWindow: number; baseWindow: number; widenPerSec: number };
  arenas: Record<string, { enabled: boolean; inRanked: boolean; weight: number }>;
}

const state: SettingsState = {
  rules: {},
  maintenance: { enabled: false, message: '' },
  motd: 'OVERDRIVE LİGİ Sezon 1 başladı! Dereceli maçlarda yerini al.',
  matchmaking: { botFillSec: 40, maxMmrWindow: 450, baseWindow: 60, widenPerSec: 12 },
  arenas: Object.fromEntries(COMPETITIVE_ARENAS.map((a) => [a, { enabled: true, inRanked: true, weight: 100 }])),
};
const baseAbilities = new Map<string, AbilityDef>(CHARACTERS.flatMap((c) => c.abilities.map((a) => [a.id, structuredClone(a)] as const)));

export async function loadSettings(): Promise<void> {
  const rows = await query<Row>('SELECT k, v FROM server_settings');
  for (const r of rows) {
    const v = parseJson<unknown>(r.v, null);
    if (r.k.startsWith('rules:')) state.rules[r.k.slice(6) as MatchKind] = v as Partial<MatchRules>;
    else if (r.k === 'maintenance') state.maintenance = v as SettingsState['maintenance'];
    else if (r.k === 'motd') state.motd = String(v ?? '');
    else if (r.k === 'matchmaking') state.matchmaking = { ...state.matchmaking, ...(v as object) };
  }
  for (const r of await query<Row>('SELECT arena_id, enabled, in_ranked, weight FROM arena_config')) {
    state.arenas[r.arena_id] = { enabled: !!r.enabled, inRanked: !!r.in_ranked, weight: r.weight };
  }
  await reloadBalance();
}

export async function reloadBalance(): Promise<number> {
  const rows = await query<Row>('SELECT target, data FROM balance_overrides WHERE active = 1');
  const ov: Record<string, Partial<AbilityDef>> = {};
  for (const r of rows) ov[r.target] = parseJson<Partial<AbilityDef>>(r.data, {});
  // Önce temel değerlere dön, sonra geçersiz kılmaları uygula
  for (const c of CHARACTERS) c.abilities.forEach((a, i) => { const b = baseAbilities.get(a.id); if (b) c.abilities[i] = structuredClone(b); });
  applyBalanceOverrides(ov);
  return rows.length;
}
export const baseAbility = (id: string): AbilityDef | undefined => baseAbilities.get(id);

export const settings = (): Readonly<SettingsState> => state;

export function rulesOverride(kind: MatchKind): Partial<MatchRules> {
  return { ...(state.rules.all ?? {}), ...(state.rules[kind] ?? {}) };
}

export function pickArena(ranked: boolean, rnd: () => number = Math.random): ArenaId {
  const pool = COMPETITIVE_ARENAS.filter((a) => state.arenas[a]?.enabled !== false && (!ranked || state.arenas[a]?.inRanked !== false));
  const list = pool.length ? pool : COMPETITIVE_ARENAS;
  const total = list.reduce((s, a) => s + (state.arenas[a]?.weight ?? 100), 0);
  let r = rnd() * total;
  for (const a of list) { r -= state.arenas[a]?.weight ?? 100; if (r <= 0) return a; }
  return list[0]!;
}

export async function putSetting(k: string, v: unknown, adminId: number | null): Promise<void> {
  await exec('INSERT INTO server_settings (k, v, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_by = VALUES(updated_by)', [k, json(v), adminId]);
  await loadSettings();
}
export async function putArena(id: string, c: { enabled: boolean; inRanked: boolean; weight: number }): Promise<void> {
  await exec('INSERT INTO arena_config (arena_id, enabled, in_ranked, weight) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), in_ranked = VALUES(in_ranked), weight = VALUES(weight)',
    [id, c.enabled ? 1 : 0, c.inRanked ? 1 : 0, c.weight]);
  await loadSettings();
}
