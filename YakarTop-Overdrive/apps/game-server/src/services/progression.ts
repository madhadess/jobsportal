import { exec, one, query, tx, json, parseJson, type Row } from '../db/pool';
import { config } from '../config';
import {
  BATTLEPASS_TIERS, BATTLEPASS_XP_PER_TIER, START_MMR, XP_PER_LEVEL, battlePassTiers, computeMmrDelta, rankFromMmr, rewardsFor,
  type MatchResult, type PlayerInfo,
} from '@yt/shared';
import { redis, redisHealthy } from '../redis';

let seasonCache: { id: number; name: string; endsAt: string; at: number } | null = null;
export async function currentSeason(): Promise<{ id: number; name: string; endsAt: string }> {
  if (seasonCache && Date.now() - seasonCache.at < 60_000) return { id: seasonCache.id, name: seasonCache.name, endsAt: seasonCache.endsAt };
  const s = await one<Row>('SELECT id, name, ends_at FROM seasons WHERE active = 1 ORDER BY id DESC LIMIT 1');
  seasonCache = s ? { id: s.id, name: s.name, endsAt: new Date(s.ends_at).toISOString(), at: Date.now() } : { id: 1, name: 'Sezon 1', endsAt: '', at: Date.now() };
  return { id: seasonCache.id, name: seasonCache.name, endsAt: seasonCache.endsAt };
}
export const invalidateSeasonCache = (): void => { seasonCache = null; };

export const modeKey = (teamSize: number): string => `ranked_${teamSize}v${teamSize}`;

export async function getMmr(userId: number, teamSize: number): Promise<{ mmr: number; games: number }> {
  const s = await currentSeason();
  const r = await one<Row>('SELECT mmr, games FROM mmr WHERE user_id = ? AND mode = ? AND season_id = ?', [userId, modeKey(teamSize), s.id]);
  return { mmr: r?.mmr ?? START_MMR, games: r?.games ?? 0 };
}

export interface MatchRecordPlayer extends PlayerInfo { leftEarly: boolean; afk: boolean }
export interface RewardOut { xp: number; coins: number; mmrDelta?: number; newMmr?: number; rank?: string; levelUp?: boolean; level?: number; bpTier?: number }

