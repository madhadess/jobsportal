/**
 * Maç taşıyıcıları:
 *  - ColyseusMatchTransport: gerçek sunucuya WebSocket (Colyseus) bağlantısı.
 *  - LocalMatchTransport: MatchSim'i aynı süreçte çalıştırır (çevrimdışı eğitim/parkur/bot maçı ve fragman yakalama).
 *    İsteğe bağlı yapay gecikme/dalgalanma ile ağ koşullarını taklit edebilir.
 * Her ikisi de aynı mesaj sözleşmesini (MsgS/MsgC) kullanır; oyun oturumu hangisine bağlı olduğunu bilmez.
 */
import type { Room } from 'colyseus.js';
import {
  MsgC, MsgS, PROTOCOL_VERSION, TICK_RATE, Phase, decodeSnapshot, encodeSnapshot, encodeInput, decodeInput, rulesFor,
  type WelcomeMsg, type Snapshot, type SelfState, type LobbyStateMsg, type PlayerInfo, type ArenaId, type TeamSize, type MatchKind, type MatchRules, type InputFrame, type SnapshotMsg,
} from '@yt/shared';
import { MatchSim, ReplayRecorder, type ReplayData } from '@yt/game-engine/sim';
import { Emitter } from './emitter';

export type TransportEvents = {
  welcome: (w: WelcomeMsg) => void;
  snapshot: (s: Snapshot, self: SelfState | 0) => void;
  lobby: (l: LobbyStateMsg) => void;
  result: (r: unknown) => void;
  chat: (c: { from: string; team: number; teamOnly: boolean; text: string; at: number }) => void;
  notice: (n: { level: string; text: string }) => void;
  emote: (e: { idx: number; id: string }) => void;
  pong: (p: { t: number; st: number; q: number; now: number }) => void;
  kicked: (k: { reason: string }) => void;
  closed: (code: number) => void;
  /** Zaman çizelgesi sıfırlandı (replay'de ileri/geri sarma): tampon ve olay kuyruğu boşaltılmalı */
  reset: () => void;
};

export interface GameTransport {
  readonly kind: 'colyseus' | 'local' | 'replay';
  readonly events: Emitter<TransportEvents>;
  send(type: string, msg?: unknown): void;
  sendInput(i: InputFrame): void;
  close(): Promise<void>;
}

export class ColyseusMatchTransport implements GameTransport {
  readonly kind = 'colyseus' as const;
  readonly events = new Emitter<TransportEvents>();
  bytesIn = 0;
  /** Arayüz abone olmadan önce gelen son lobi/hoş geldin mesajları (bağlanır bağlanmaz gönderilirler). */
  lastLobby: LobbyStateMsg | null = null;
  lastWelcome: WelcomeMsg | null = null;
  constructor(public room: Room) {
    room.onMessage(MsgS.Welcome, (m: WelcomeMsg) => { this.lastWelcome = m; this.events.emit('welcome', m); });
    room.onMessage(MsgS.Snapshot, (m: SnapshotMsg) => this.events.emit('snapshot', decodeSnapshot(m[0]), m[1]));
    room.onMessage(MsgS.LobbyState, (m: LobbyStateMsg) => { this.lastLobby = m; this.events.emit('lobby', m); });
    room.onMessage(MsgS.Result, (m: unknown) => this.events.emit('result', m));
    room.onMessage(MsgS.Chat, (m: Parameters<TransportEvents['chat']>[0]) => this.events.emit('chat', m));
    room.onMessage(MsgS.Notice, (m: { level: string; text: string }) => this.events.emit('notice', m));
    room.onMessage(MsgS.Emote, (m: { idx: number; id: string }) => this.events.emit('emote', m));
    room.onMessage(MsgS.Pong, (m: Parameters<TransportEvents['pong']>[0]) => this.events.emit('pong', m));
    room.onMessage(MsgS.Kicked, (m: { reason: string }) => this.events.emit('kicked', m));
    room.onMessage('*', () => undefined);
    room.onLeave((code: number) => this.events.emit('closed', code));
  }
  send(type: string, msg?: unknown): void { try { this.room.send(type, msg); } catch { /* bağlantı kapanıyor */ } }
  sendInput(i: InputFrame): void { this.send(MsgC.Input, encodeInput(i)); }
  async close(): Promise<void> { try { await this.room.leave(true); } catch { /* */ } }
}

export interface LocalMatchOptions {
  arenaId: ArenaId;
  teamSize: TeamSize;
  kind: MatchKind;
  players: PlayerInfo[];          // insan oyuncu isBot=false olmalı (yerel oyuncu)
  you: number;
  seed?: number;
  rules?: Partial<MatchRules>;
  snapshotEvery?: number;
  latencyMs?: number;             // tek yön yapay gecikme
  jitterMs?: number;
  record?: boolean;
  /** Replay kaydında kaç tickte bir anlık görüntü (varsayılan 2 = 30 Hz, sunucuyla aynı) */
  recordEvery?: number;
  /** true: zaman gerçek saatle akar; false: step() elle çağrılır (fragman/test). */
  realtime?: boolean;
}

/** Çevrimdışı yerel maç: sunucu simülasyonunu istemcide çalıştırır. */
export class LocalMatchTransport implements GameTransport {
  readonly kind = 'local' as const;
  readonly events = new Emitter<TransportEvents>();
  sim!: MatchSim;
  recorder: ReplayRecorder | null = null;
  private opts: LocalMatchOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  private acc = 0;
  private last = 0;
  private pendingEvents: Snapshot['events'] = [];
  private queue: { at: number; fn: () => void }[] = [];
  private closed = false;
  onStep?: (sim: MatchSim) => void;

