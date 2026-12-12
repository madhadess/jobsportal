import { runBotMatch } from './headless-match';
import { COMPETITIVE_ARENAS, type TeamSize } from '@yt/shared';
const rows: string[] = [];
for (const a of COMPETITIVE_ARENAS) for (const ts of [1, 3] as TeamSize[]) {
  const r = await runBotMatch(a, ts, 'normal', 3, 60 * 60 * 12);
  rows.push(`${a.padEnd(18)} ${ts}v${ts} score=${r.score.join('-')} ${(r.ticks / 60).toFixed(0)}s throws=${r.counts.throw ?? 0} hits=${r.counts.hit ?? 0} catch=${r.counts.catch ?? 0} elim=${r.counts.elim ?? 0} casts=${r.counts.cast ?? 0} avg=${r.avgTickMs.toFixed(3)}ms`);
  console.log(rows.at(-1));
}
