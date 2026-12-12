/**
 * GameSession: bir maç süresince istemci tarafı ağ durumu.
 *  - 60 Hz sabit girdi döngüsü (yerel saat + sunucu girdi kuyruğuna göre "zaman genişletme")
 *  - yerel oyuncu: tahmin + uzlaştırma
 *  - diğer her şey: uyarlanır gecikmeli anlık görüntü enterpolasyonu
 *  - olaylar görüntü zamanına hizalanarak dağıtılır (VFX/ses senkronu)
 */
import { MsgC, Phase, PFlag, TICK_RATE, type InputFrame, type Snapshot, type SnapPlayer, type SimEvent, type WelcomeMsg, type SelfState, type LobbyStateMsg } from '@yt/shared';
import type { MoveEvent } from '@yt/game-engine/sim';
import { ServerClock } from './clock';
import { SnapshotBuffer, type InterpolatedView } from './interpolation';
import { Predictor } from './predictor';
import { Emitter } from './emitter';
import type { GameTransport } from './transport';

export interface InputSample { mx: number; mz: number; yaw: number; pitch: number; buttons: number; target: number }
export interface InputSource { sample(): InputSample }

export interface RenderView extends InterpolatedView {
  latest: Snapshot;
  you: number;
  local: SnapPlayer | null;     // yerel oyuncunun tahmin edilmiş görünümü
  serverTick: number;
}

export type SessionEvents = {
  welcome: (w: WelcomeMsg) => void;
  event: (e: SimEvent, tick: number) => void;
  localMove: (e: MoveEvent) => void;
  lobby: (l: LobbyStateMsg) => void;
  result: (r: unknown) => void;
  chat: (c: { from: string; team: number; teamOnly: boolean; text: string; at: number }) => void;
  notice: (n: { level: string; text: string }) => void;
  emote: (e: { idx: number; id: string }) => void;
  kicked: (k: { reason: string }) => void;
  closed: (code: number) => void;
};

export interface NetStats { rtt: number; jitter: number; interpDelayTicks: number; serverQueue: number; dilation: number; snapshotsPerSec: number; corrections: number; teleports: number; reconciles: number; avgErrorM: number; lastErrorM: number; maxErrorM: number; pendingInputs: number; bufferTicks: number }

const TICK_MS = 1000 / TICK_RATE;

export class GameSession {
  readonly events = new Emitter<SessionEvents>();
  readonly clock: ServerClock;
  readonly buffer = new SnapshotBuffer();
  readonly predictor = new Predictor();
  welcome: WelcomeMsg | null = null;
  lobby: LobbyStateMsg | null = null;
  you = -1;
  private seq = 0;
  private acc = 0;
  private lastUpdate = 0;
  private predictorReady = false;
  private predictorInit: Promise<void> | null = null;
  private dilation = 1;
  private serverQueue = 0;
  private queueHist: number[] = [];
  private interpDelay = 6;
  private eventQueue: { tick: number; e: SimEvent }[] = [];
  private lastPing = 0;
  private lastRttReport = 0;
  private pingsSent = 0;
  private snapTimes: number[] = [];
  private localMoveEvents: MoveEvent[] = [];
  private unsub: (() => void)[] = [];
  /** Yerel oyuncunun en son girdisi (HUD/kamera için) */
  lastInput: InputFrame | null = null;
  private renderTickSmoothed = 0;

  constructor(readonly transport: GameTransport, private input: InputSource, private now: () => number = () => performance.now()) {
    this.clock = new ServerClock(now);
    const ev = transport.events;
    this.unsub.push(
      ev.on('welcome', (w) => this.onWelcome(w)),
      ev.on('snapshot', (s, self) => this.onSnapshot(s, self)),
      ev.on('pong', (p) => this.clock.onPong(p.t, p.st)),
      ev.on('lobby', (l) => { this.lobby = l; this.events.emit('lobby', l); }),
      ev.on('result', (r) => this.events.emit('result', r)),
      ev.on('chat', (c) => this.events.emit('chat', c)),
      ev.on('notice', (n) => this.events.emit('notice', n)),
      ev.on('emote', (e) => this.events.emit('emote', e)),
      ev.on('kicked', (k) => this.events.emit('kicked', k)),
      ev.on('closed', (c) => this.events.emit('closed', c)),
      ev.on('reset', () => this.resetTimeline()),
    );
  }