  constructor(opts: LocalMatchOptions) { this.opts = opts; }

  async start(): Promise<void> {
    const o = this.opts;
    const rules = rulesFor(o.kind, o.teamSize, o.rules ?? {});
    this.sim = await MatchSim.create({ matchId: `local-${Date.now()}`, arenaId: o.arenaId, teamSize: o.teamSize, kind: o.kind, rules, seed: o.seed ?? ((Math.random() * 2 ** 31) | 0), players: o.players });
    if (o.record) this.recorder = new ReplayRecorder(this.sim, o.recordEvery ?? 2);
    this.sim.startMatch();
    const w: WelcomeMsg = {
      protocol: PROTOCOL_VERSION, you: o.you, matchId: this.sim.cfg.matchId, arenaId: o.arenaId, teamSize: o.teamSize, kind: o.kind, rules, tickRate: TICK_RATE,
      snapshotRate: TICK_RATE / (o.snapshotEvery ?? 1), serverTick: this.sim.tick, seed: this.sim.cfg.seed, spectator: o.you < 0, region: 'local',
      players: this.sim.cfg.players.map((p, i) => ({ ...p, idx: i })), spectatorDelayTicks: 0,
    };
    this.deliver(() => this.events.emit('welcome', w));
    if (o.realtime !== false) {
      this.last = performance.now();
      this.timer = setInterval(() => this.pump(), 4);
    }
  }

  private pump(): void {
    const now = performance.now();
    this.acc += Math.min(250, now - this.last);
    this.last = now;
    const stepMs = 1000 / TICK_RATE;
    let n = 0;
    while (this.acc >= stepMs && n < 5) { this.acc -= stepMs; n++; this.step(); }
    this.flushQueue(now);
  }

  /** Bir simülasyon tick'i (realtime=false iken dışarıdan çağrılır). */
  step(): void {
    if (this.closed) return;
    const sim = this.sim;
    sim.step();
    const ev = sim.events;
    sim.events = [];
    this.recorder?.record(sim, ev);
    this.pendingEvents.push(...ev);
    this.onStep?.(sim);
    const every = this.opts.snapshotEvery ?? 1;
    if (sim.tick % every === 0) {
      const snap = sim.snapshot(this.pendingEvents);
      this.pendingEvents = [];
      // Kodlama/çözme gidiş-dönüşü: gerçek ağ ile aynı nicemleme
      const decoded = decodeSnapshot(encodeSnapshot(snap));
      const p = this.opts.you >= 0 ? sim.players[this.opts.you] : null;
      const self: SelfState | 0 = p ? this.sim.selfState(p.idx) : 0;
      this.deliver(() => this.events.emit('snapshot', decoded, self));
    }
    if (sim.phase === Phase.MatchEnd && !this.resultSent) {
      this.resultSent = true;
      const result = sim.result();
      this.recorder?.finish(result);
      this.deliver(() => this.events.emit('result', { result, rewards: {}, replayAvailable: !!this.recorder }));
    }
  }
  private resultSent = false;

  private deliver(fn: () => void): void {
    const lat = (this.opts.latencyMs ?? 0) + (this.opts.jitterMs ? Math.random() * this.opts.jitterMs : 0);
    if (lat <= 0 || this.opts.realtime === false) { fn(); return; }
    const at = performance.now() + lat;
    // TCP sırası korunur: önceki mesajdan önce teslim edilmez
    const lastAt = this.queue.length ? this.queue[this.queue.length - 1]!.at : 0;
    this.queue.push({ at: Math.max(at, lastAt), fn });
  }
  private flushQueue(now: number): void {
    while (this.queue.length && this.queue[0]!.at <= now) this.queue.shift()!.fn();
  }

  send(type: string, msg?: unknown): void {
    if (!this.sim || this.closed) return; // start() henüz bitmedi
    if (type === MsgC.Ping) {
      const t = (msg as { t?: number })?.t ?? 0;
      const p = this.opts.you >= 0 ? this.sim.players[this.opts.you] : null;
      this.deliverToServer(() => this.deliver(() => this.events.emit('pong', { t, st: this.sim.tick, q: p?.inputQueue.length ?? 0, now: Date.now() })));
    } else if (type === 'rtt') {
      const rtt = (msg as { rtt?: number })?.rtt ?? 0;
      if (this.opts.you >= 0) this.sim.setRtt(this.opts.you, rtt);
    }
  }
  sendInput(i: InputFrame): void {
    if (!this.sim || this.closed) return;
    const raw = encodeInput(i);
    this.deliverToServer(() => { const inp = decodeInput(raw); if (inp && this.opts.you >= 0) this.sim.pushInput(this.opts.you, inp); });
  }
  private deliverToServer(fn: () => void): void {
    const lat = (this.opts.latencyMs ?? 0) + (this.opts.jitterMs ? Math.random() * this.opts.jitterMs : 0);
    if (lat <= 0 || this.opts.realtime === false) { fn(); return; }
    const at = performance.now() + lat;
    const lastAt = this.queue.length ? this.queue[this.queue.length - 1]!.at : 0;
    this.queue.push({ at: Math.max(at, lastAt), fn });
  }

  replay(): ReplayData | null { return this.recorder?.data ?? null; }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try { this.sim.dispose(); } catch { /* */ }
    this.events.emit('closed', 1000);
  }
}
