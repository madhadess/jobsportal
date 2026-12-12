/**
 * Sunucu tarafı maç kaydı. Her tick'in gerçek simülasyon durumu (anlık görüntü) ve oyuncu girdileri kaydedilir.
 * Tekrar oynatma bu kayıtlardan yapılır — sahte animasyon üretilmez.
 */
import { encodeSnapshot, decodeSnapshot, encodeInput, type Snapshot, type PlayerInfo, type MatchResult, type SimEvent, type InputFrame } from '@yt/shared';
import type { MatchSim } from './match';

export interface ReplayHeader {
  version: 1;
  matchId: string;
  arenaId: string;
  teamSize: number;
  kind: string;
  seed: number;
  tickRate: number;
  recordEvery: number;
  players: PlayerInfo[];
  rules: unknown;
  startedAt: number;
}

export interface ReplayData {
  header: ReplayHeader;
  frames: unknown[][];          // kodlanmış anlık görüntüler
  inputs: [number, number, number[]][]; // [tick, oyuncu, kodlanmış girdi]
  result: MatchResult | null;
}

export class ReplayRecorder {
  readonly data: ReplayData;
  private pending: SimEvent[] = [];
  private lastInputSeq = new Map<number, number>();
  constructor(sim: MatchSim, recordEvery = 1) {
    this.data = {
      header: {
        version: 1, matchId: sim.cfg.matchId, arenaId: sim.cfg.arenaId, teamSize: sim.cfg.teamSize, kind: sim.cfg.kind, seed: sim.cfg.seed,
        tickRate: 60, recordEvery, players: sim.cfg.players.map((p, i) => ({ ...p, idx: i })), rules: sim.rules, startedAt: Date.now(),
      },
      frames: [], inputs: [], result: null,
    };
  }
  /** Her simülasyon tick'inden sonra çağrılır. events: bu tick'te üretilen olaylar. */
  record(sim: MatchSim, events: SimEvent[]): void {
    this.pending.push(...events);
    for (const p of sim.players) {
      const last = this.lastInputSeq.get(p.idx) ?? -1;
      if (p.input.seq !== last) { this.lastInputSeq.set(p.idx, p.input.seq); this.data.inputs.push([sim.tick, p.idx, encodeInput(p.input as InputFrame)]); }
    }
    if (sim.tick % this.data.header.recordEvery !== 0) return;
    const snap = sim.snapshot(this.pending);
    this.pending = [];
    this.data.frames.push(encodeSnapshot(snap));
  }
  finish(result: MatchResult | null): ReplayData { this.data.result = result; return this.data; }
}

export function replayFrames(data: ReplayData): Snapshot[] { return data.frames.map((f) => decodeSnapshot(f)); }