  /** Replay sarma: tampon, olay kuyruğu ve görüntü zamanı sıfırlanır (yeni anlık görüntüler hemen gösterilir). */
  resetTimeline(): void {
    this.buffer.clear();
    this.eventQueue = [];
    this.snapTimes = [];
    this.renderTickSmoothed = 0;
  }

  private onWelcome(w: WelcomeMsg): void {
    this.welcome = w;
    this.you = w.spectator ? -1 : w.you;
    this.buffer.clear();
    this.eventQueue = [];
    this.predictorReady = false;
    this.predictorInit = null;
    this.events.emit('welcome', w);
  }

  private onSnapshot(s: Snapshot, self: SelfState | 0): void {
    const t = this.now();
    this.snapTimes.push(t);
    while (this.snapTimes.length && this.snapTimes[0]! < t - 1000) this.snapTimes.shift();
    this.clock.onSnapshot(s.tick);
    this.buffer.push(s);
    for (const e of s.events) {
      // Yerel oyuncunun hareket olayları zaten tahminle üretildi
      if (e.t === 'move' && (e as { p: number }).p === this.you) continue;
      this.eventQueue.push({ tick: s.tick, e });
    }
    if (self) {
      this.serverQueue = self[12];
      this.queueHist.push(self[12]);
      if (this.queueHist.length > 30) this.queueHist.shift();
    }
    if (this.you < 0 || !this.welcome) return;
    const me = s.players.find((p) => p.idx === this.you);
    if (!me) return;
    if (!this.predictorReady) {
      if (!this.predictorInit) {
        const w = this.welcome;
        this.predictor.setCharacter(w.players[this.you]?.characterId ?? 'rai');
        this.predictor.teamOf = w.players.map((p) => p.team);
        this.predictorInit = this.predictor.init(w.arenaId, w.teamSize, w.kind, w.rules, me.pos, me.yaw).then(() => { this.predictorReady = true; });
      }
      return;
    }
    const locked = s.phase !== Phase.Playing;
    this.predictor.reconcile(s, me, self, locked);
  }

