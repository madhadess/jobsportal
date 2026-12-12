import { MatchSim } from '@yt/game-engine/sim';
import { CHARACTERS, rulesFor, Phase, type ArenaId, type TeamSize, type PlayerInfo, type BotLevel } from '@yt/shared';

export async function runBotMatch(arenaId: ArenaId, teamSize: TeamSize, level: BotLevel = 'hard', seed = 1, maxTicks = 60 * 60 * 15, verbose = false) {
  const players: PlayerInfo[] = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < teamSize; i++) {
    const c = CHARACTERS[(t * teamSize + i + seed) % CHARACTERS.length]!;
    players.push({ idx: 0, name: `Bot${t}${i}`, team: t, characterId: c.id, isBot: true, botLevel: level, connected: true });
  }
  const sim = await MatchSim.create({ matchId: `test-${arenaId}-${teamSize}`, arenaId, teamSize, kind: 'bots', rules: rulesFor('bots', teamSize), seed, players });
  sim.startMatch();
  const counts: Record<string, number> = {};
  let maxTick = 0, sumTick = 0;
  while (sim.phase !== Phase.MatchEnd && sim.tick < maxTicks) {
    sim.step();
    maxTick = Math.max(maxTick, sim.tickTimeMs); sumTick += sim.tickTimeMs;
    for (const e of sim.events) {
      counts[e.t] = (counts[e.t] ?? 0) + 1;
      if (verbose && (e.t === 'round_end' || e.t === 'elim' || e.t === 'match_end')) console.log(sim.tick, JSON.stringify(e));
    }
    sim.events = [];
  }
  const res = sim.result();
  sim.dispose();
  return { counts, res, ticks: sim.tick, avgTickMs: sumTick / sim.tick, maxTickMs: maxTick, score: sim.score };
}

if (process.argv[1]?.includes('headless-match')) {
  const arena = (process.argv[2] ?? 'overdrive_stadium') as ArenaId;
  const ts = Number(process.argv[3] ?? 5) as TeamSize;
  const r = await runBotMatch(arena, ts, (process.argv[4] ?? 'hard') as BotLevel, 1, 60 * 60 * 15, true);
  console.log('score', r.score, 'ticks', r.ticks, `(${(r.ticks / 60).toFixed(0)} s)`, 'avgTick', r.avgTickMs.toFixed(3), 'ms max', r.maxTickMs.toFixed(2));
  console.log(r.counts);
  if (r.res) console.log(r.res.players.map((p) => `${p.name}/${p.characterId} T${p.team} elim=${p.stats.eliminations} hits=${p.stats.hits} thr=${p.stats.throws} cat=${p.stats.catches} pc=${p.stats.perfectCatches} dmg=${p.stats.damage.toFixed(0)} mvp=${p.mvp}`).join('\n'));
}
