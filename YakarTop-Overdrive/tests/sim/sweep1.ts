import { runBotMatch } from './headless-match';
import { COMPETITIVE_ARENAS } from '@yt/shared';
for (const a of COMPETITIVE_ARENAS) {
  const r = await runBotMatch(a, 1, 'normal', 3, 60 * 60 * 12);
  console.log(`${a.padEnd(18)} 1v1 score=${r.score.join('-')} ${(r.ticks / 60).toFixed(0)}s throws=${r.counts.throw ?? 0} hits=${r.counts.hit ?? 0} catch=${r.counts.catch ?? 0} elim=${r.counts.elim ?? 0} pickups=${r.counts.pickup ?? 0}`);
}
