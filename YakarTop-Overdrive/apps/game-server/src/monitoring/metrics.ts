import os from 'node:os';

/** Süreç içi performans ve oyun metrikleri (yönetim paneli + Prometheus metin biçimi). */
class Metrics {
  rooms = 0;
  activeMatches = 0;
  matchesStarted = 0;
  matchesEnded = 0;
  violations = 0;
  httpRequests = 0;
  httpErrors = 0;
  private tickSamples: number[] = [];
  private tickMaxWindow = 0;
  private lastCpu = process.cpuUsage();
  private lastCpuAt = Date.now();
  cpuPct = 0;
  readonly startedAt = Date.now();
  tickAvg = 0; tickP99 = 0; tickMax = 0;

  constructor() {
    setInterval(() => this.roll(), 5000).unref();
  }
  roomCreated() { this.rooms++; }
  roomDisposed() { this.rooms = Math.max(0, this.rooms - 1); }
  matchStarted() { this.activeMatches++; this.matchesStarted++; }
  matchEnded() { this.activeMatches = Math.max(0, this.activeMatches - 1); this.matchesEnded++; }
  violation() { this.violations++; }
  tick(ms: number) {
    if (this.tickSamples.length < 50000) this.tickSamples.push(ms);
    if (ms > this.tickMaxWindow) this.tickMaxWindow = ms;
  }
  private roll() {
    const s = this.tickSamples;
    if (s.length) {
      const sorted = [...s].sort((a, b) => a - b);
      this.tickAvg = s.reduce((a, b) => a + b, 0) / s.length;
      this.tickP99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]!;
      this.tickMax = this.tickMaxWindow;
    } else { this.tickAvg = 0; this.tickP99 = 0; this.tickMax = 0; }
    this.tickSamples = []; this.tickMaxWindow = 0;
    const cpu = process.cpuUsage(this.lastCpu);
    const el = (Date.now() - this.lastCpuAt) * 1000;
    this.cpuPct = el > 0 ? ((cpu.user + cpu.system) / el) * 100 : 0;
    this.lastCpu = process.cpuUsage(); this.lastCpuAt = Date.now();
  }
  snapshot(ccu: number) {
    const mem = process.memoryUsage();
    return {
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000), rooms: this.rooms, activeMatches: this.activeMatches, matchesStarted: this.matchesStarted,
      matchesEnded: this.matchesEnded, ccu, violations: this.violations, httpRequests: this.httpRequests, httpErrors: this.httpErrors,
      tick: { avgMs: +this.tickAvg.toFixed(3), p99Ms: +this.tickP99.toFixed(3), maxMs: +this.tickMax.toFixed(3) },
      cpuPct: +this.cpuPct.toFixed(1), rssMb: +(mem.rss / 1048576).toFixed(1), heapMb: +(mem.heapUsed / 1048576).toFixed(1),
      load: os.loadavg().map((x) => +x.toFixed(2)), cpus: os.cpus().length,
    };
  }
  prometheus(ccu: number): string {
    const s = this.snapshot(ccu);
    return [
      `# TYPE yt_ccu gauge`, `yt_ccu ${s.ccu}`,
      `# TYPE yt_rooms gauge`, `yt_rooms ${s.rooms}`,
      `# TYPE yt_active_matches gauge`, `yt_active_matches ${s.activeMatches}`,
      `# TYPE yt_matches_started_total counter`, `yt_matches_started_total ${s.matchesStarted}`,
      `# TYPE yt_protocol_violations_total counter`, `yt_protocol_violations_total ${s.violations}`,
      `# TYPE yt_tick_ms gauge`, `yt_tick_ms{q="avg"} ${s.tick.avgMs}`, `yt_tick_ms{q="p99"} ${s.tick.p99Ms}`, `yt_tick_ms{q="max"} ${s.tick.maxMs}`,
      `# TYPE yt_cpu_percent gauge`, `yt_cpu_percent ${s.cpuPct}`,
      `# TYPE yt_rss_mb gauge`, `yt_rss_mb ${s.rssMb}`,
      `# TYPE yt_http_requests_total counter`, `yt_http_requests_total ${s.httpRequests}`,
      '',
    ].join('\n');
  }
}
export const metrics = new Metrics();
