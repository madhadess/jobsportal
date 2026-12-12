/**
 * Replay taşıyıcısı: sunucunun kaydettiği gerçek anlık görüntüleri (ReplayData) sanal bir saate göre
 * oyun oturumuna besler. Oturum bu taşıyıcının `now` saatini kullanır; böylece duraklatma, hız değiştirme
 * ve ileri/geri sarma ağ katmanı (enterpolasyon, olay zamanlaması) bozulmadan çalışır.
 * İzleyici olarak bağlanılır (you = -1); hiçbir girdi gönderilmez.
 */
import { MsgC, PROTOCOL_VERSION, TICK_RATE, decodeSnapshot, type Snapshot, type WelcomeMsg, type MatchResult, type ArenaId, type TeamSize, type MatchKind, type MatchRules } from '@yt/shared';
import type { ReplayData } from '@yt/game-engine/sim';
import { Emitter } from './emitter';
import type { GameTransport, TransportEvents } from './transport';

const TICK_MS = 1000 / TICK_RATE;

export interface ReplayTransportOptions {
  /** true: zaman yalnızca advance() ile ilerler (fragman/test). */
  manual?: boolean;
  /** Başlangıç konumu (ms) */
  startMs?: number;
}

export class ReplayTransport implements GameTransport {
  readonly kind = 'replay' as const;
  readonly events = new Emitter<TransportEvents>();
  readonly frames: Snapshot[];
  readonly durationMs: number;
  readonly result: MatchResult | null;
  speed = 1;
  paused = false;
  private vt = 0;
  private next = 0;
  private last = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private resultSent = false;
  private closed = false;
  private welcomeMsg: WelcomeMsg;
  /** Oturuma verilecek sanal saat (ms) */
  readonly now = (): number => this.vt;
  onTime?: (ms: number) => void;

  constructor(readonly data: ReplayData, private opts: ReplayTransportOptions = {}) {
    if (data.header.version !== 1) throw new Error(`Desteklenmeyen replay sürümü: ${String(data.header.version)}`);
    this.frames = data.frames.map((f) => decodeSnapshot(f));
    if (!this.frames.length) throw new Error('Replay boş');
    this.durationMs = this.timeOf(this.frames.length - 1);
    this.result = data.result;
    const h = data.header;
    this.welcomeMsg = {
      protocol: PROTOCOL_VERSION, you: -1, matchId: h.matchId, arenaId: h.arenaId as ArenaId, teamSize: h.teamSize as TeamSize, kind: h.kind as MatchKind,
      rules: h.rules as MatchRules, tickRate: TICK_RATE, snapshotRate: TICK_RATE / h.recordEvery, serverTick: this.frames[0]!.tick, seed: h.seed,
      spectator: true, region: 'replay', players: h.players, spectatorDelayTicks: 0,
    };
    this.vt = Math.max(0, Math.min(this.durationMs, opts.startMs ?? 0));
  }

  /** Kayıt başlangıcından itibaren i. karenin zamanı (ms) */
  timeOf(i: number): number { return (this.frames[i]!.tick - this.frames[0]!.tick) * TICK_MS; }
  get time(): number { return this.vt; }
  get tick(): number { return this.frames[0]!.tick + this.vt / TICK_MS; }
  get ended(): boolean { return this.next >= this.frames.length; }

  start(): void {
    this.events.emit('welcome', this.welcomeMsg);
    this.seek(this.vt);
    if (!this.opts.manual) {
      this.last = performance.now();
      this.timer = setInterval(() => this.pump(), 4);
    }
  }

  private pump(): void {
    const now = performance.now();
    const dt = Math.min(250, now - this.last);
    this.last = now;
    if (!this.paused) this.advance(dt * this.speed);
  }

  /** Sanal zamanı ilerletir ve zamanı gelen kareleri teslim eder. */
  advance(ms: number): void {
    if (this.closed) return;
    this.vt = Math.min(this.durationMs + 500, this.vt + ms);
    while (this.next < this.frames.length && this.timeOf(this.next) <= this.vt) {
      this.events.emit('snapshot', this.frames[this.next]!, 0);
      this.next++;
    }
    if (this.ended && !this.resultSent && this.result && this.vt >= this.durationMs + 300) {
      this.resultSent = true;
      this.events.emit('result', { result: this.result, rewards: {}, replayAvailable: true });
    }
    this.onTime?.(this.vt);
  }

  /** Belirli bir zamana atla. Önceki birkaç kare (olaysız) tampona yeniden yüklenir. */
  seek(ms: number): void {
    this.vt = Math.max(0, Math.min(this.durationMs, ms));
    let i = 0;
    // ikili arama: zamanı vt'den büyük ilk kare
    let lo = 0, hi = this.frames.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.timeOf(m) <= this.vt) lo = m + 1; else hi = m; }
    i = lo;
    this.events.emit('reset');
    for (let k = Math.max(0, i - 8); k < i; k++) this.events.emit('snapshot', { ...this.frames[k]!, events: [] }, 0);
    this.next = i;
    if (this.vt < this.durationMs) this.resultSent = false;
    this.onTime?.(this.vt);
  }

  /** Verilen zamana kadar gerçekleşmiş olaylar (istatistikleri sarma sonrası yeniden hesaplamak için). */
  eventsUntil(ms: number): Snapshot['events'] {
    const out: Snapshot['events'] = [];
    for (let i = 0; i < this.frames.length && this.timeOf(i) <= ms; i++) out.push(...this.frames[i]!.events);
    return out;
  }

  send(type: string, msg?: unknown): void {
    if (this.closed) return;
    // ping → sanal saatle anında pong (oturum saati replay zamanına kilitlenir)
    if (type === MsgC.Ping) this.events.emit('pong', { t: (msg as { t?: number })?.t ?? this.vt, st: this.tick, q: 1, now: Date.now() });
  }
  sendInput(): void { /* izleyici */ }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.events.emit('closed', 1000);
  }
}

/** .ytr.gz baytlarını çözer (DecompressionStream: tarayıcılar, Electron ve Node 18+). */
export async function decodeReplayBytes(buf: ArrayBuffer): Promise<ReplayData> {
  const u8 = new Uint8Array(buf);
  let text: string;
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    const ds = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(ds).text();
  } else text = new TextDecoder().decode(u8);
  return JSON.parse(text) as ReplayData;
}
