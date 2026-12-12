import { exec, one, query, tx, json, parseJson, type Row } from '../db/pool';
import { COSMETICS, COSMETIC_MAP, CHARACTERS, BATTLEPASS_XP_PER_TIER, battlePassTiers, type CosmeticDef, type LoadoutCosmetics } from '@yt/shared';
import { currentSeason } from './progression';

export class ShopError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export const BATTLEPASS_PREMIUM_COST = 950;

let cfgCache: { at: number; map: Map<string, { price: number | null; enabled: boolean; featured: boolean }> } | null = null;
async function cosmeticConfig() {
  if (cfgCache && Date.now() - cfgCache.at < 30_000) return cfgCache.map;
  const rows = await query<Row>('SELECT cosmetic_id, price, enabled, featured FROM cosmetic_config');
  const map = new Map(rows.map((r) => [r.cosmetic_id as string, { price: r.price as number | null, enabled: !!r.enabled, featured: !!r.featured }]));
  cfgCache = { at: Date.now(), map };
  return map;
}
export const invalidateShopCache = (): void => { cfgCache = null; };

export interface ShopItem extends CosmeticDef { owned: boolean; featured: boolean; effectivePrice: number }

/** Mağaza: yalnızca kozmetik ürünler. Hiçbir ürün oyun içi güç sağlamaz (pay-to-win yok). */
export async function catalog(userId: number | null): Promise<ShopItem[]> {
  const cfg = await cosmeticConfig();
  const owned = new Set(userId ? (await query<Row>('SELECT cosmetic_id FROM inventory WHERE user_id = ?', [userId])).map((r) => r.cosmetic_id as string) : []);
  return COSMETICS.filter((c) => c.source === 'shop' && (cfg.get(c.id)?.enabled ?? true)).map((c) => ({
    ...c, owned: owned.has(c.id), featured: cfg.get(c.id)?.featured ?? false, effectivePrice: cfg.get(c.id)?.price ?? c.price,
  }));
}

export async function inventory(userId: number) {
  const rows = await query<Row>('SELECT cosmetic_id, source, acquired_at FROM inventory WHERE user_id = ? ORDER BY acquired_at DESC', [userId]);
  const loadouts = await query<Row>('SELECT character_id, data FROM loadouts WHERE user_id = ?', [userId]);
  return {
    items: rows.filter((r) => COSMETIC_MAP[r.cosmetic_id]).map((r) => ({ ...COSMETIC_MAP[r.cosmetic_id]!, source: r.source, acquiredAt: r.acquired_at })),
    loadouts: Object.fromEntries(loadouts.map((l) => [l.character_id, parseJson<LoadoutCosmetics>(l.data, {})])),
  };
}

export async function buy(userId: number, cosmeticId: string): Promise<{ coins: number }> {
  const c = COSMETIC_MAP[cosmeticId];
  if (!c || c.source !== 'shop') throw new ShopError('Ürün bulunamadı', 404);
  const cfg = (await cosmeticConfig()).get(c.id);
  if (cfg && !cfg.enabled) throw new ShopError('Ürün şu an satışta değil');
  const price = cfg?.price ?? c.price;
  return tx(async (conn) => {
    const u = await one<Row>('SELECT coins FROM users WHERE id = ? FOR UPDATE', [userId], conn);
    if (!u) throw new ShopError('Kullanıcı yok', 404);
    if (await one('SELECT 1 FROM inventory WHERE user_id = ? AND cosmetic_id = ?', [userId, c.id], conn)) throw new ShopError('Bu ürün zaten sende');
    if (u.coins < price) throw new ShopError('Yetersiz coin');
    const bal = u.coins - price;
    await exec('UPDATE users SET coins = ? WHERE id = ?', [bal, userId], conn);
    await exec('INSERT INTO inventory (user_id, cosmetic_id, source) VALUES (?, ?, ?)', [userId, c.id, 'shop'], conn);
    await exec('INSERT INTO economy_tx (user_id, delta, balance, reason, ref) VALUES (?, ?, ?, ?, ?)', [userId, -price, bal, 'purchase', c.id], conn);
    return { coins: bal };
  });
}

const LOADOUT_FIELDS: Record<keyof LoadoutCosmetics, CosmeticDef['type']> = {
  costume: 'costume', hair: 'hair', ballSkin: 'ball', trail: 'trail', throwFx: 'throw_fx', victory: 'victory', card: 'card', emote: 'emote', intro: 'intro',
};

