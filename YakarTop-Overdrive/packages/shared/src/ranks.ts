export const RANK_TIERS = [
  { id: 'bronze', name: 'Bronze', min: 0, color: '#c07a46' },
  { id: 'silver', name: 'Silver', min: 1000, color: '#c9d2dc' },
  { id: 'gold', name: 'Gold', min: 1200, color: '#ffcf4a' },
  { id: 'platinum', name: 'Platinum', min: 1400, color: '#5ee8d6' },
  { id: 'diamond', name: 'Diamond', min: 1600, color: '#7fb6ff' },
  { id: 'master', name: 'Master', min: 1800, color: '#c27bff' },
  { id: 'grandmaster', name: 'Grandmaster', min: 2000, color: '#ff4d6d' },
  { id: 'legend', name: 'OVERDRIVE LEGEND', min: 2200, color: '#ffe66b' },
] as const;
export type RankId = (typeof RANK_TIERS)[number]['id'];

export const START_MMR = 1100;
export const PLACEMENT_MATCHES = 10;

export function rankFromMmr(mmr: number): { id: RankId; name: string; division: number; label: string; color: string; progress: number } {
  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) if (mmr >= RANK_TIERS[i]!.min) idx = i;
  const t = RANK_TIERS[idx]!;
  const next = RANK_TIERS[idx + 1];
  const span = next ? next.min - t.min : 400;
  const within = Math.max(0, mmr - t.min);
  const hasDiv = idx <= 4; // Diamond'a kadar I-III bölümleri
  const division = hasDiv ? 3 - Math.min(2, Math.floor((within / span) * 3)) : 0;
  const label = hasDiv ? `${t.name} ${['', 'I', 'II', 'III'][division]}` : t.name;
  return { id: t.id, name: t.name, division, label, color: t.color, progress: Math.min(1, within / span) };
}

/**
 * Takım tabanlı Elo: takım ortalama MMR'larına göre beklenen skor, yerleştirme maçlarında yüksek K.
 * Bireysel performans en fazla ±%15 etki eder (istatistik şişirmeyi caydırmak için sınırlı).
 */
export function computeMmrDelta(opts: { playerMmr: number; teamAvg: number; enemyAvg: number; won: boolean; gamesPlayed: number; perfRank01: number; roundDiff: number }): number {
  const expected = 1 / (1 + Math.pow(10, (opts.enemyAvg - opts.teamAvg) / 400));
  const k = opts.gamesPlayed < PLACEMENT_MATCHES ? 64 : opts.gamesPlayed < 40 ? 36 : 28;
  const score = opts.won ? 1 : 0;
  let delta = k * (score - expected);
  const margin = 1 + Math.min(0.2, Math.max(0, (opts.roundDiff - 1) * 0.08));
  delta *= margin;
  const perf = 1 + (opts.perfRank01 - 0.5) * 0.3; // 0.85..1.15
  delta = opts.won ? delta * perf : delta * (2 - perf);
  // Bireysel MMR takım ortalamasından çok uzaksa yakınsamayı hızlandır
  const drift = (opts.teamAvg - opts.playerMmr) * 0.02;
  return Math.round(delta + drift);
}

export function seasonSoftReset(mmr: number): number {
  return Math.round(1200 + (mmr - 1200) * 0.6);
}

export function rewardsFor(opts: { won: boolean; elims: number; catches: number; perfect: number; assists: number; mvp: boolean; ranked: boolean; durationMin: number }): { xp: number; coins: number } {
  const base = 80 + Math.min(20, opts.durationMin) * 6;
  const xp = Math.round(base + opts.elims * 18 + opts.catches * 8 + opts.perfect * 12 + opts.assists * 8 + (opts.won ? 70 : 0) + (opts.mvp ? 50 : 0) + (opts.ranked ? 25 : 0));
  const coins = Math.round(25 + (opts.won ? 25 : 0) + (opts.mvp ? 15 : 0) + Math.min(20, opts.elims * 3));
  return { xp, coins };
}

export const XP_PER_LEVEL = (level: number): number => 800 + level * 120;
export const BATTLEPASS_XP_PER_TIER = 1000;
export const BATTLEPASS_TIERS = 40;
