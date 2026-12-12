import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

/** .env dosyasını (varsa) yükler; mevcut ortam değişkenlerini ezmez. */
function loadDotEnv(): void {
  for (const p of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      const v = m[2]!.replace(/^["']|["']$/g, '');
      if (process.env[m[1]!] === undefined) process.env[m[1]!] = v;
    }
    break;
  }
}
loadDotEnv();

const env = (k: string, d?: string): string => {
  const v = process.env[k];
  if (v === undefined || v === '') { if (d === undefined) throw new Error(`Ortam değişkeni eksik: ${k}`); return d; }
  return v;
};
const num = (k: string, d: number): number => { const v = Number(process.env[k]); return Number.isFinite(v) && process.env[k] !== '' && process.env[k] !== undefined ? v : d; };

const production = (process.env.NODE_ENV ?? 'development') === 'production';

function secret(k: string): string {
  const v = process.env[k];
  if (v && v.length >= 32 && !v.startsWith('change_me')) return v;
  if (production) throw new Error(`${k} üretimde en az 32 karakterlik rastgele bir değer olmalı`);
  // Geliştirme: süreç başına rastgele (yeniden başlatınca oturumlar düşer)
  const r = randomBytes(32).toString('hex');
  process.env[k] = r;
  return r;
}

export interface RegionInfo { id: string; name: string; url: string }

export const config = {
  production,
  port: num('PORT', 2567),
  host: env('HOST', '0.0.0.0'),
  publicUrl: env('PUBLIC_URL', 'http://localhost:2567'),
  region: { id: env('REGION_ID', 'local'), name: env('REGION_NAME', 'Yerel') },
  regions: (() => {
    try { return JSON.parse(env('REGIONS_JSON', '[]')) as RegionInfo[]; } catch { return [] as RegionInfo[]; }
  })(),
  mysql: {
    host: env('MYSQL_HOST', '127.0.0.1'), port: num('MYSQL_PORT', 3306), user: env('MYSQL_USER', 'yakartop'),
    password: env('MYSQL_PASSWORD', 'dev-only-password'), database: env('MYSQL_DATABASE', 'yakartop'),
    connectionLimit: num('MYSQL_POOL', 12),
    /** Yerel geliştirme: Unix soketi (caching_sha2_password için güvenli kanal sayılır) */
    ...(process.env.MYSQL_SOCKET ? { socketPath: process.env.MYSQL_SOCKET } : {}),
    /** Üretim: sunucu ↔ MySQL TLS. MYSQL_SSL_CA verilirse sertifika doğrulanır. */
    ...(env('MYSQL_SSL', 'false') === 'true'
      ? { ssl: process.env.MYSQL_SSL_CA ? { ca: readFileSync(process.env.MYSQL_SSL_CA, 'utf8'), rejectUnauthorized: true } : { rejectUnauthorized: env('MYSQL_SSL_VERIFY', 'true') === 'true' } }
      : {}),
  },
  redisUrl: env('REDIS_URL', 'redis://127.0.0.1:6379'),
  /** Çok süreçli ölçekleme için Colyseus Redis presence/driver */
  scaleWithRedis: env('COLYSEUS_REDIS', 'false') === 'true',
  jwtSecret: secret('JWT_SECRET'),
  adminJwtSecret: secret('ADMIN_JWT_SECRET'),
  accessTtlSec: num('ACCESS_TTL_SEC', 15 * 60),
  refreshTtlSec: num('REFRESH_TTL_SEC', 30 * 24 * 3600),
  adminTtlSec: num('ADMIN_TTL_SEC', 2 * 3600),
  corsOrigins: env('CORS_ORIGINS', 'http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,app://yakartop').split(',').map((s) => s.trim()).filter(Boolean),
  snapshotRate: num('SNAPSHOT_RATE', 30),
  replayDir: resolve(env('REPLAY_DIR', './data/replays')),
  webDist: env('WEB_DIST', ''),
  adminDist: env('ADMIN_DIST', ''),
  trustProxy: env('TRUST_PROXY', 'loopback'),
  spectatorDelaySec: num('SPECTATOR_DELAY_SEC', 3),
  bootstrapAdmin: { user: process.env.BOOTSTRAP_ADMIN_USER ?? '', pass: process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '' },
  version: '0.9.0',
};
export type Config = typeof config;
