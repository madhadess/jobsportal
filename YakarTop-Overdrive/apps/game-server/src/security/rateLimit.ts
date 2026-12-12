import { redis, redisHealthy } from '../redis';

/**
 * Sabit pencere hız sınırlayıcı. Redis varsa süreçler arası paylaşılır (INCR + PEXPIRE),
 * yoksa süreç içi belleğe düşer.
 */
const mem = new Map<string, { n: number; reset: number }>();
setInterval(() => { const now = Date.now(); for (const [k, v] of mem) if (v.reset < now) mem.delete(k); }, 30_000).unref();

/** Yük/entegrasyon testlerinde tek IP'den çok sayıda istemci için sınırları ölçekler (üretimde 1). */
const MULT = Math.max(1, Number(process.env.RATE_LIMIT_MULT ?? 1) || 1);

export async function hit(key: string, limit: number, windowMs: number): Promise<{ ok: boolean; remaining: number; retryMs: number }> {
  limit = Math.round(limit * MULT);
  if (redisHealthy()) {
    try {
      const k = `rl:${key}`;
      const r = redis();
      const res = await r.multi().incr(k).pttl(k).exec();
      const n = Number(res?.[0]?.[1] ?? 1);
      let ttl = Number(res?.[1]?.[1] ?? -1);
      if (ttl < 0) { await r.pexpire(k, windowMs); ttl = windowMs; }
      return { ok: n <= limit, remaining: Math.max(0, limit - n), retryMs: n <= limit ? 0 : ttl };
    } catch { /* belleğe düş */ }
  }
  const now = Date.now();
  let e = mem.get(key);
  if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; mem.set(key, e); }
  e.n++;
  return { ok: e.n <= limit, remaining: Math.max(0, limit - e.n), retryMs: e.n <= limit ? 0 : e.reset - now };
}

/** Senkron token kovası — oda mesajları gibi sıcak yollar için (süreç içi). */
export class TokenBucket {
  private tokens: number;
  private last = Date.now();
  constructor(private readonly rate: number, private readonly burst: number) { this.tokens = burst; }
  take(n = 1): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}
