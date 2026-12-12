import type { TeamSize, MatchKind } from './types';
import { TICK_RATE } from './constants';

/** Sunucu tarafından yapılandırılabilir maç kuralları. Tüm değerler JSON ile geçersiz kılınabilir. */
export interface MatchRules {
  roundsToWin: number;            // BO5 => 3
  startHp: number;
  roundTimeSec: number;
  introSec: number;
  countdownSec: number;
  roundEndSec: number;
  shrinkStartFrac: number;        // tur süresinin bu oranında daralma başlar
  shrinkEndFrac: number;
  shrinkMinHalfX: number;
  shrinkMinDepth: number;
  zoneDps: number;
  suddenDeathSec: number;
  suddenDeathLethal: boolean;
  ballsPerTeamSize: Record<TeamSize, number>;
  friendlyFire: boolean;
  barrier: boolean;               // orta çizgi bariyeri (FFA'da kapalı)
  allowAbilities: boolean;
  afkWarnSec: number;
  afkKickSec: number;
  reconnectGraceSec: number;
  maxLagCompMs: number;
  fallDamage: number;
  ballRespawnSec: number;
  minPlayersToStart: number;
  fillWithBots: boolean;
}

export const DEFAULT_RULES: MatchRules = {
  roundsToWin: 3,
  startHp: 100,
  roundTimeSec: 120,
  introSec: 4,
  countdownSec: 3,
  roundEndSec: 4,
  shrinkStartFrac: 0.6,
  shrinkEndFrac: 0.92,
  shrinkMinHalfX: 6,
  shrinkMinDepth: 4.5,
  zoneDps: 8,
  suddenDeathSec: 45,
  suddenDeathLethal: true,
  ballsPerTeamSize: { 1: 3, 2: 4, 3: 5, 4: 6, 5: 7 },
  friendlyFire: false,
  barrier: true,
  allowAbilities: true,
  afkWarnSec: 25,
  afkKickSec: 50,
  reconnectGraceSec: 60,
  maxLagCompMs: 120,
  fallDamage: 20,
  ballRespawnSec: 6,
  minPlayersToStart: 2,
  fillWithBots: true,
};

/** Takım büyüklüğüne göre tur süresi ölçeklenir: büyük arenalar daha uzun sürer. */
export function rulesFor(kind: MatchKind, teamSize: TeamSize, overrides: Partial<MatchRules> = {}): MatchRules {
  const r: MatchRules = { ...DEFAULT_RULES, ballsPerTeamSize: { ...DEFAULT_RULES.ballsPerTeamSize } };
  r.roundTimeSec = [0, 90, 105, 120, 135, 150][teamSize]!;
  if (kind === 'training' || kind === 'parkour') {
    r.roundTimeSec = 3600; r.roundsToWin = 99; r.introSec = 0; r.countdownSec = 0; r.shrinkStartFrac = 2; r.minPlayersToStart = 1;
  }
  if (kind === 'ffa') { r.barrier = false; r.roundsToWin = 3; }
  if (kind === 'custom' || kind === 'tournament') r.fillWithBots = false;
  if (kind === 'ranked') r.fillWithBots = false;
  return { ...r, ...overrides };
}

export const secToTicks = (s: number): number => Math.round(s * TICK_RATE);

/** Arena ölçeği (yarı genişlik X, her takımın derinliği Z). */
export const ARENA_SCALE: Record<TeamSize, { halfX: number; depth: number; layers: number }> = {
  1: { halfX: 9, depth: 11, layers: 1 },
  2: { halfX: 11.5, depth: 13, layers: 2 },
  3: { halfX: 14, depth: 15.5, layers: 2 },
  4: { halfX: 16.5, depth: 18, layers: 3 },
  5: { halfX: 19, depth: 21, layers: 3 },
};
