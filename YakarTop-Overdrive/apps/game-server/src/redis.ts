import { Redis } from 'ioredis';
import { config } from './config';

let client: Redis | null = null;
let healthy = false;

/** Paylaşılan Redis istemcisi. Redis düşerse çağıranlar bellek içi yedeğe geçer (healthy=false). */
export function redis(): Redis {
  if (!client) {
    client = new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2, enableOfflineQueue: false, retryStrategy: (n) => Math.min(n * 500, 5000) });
    client.on('ready', () => { healthy = true; });
    client.on('error', () => { healthy = false; });
    client.on('end', () => { healthy = false; });
  }
  return client;
}
export const redisHealthy = (): boolean => healthy;

export async function waitRedis(timeoutMs = 3000): Promise<boolean> {
  const r = redis();
  if (healthy) return true;
  return new Promise((res) => {
    const t = setTimeout(() => res(false), timeoutMs);
    r.once('ready', () => { clearTimeout(t); res(true); });
  });
}

export async function closeRedis(): Promise<void> {
  if (client) { await client.quit().catch(() => undefined); client = null; healthy = false; }
}
