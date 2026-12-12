import { TICK_RATE } from '@yt/shared';

const TICK_MS = 1000 / TICK_RATE;

/**
 * Sunucu saati tahmini. Ping/pong örneklerinden en düşük RTT'li olanlar seçilerek
 * yerel monotonik saat ile sunucu tick'i arasındaki fark (ofset) bulunur; ani sıçramalar yumuşatılır.
 */
export class ServerClock {
  rtt = 100;
  jitter = 0;
  private samples: { rtt: number; offset: number }[] = [];
  private offset = 0;          // serverTick ≈ (now / TICK_MS) + offset
  private target = 0;
  private haveSample = false;
  private lastNow = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Pong: gönderim zamanı (yerel ms), sunucunun o anki tick'i. */
  onPong(sentAt: number, serverTick: number): void {
    const recv = this.now();
    const rtt = Math.max(0, recv - sentAt);
    const est = serverTick + rtt / 2 / TICK_MS;
    this.addSample(rtt, est - recv / TICK_MS);
  }

  /** Anlık görüntü varışları: kaba alt sınır (yalnızca pong yoksa kullanılır). */
  onSnapshot(serverTick: number): void {
    if (this.samples.length >= 3) return;
    const recv = this.now();
    this.addSample(this.rtt, serverTick + this.rtt / 2 / TICK_MS - recv / TICK_MS);
  }

  private addSample(rtt: number, offset: number): void {
    this.samples.push({ rtt, offset });
    if (this.samples.length > 16) this.samples.shift();
    const rtts = this.samples.map((s) => s.rtt);
    const mean = rtts.reduce((a, b) => a + b, 0) / rtts.length;
    this.jitter = Math.sqrt(rtts.reduce((a, b) => a + (b - mean) ** 2, 0) / rtts.length);
    this.rtt = this.rtt * 0.8 + rtt * 0.2;
    // En düşük RTT'li örneklerin ofseti en güvenilir olandır
    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 4);
    this.target = best.reduce((a, s) => a + s.offset, 0) / best.length;
    if (!this.haveSample || Math.abs(this.target - this.offset) > 30) { this.offset = this.target; this.haveSample = true; }
  }

  /** Kesirli sunucu tick tahmini (şimdi). */
  serverTick(): number {
    const now = this.now();
    // Hedef ofsete yavaşça yaklaş (zamanın geriye akmasını önlemek için sınırlı)
    const dt = Math.min(100, now - (this.lastNow || now));
    this.lastNow = now;
    const diff = this.target - this.offset;
    const maxAdj = dt / TICK_MS * 0.05;
    this.offset += Math.max(-maxAdj, Math.min(maxAdj, diff));
    return now / TICK_MS + this.offset;
  }

  get synced(): boolean { return this.haveSample; }
}