/** Sunucuda hesaplanmış maç sonucunu veritabanına yazar; MMR, XP, coin, istatistik ve sezon bileti ilerlemesini tek işlemde uygular. */
export async function recordMatch(res: MatchResult, players: MatchRecordPlayer[], meta: { replayPath: string | null; log: string; aborted?: boolean }): Promise<Record<number, RewardOut>> {
  const season = await currentSeason();
  const ranked = res.kind === 'ranked' && !meta.aborted;
  const rewardsEligible = res.kind !== 'training' && res.kind !== 'parkour' && res.kind !== 'custom' && !meta.aborted;
  const out: Record<number, RewardOut> = {};
  const humans = players.filter((p) => !p.isBot && p.userId);
  const durationMin = res.durationTicks / 60 / 60;

  // Takım ortalamaları (MMR)
  const mmrs = new Map<number, { mmr: number; games: number }>();
  for (const p of humans) mmrs.set(p.userId!, await getMmr(p.userId!, res.teamSize));
  const teamAvg = (t: number) => {
    const xs = players.filter((p) => p.team === t).map((p) => (p.userId ? mmrs.get(p.userId)?.mmr ?? START_MMR : START_MMR));
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : START_MMR;
  };
  // Takım içi performans sırası (0..1)
  const scores = [...res.players].sort((a, b) => a.score - b.score);
  const perfRank = (idx: number) => {
    const p = res.players.find((x) => x.idx === idx);
    if (!p) return 0.5;
    const mates = scores.filter((x) => x.team === p.team);
    return mates.length <= 1 ? 0.5 : mates.indexOf(p) / (mates.length - 1);
  };
  const roundDiff = Math.abs((res.score[0] ?? 0) - (res.score[1] ?? 0));

  await tx(async (c) => {
    await exec(
      `INSERT INTO matches (id, kind, team_size, arena_id, region, season_id, started_at, ended_at, duration_sec, winner_team, score, status, replay_path, server_version, highlights)
       VALUES (?, ?, ?, ?, ?, ?, FROM_UNIXTIME(?), FROM_UNIXTIME(?), ?, ?, ?, ?, ?, ?, ?)`,
      [res.matchId, res.kind, res.teamSize, res.arenaId, config.region.id, season.id, Math.floor(res.startedAt / 1000), Math.floor(res.endedAt / 1000),
        Math.round(res.durationTicks / 60), res.winner, json(res.score), meta.aborted ? 'aborted' : 'completed', meta.replayPath, config.version, json(res.highlights.slice(0, 20))], c);
    await exec('INSERT INTO match_logs (match_id, log) VALUES (?, ?)', [res.matchId, meta.log.slice(0, 4_000_000)], c);

    for (const rp of res.players) {
      const info = players.find((p) => p.idx === rp.idx);
      const won = rp.team === res.winner;
      let mmrBefore: number | null = null, mmrAfter: number | null = null, xp = 0, coins = 0;
      if (info && !info.isBot && info.userId) {
        const uid = info.userId;
        const r: RewardOut = { xp: 0, coins: 0 };
        if (rewardsEligible && !info.leftEarly) {
          const rw = rewardsFor({ won, elims: rp.stats.eliminations, catches: rp.stats.catches, perfect: rp.stats.perfectCatches, assists: rp.stats.assists, mvp: rp.mvp, ranked, durationMin });
          // AFK cezası: ödül yarıya iner
          xp = info.afk ? Math.round(rw.xp * 0.5) : rw.xp;
          coins = info.afk ? Math.round(rw.coins * 0.5) : rw.coins;
        }
        if (ranked) {
          const m = mmrs.get(uid)!;
          mmrBefore = m.mmr;
          let d = computeMmrDelta({ playerMmr: m.mmr, teamAvg: teamAvg(rp.team), enemyAvg: teamAvg(1 - rp.team), won, gamesPlayed: m.games, perfRank01: perfRank(rp.idx), roundDiff });
          if (info.leftEarly) d = Math.min(d, -Math.abs(d) - 10); // terk edenler her durumda kaybeder
          mmrAfter = Math.max(0, m.mmr + d);
          await exec(
            `INSERT INTO mmr (user_id, mode, season_id, mmr, peak, games, wins, losses) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
             ON DUPLICATE KEY UPDATE mmr = VALUES(mmr), peak = GREATEST(peak, VALUES(mmr)), games = games + 1, wins = wins + VALUES(wins), losses = losses + VALUES(losses)`,
            [uid, modeKey(res.teamSize), season.id, mmrAfter, mmrAfter, won ? 1 : 0, won ? 0 : 1], c);
          r.mmrDelta = mmrAfter - m.mmr; r.newMmr = mmrAfter; r.rank = rankFromMmr(mmrAfter).label;
        }
        // XP / seviye / coin
        const u = await one<Row>('SELECT level, xp, coins FROM users WHERE id = ? FOR UPDATE', [uid], c);
        if (u) {
          let level = u.level, ux = u.xp + xp;
          while (ux >= XP_PER_LEVEL(level) && level < 500) { ux -= XP_PER_LEVEL(level); level++; }
          const levelUps = level - u.level;
          const bonus = levelUps * 100;
          const newCoins = u.coins + coins + bonus;
          await exec('UPDATE users SET level = ?, xp = ?, coins = ? WHERE id = ?', [level, ux, newCoins, uid], c);
          if (coins + bonus > 0) await exec('INSERT INTO economy_tx (user_id, delta, balance, reason, ref) VALUES (?, ?, ?, ?, ?)', [uid, coins + bonus, newCoins, levelUps ? 'match+levelup' : 'match', res.matchId], c);
          r.levelUp = levelUps > 0; r.level = level;
        }
        // Sezon bileti XP'si
        if (xp > 0) {
          await exec(`INSERT INTO battle_pass (user_id, season_id, xp, premium, claimed) VALUES (?, ?, ?, 0, '[]') ON DUPLICATE KEY UPDATE xp = LEAST(xp + VALUES(xp), ?)`,
            [uid, season.id, xp, BATTLEPASS_TIERS * BATTLEPASS_XP_PER_TIER], c);
          const bp = await one<Row>('SELECT xp FROM battle_pass WHERE user_id = ? AND season_id = ?', [uid, season.id], c);
          r.bpTier = Math.floor((bp?.xp ?? 0) / BATTLEPASS_XP_PER_TIER);
        }
        // İstatistikler
        const s = rp.stats;
        if (res.kind !== 'training' && res.kind !== 'parkour') {
          await exec(
            `UPDATE player_stats SET games = games + 1, wins = wins + ?, losses = losses + ?, eliminations = eliminations + ?, deaths = deaths + ?, assists = assists + ?,
             throws = throws + ?, hits = hits + ?, catches = catches + ?, perfect_catches = perfect_catches + ?, passes = passes + ?, dodges = dodges + ?,
             damage_dealt = damage_dealt + ?, damage_taken = damage_taken + ?, abilities_used = abilities_used + ?, ults_used = ults_used + ?, mvps = mvps + ?, play_time_sec = play_time_sec + ?
             WHERE user_id = ?`,
            [won ? 1 : 0, won ? 0 : 1, s.eliminations, s.deaths, s.assists, s.throws, s.hits, s.catches, s.perfectCatches, s.passes, s.dodges,
              Math.round(s.damage), Math.round(s.damageTaken), s.abilitiesUsed, s.ultsUsed, rp.mvp ? 1 : 0, Math.round(res.durationTicks / 60), uid], c);
          await exec(
            `INSERT INTO character_stats (user_id, character_id, games, wins, eliminations, damage_dealt) VALUES (?, ?, 1, ?, ?, ?)
             ON DUPLICATE KEY UPDATE games = games + 1, wins = wins + VALUES(wins), eliminations = eliminations + VALUES(eliminations), damage_dealt = damage_dealt + VALUES(damage_dealt)`,
            [uid, rp.characterId, won ? 1 : 0, s.eliminations, Math.round(s.damage)], c);
        }
        r.xp = xp; r.coins = coins;
        out[rp.idx] = r;
      }
      await exec(
        `INSERT INTO match_players (match_id, idx, user_id, name, team, character_id, is_bot, bot_level, stats, mmr_before, mmr_after, xp_gain, coin_gain, won, mvp, left_early, afk)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [res.matchId, rp.idx, info?.userId ?? null, rp.name, rp.team, rp.characterId, rp.isBot ? 1 : 0, info?.botLevel ?? null, json(rp.stats),
          mmrBefore, mmrAfter, xp, coins, won ? 1 : 0, rp.mvp ? 1 : 0, info?.leftEarly ? 1 : 0, info?.afk ? 1 : 0], c);
    }
  });

  // Lider tablosu önbelleği (Redis ZSET)
  if (ranked && redisHealthy()) {
    try {
      const r = redis();
      for (const [idx, o] of Object.entries(out)) {
        const p = players.find((x) => x.idx === Number(idx));
        if (p?.userId && o.newMmr !== undefined) await r.zadd(`lb:${season.id}:${modeKey(res.teamSize)}`, o.newMmr, String(p.userId));
      }
    } catch { /* önbellek isteğe bağlı */ }
  }
  return out;
}

/** Erken ayrılma cezası: kademeli sıra yasağı (5 dk, 15 dk, 1 sa, 24 sa). */
export async function applyLeavePenalty(userId: number, matchId: string): Promise<{ minutes: number; strikes: number }> {
  return tx(async (c) => {
    const r = await one<Row>('SELECT strikes, last_strike FROM leave_penalties WHERE user_id = ? FOR UPDATE', [userId], c);
    let strikes = r?.strikes ?? 0;
    // 7 günde bir ceza puanı düşer
    if (r?.last_strike) strikes = Math.max(0, strikes - Math.floor((Date.now() - new Date(r.last_strike).getTime()) / (7 * 86400_000)));
    strikes++;
    const minutes = [5, 15, 60, 1440][Math.min(3, strikes - 1)]!;
    await exec('INSERT INTO leave_penalties (user_id, strikes, last_strike) VALUES (?, ?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE strikes = VALUES(strikes), last_strike = UTC_TIMESTAMP()', [userId, strikes], c);
    await exec('UPDATE users SET queue_ban_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE) WHERE id = ?', [minutes, userId], c);
    await exec(`INSERT INTO sanctions (user_id, type, reason, ends_at) VALUES (?, 'leave_penalty', ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))`, [userId, `Dereceli maçtan ayrılma (${matchId})`, minutes], c);
    return { minutes, strikes };
  });
}

export async function leaderboard(teamSize: number, limit = 100, offset = 0) {
  const season = await currentSeason();
  const rows = await query<Row>(
    `SELECT u.id, u.username, u.level, u.title, m.mmr, m.games, m.wins, m.losses FROM mmr m JOIN users u ON u.id = m.user_id
     WHERE m.mode = ? AND m.season_id = ? AND m.games >= 10 AND u.deleted = 0 AND (u.banned_until IS NULL OR u.banned_until < UTC_TIMESTAMP())
     ORDER BY m.mmr DESC, m.wins DESC LIMIT ? OFFSET ?`, [modeKey(teamSize), season.id, limit, offset]);
  return rows.map((r, i) => ({ position: offset + i + 1, userId: r.id, username: r.username, level: r.level, title: r.title, mmr: r.mmr, games: r.games, wins: r.wins, losses: r.losses, rank: rankFromMmr(r.mmr) }));
}

export async function battlePassState(userId: number) {
  const season = await currentSeason();
  const r = await one<Row>('SELECT xp, premium, claimed FROM battle_pass WHERE user_id = ? AND season_id = ?', [userId, season.id]);
  const xp = r?.xp ?? 0;
  return { season, xp, tier: Math.floor(xp / BATTLEPASS_XP_PER_TIER), xpPerTier: BATTLEPASS_XP_PER_TIER, premium: !!r?.premium, claimed: parseJson<string[]>(r?.claimed, []), tiers: battlePassTiers() };
}