/** Karakter başına donanım. Sahip olunmayan veya başka karaktere ait kozmetik reddedilir. */
export async function equip(userId: number, characterId: string, loadout: Partial<LoadoutCosmetics>): Promise<LoadoutCosmetics> {
  if (!CHARACTERS.some((c) => c.id === characterId)) throw new ShopError('Geçersiz karakter');
  const owned = new Set((await query<Row>('SELECT cosmetic_id FROM inventory WHERE user_id = ?', [userId])).map((r) => r.cosmetic_id as string));
  const cur = parseJson<LoadoutCosmetics>((await one<Row>('SELECT data FROM loadouts WHERE user_id = ? AND character_id = ?', [userId, characterId]))?.data, {});
  const next: LoadoutCosmetics = { ...cur };
  for (const [k, v] of Object.entries(loadout) as [keyof LoadoutCosmetics, string | undefined | null][]) {
    if (!(k in LOADOUT_FIELDS)) continue;
    if (v === null || v === '' || v === undefined) { delete next[k]; continue; }
    const c = COSMETIC_MAP[v];
    if (!c || c.type !== LOADOUT_FIELDS[k]) throw new ShopError(`Geçersiz kozmetik: ${v}`);
    if (c.character && c.character !== characterId) throw new ShopError('Bu kostüm başka bir karaktere ait');
    if (!owned.has(v)) throw new ShopError('Bu kozmetik sende yok');
    next[k] = v;
  }
  await exec('INSERT INTO loadouts (user_id, character_id, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)', [userId, characterId, json(next)]);
  return next;
}

export async function loadoutFor(userId: number, characterId: string): Promise<LoadoutCosmetics> {
  return parseJson<LoadoutCosmetics>((await one<Row>('SELECT data FROM loadouts WHERE user_id = ? AND character_id = ?', [userId, characterId]))?.data, {});
}

export async function unlockPremiumPass(userId: number): Promise<{ coins: number }> {
  const season = await currentSeason();
  return tx(async (conn) => {
    const u = await one<Row>('SELECT coins FROM users WHERE id = ? FOR UPDATE', [userId], conn);
    if (!u) throw new ShopError('Kullanıcı yok', 404);
    const bp = await one<Row>('SELECT premium FROM battle_pass WHERE user_id = ? AND season_id = ?', [userId, season.id], conn);
    if (bp?.premium) throw new ShopError('Premium bilet zaten açık');
    if (u.coins < BATTLEPASS_PREMIUM_COST) throw new ShopError('Yetersiz coin');
    const bal = u.coins - BATTLEPASS_PREMIUM_COST;
    await exec('UPDATE users SET coins = ? WHERE id = ?', [bal, userId], conn);
    await exec(`INSERT INTO battle_pass (user_id, season_id, xp, premium, claimed) VALUES (?, ?, 0, 1, '[]') ON DUPLICATE KEY UPDATE premium = 1`, [userId, season.id], conn);
    await exec('INSERT INTO economy_tx (user_id, delta, balance, reason, ref) VALUES (?, ?, ?, ?, ?)', [userId, -BATTLEPASS_PREMIUM_COST, bal, 'battlepass', `season:${season.id}`], conn);
    return { coins: bal };
  });
}

export async function claimTier(userId: number, tier: number, track: 'free' | 'premium'): Promise<{ reward: unknown }> {
  const season = await currentSeason();
  const def = battlePassTiers().find((t) => t.tier === tier);
  const reward = def?.[track];
  if (!def || !reward) throw new ShopError('Bu kademede ödül yok');
  return tx(async (conn) => {
    const bp = await one<Row>('SELECT xp, premium, claimed FROM battle_pass WHERE user_id = ? AND season_id = ? FOR UPDATE', [userId, season.id], conn);
    if (!bp || Math.floor(bp.xp / BATTLEPASS_XP_PER_TIER) < tier) throw new ShopError('Bu kademeye henüz ulaşmadın');
    if (track === 'premium' && !bp.premium) throw new ShopError('Premium bilet gerekli');
    const claimed = parseJson<string[]>(bp.claimed, []);
    const key = `${tier}:${track}`;
    if (claimed.includes(key)) throw new ShopError('Zaten alındı');
    claimed.push(key);
    await exec('UPDATE battle_pass SET claimed = ? WHERE user_id = ? AND season_id = ?', [json(claimed), userId, season.id], conn);
    if (reward.kind === 'coins') {
      const u = await one<Row>('SELECT coins FROM users WHERE id = ? FOR UPDATE', [userId], conn);
      const bal = (u?.coins ?? 0) + Number(reward.value);
      await exec('UPDATE users SET coins = ? WHERE id = ?', [bal, userId], conn);
      await exec('INSERT INTO economy_tx (user_id, delta, balance, reason, ref) VALUES (?, ?, ?, ?, ?)', [userId, Number(reward.value), bal, 'battlepass_reward', key], conn);
    } else {
      await exec('INSERT IGNORE INTO inventory (user_id, cosmetic_id, source) VALUES (?, ?, ?)', [userId, String(reward.value), 'battlepass'], conn);
    }
    return { reward };
  });
}