  /** Her karede (veya testte düzenli aralıkla) çağrılır. */
  update(): void {
    const now = this.now();
    const dt = this.lastUpdate ? Math.min(250, now - this.lastUpdate) : 0;
    this.lastUpdate = now;
    // Ping
    const pingEvery = this.pingsSent < 6 ? 150 : 1000;
    if (now - this.lastPing > pingEvery) { this.lastPing = now; this.pingsSent++; this.transport.send(MsgC.Ping, { t: now }); }
    if (now - this.lastRttReport > 2000 && this.clock.synced) { this.lastRttReport = now; this.transport.send('rtt', { rtt: Math.round(this.clock.rtt) }); }
    if (!this.welcome || !this.buffer.latest) return;

    // Zaman genişletme: sunucudaki girdi kuyruğunun son ~1 sn'deki EN DÜŞÜK değeri 1 olacak şekilde
    // üretim hızını ayarla. Kuyruk hiç boşalmazsa sunucu girdi tekrarlamak zorunda kalmaz (tahmin hatası olmaz),
    // fazla dolmazsa da ek gecikme oluşmaz.
    const qMin = this.queueHist.length ? Math.min(...this.queueHist) : 1;
    const want = qMin < 1 ? 0.97 : qMin > 2 ? 1.03 : 1;
    this.dilation += (want - this.dilation) * 0.1;
    const period = TICK_MS * this.dilation;

    // Uyarlanır enterpolasyon gecikmesi
    const sps = Math.max(1, this.snapTimes.length);
    const snapIntervalTicks = TICK_RATE / sps;
    const jitterTicks = this.clock.jitter / TICK_MS;
    const desired = Math.max(3, Math.min(16, snapIntervalTicks * 2 + jitterTicks * 2 + 1));
    this.interpDelay += (desired - this.interpDelay) * 0.05;

    if (this.you >= 0 && this.predictorReady) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= period && n < 6) {
        this.acc -= period;
        n++;
        this.tickInput();
      }
      if (n === 6) this.acc = 0;
      this.predictor.decayVisual(dt / 1000);
    }
    // Olayları görüntü zamanına göre dağıt
    const rt = this.renderTick();
    while (this.eventQueue.length && this.eventQueue[0]!.tick <= rt + 1) {
      const q = this.eventQueue.shift()!;
      this.events.emit('event', q.e, q.tick);
    }
    for (const m of this.localMoveEvents.splice(0)) this.events.emit('localMove', m);
  }

  private tickInput(): void {
    const s = this.input.sample();
    const est = this.clock.serverTick();
    const input: InputFrame = { seq: ++this.seq, tick: Math.max(0, Math.round(this.renderTick())), mx: s.mx, mz: s.mz, yaw: s.yaw, pitch: s.pitch, buttons: s.buttons, target: s.target };
    this.lastInput = input;
    this.transport.sendInput(input);
    const evs: MoveEvent[] = [];
    this.predictor.predict(input, est, evs);
    this.localMoveEvents.push(...evs);
  }

  /** Uzak varlıkların gösterildiği (gecikmeli) sunucu zamanı. */
  renderTick(): number {
    const latest = this.buffer.newestTick;
    const est = this.clock.synced ? this.clock.serverTick() : latest;
    let rt = est - this.interpDelay;
    // Arabelleğin çok ilerisine geçme (aşırı ekstrapolasyon)
    if (rt > latest + 4) rt = latest + 4;
    // Monoton ve yumuşak
    if (this.renderTickSmoothed === 0 || Math.abs(rt - this.renderTickSmoothed) > 20) this.renderTickSmoothed = rt;
    else this.renderTickSmoothed += (rt - this.renderTickSmoothed) * 0.2;
    return this.renderTickSmoothed;
  }

  view(): RenderView | null {
    const latest = this.buffer.latest;
    if (!latest) return null;
    const rt = this.renderTick();
    const v = this.buffer.sample(rt) ?? { tick: rt, base: latest, players: latest.players, balls: latest.balls };
    let local: SnapPlayer | null = null;
    if (this.you >= 0) {
      const lp = latest.players.find((p) => p.idx === this.you) ?? null;
      if (lp && this.predictorReady && !(lp.flags & PFlag.Hidden)) {
        const ms = this.predictor.ms;
        local = { ...lp, pos: this.predictor.renderPos, vel: { ...ms.vel }, yaw: this.lastInput?.yaw ?? ms.yaw, pitch: this.lastInput?.pitch ?? ms.pitch, action: ms.action, actionT: ms.actionT, actionDur: ms.actionDur, actionDir: { ...ms.actionDir },
          flags: (lp.flags & ~PFlag.Grounded) | (ms.grounded ? PFlag.Grounded : 0), dashCd: ms.dashCd, rollCd: ms.rollCd, airJumps: ms.airJumps, airDash: ms.airDash };
      } else local = lp;
      if (local) v.players = v.players.map((p) => (p.idx === this.you ? local! : p));
    }
    return { ...v, latest, you: this.you, local, serverTick: this.clock.serverTick() };
  }

  stats(): NetStats {
    return {
      rtt: Math.round(this.clock.rtt), jitter: +this.clock.jitter.toFixed(1), interpDelayTicks: +this.interpDelay.toFixed(1), serverQueue: this.serverQueue, dilation: +this.dilation.toFixed(3),
      snapshotsPerSec: this.snapTimes.length, corrections: this.predictor.stats.corrections, teleports: this.predictor.stats.teleports, reconciles: this.predictor.stats.reconciles, avgErrorM: +(this.predictor.stats.sumErrorM / Math.max(1, this.predictor.stats.corrections)).toFixed(3), lastErrorM: +this.predictor.stats.lastErrorM.toFixed(3), maxErrorM: +this.predictor.stats.maxErrorM.toFixed(3),
      pendingInputs: this.predictor.pendingCount, bufferTicks: this.buffer.newestTick - Math.round(this.renderTick()),
    };
  }

  send(type: string, msg?: unknown): void { this.transport.send(type, msg); }

  async close(): Promise<void> {
    for (const u of this.unsub) u();
    await this.transport.close();
    this.predictor.dispose();
  }
}
