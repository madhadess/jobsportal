/**
 * YAKAR TOP: OVERDRIVE — oyun sunucusu giriş noktası.
 * HTTP (REST API + yönetim API'si + statik dosyalar) ve WebSocket (Colyseus) aynı portu paylaşır.
 */
import http from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import os from 'node:os';
import express from 'express';
import { Server, LocalPresence, matchMaker, type Presence } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { RedisPresence } from '@colyseus/redis-presence';
import { RedisDriver } from '@colyseus/redis-driver';
import { initPhysics } from '@yt/physics';
import { config } from './config';
import { migrate } from './db/migrate';
import { closePool, exec, one } from './db/pool';
import { closeRedis, waitRedis, redisHealthy } from './redis';
import { loadSettings } from './services/settings';
import { createUser, findUserByLogin } from './services/accounts';
import { onlineCount } from './services/social';
import { logError } from './services/errors';
import { securityHeaders, cors, errorHandler, rateLimit, clientIp } from './api/http';
import { publicRouter } from './api/routes';
import { adminRouter } from './api/admin';
import { HubRoom } from './rooms/HubRoom';
import { MatchRoom } from './rooms/MatchRoom';
import { metrics } from './monitoring/metrics';
import { setBusPresence } from './bus';

export interface StartedServer { port: number; close: () => Promise<void>; gameServer: Server }

export async function startServer(opts: { port?: number; quiet?: boolean } = {}): Promise<StartedServer> {
  const log = opts.quiet ? () => undefined : (...a: unknown[]) => console.log('[sunucu]', ...a);
  await initPhysics();
  if (process.env.AUTO_MIGRATE !== 'false') await migrate(opts.quiet ? () => undefined : (m: string) => log(m));
  await loadSettings();
  const redisOk = await waitRedis(2500);
  log(redisOk ? `Redis bağlı (${config.redisUrl.replace(/\/\/.*@/, '//***@')})` : 'UYARI: Redis yok — hız sınırı/çevrimiçi durum süreç içi belleğe düştü');
  await bootstrapAdmin(log);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy === 'true' ? true : config.trustProxy);
  app.use(securityHeaders);
  app.use((req, _res, next) => { metrics.httpRequests++; next(); });
  app.use('/api', cors, express.json({ limit: '64kb' }), rateLimit('api', 600, 60_000));
  app.use('/api/admin', adminRouter());
  app.use('/api', publicRouter());
  app.get('/metrics', async (req, res) => {
    const token = process.env.METRICS_TOKEN;
    const ip = clientIp(req);
    if (!(token ? req.headers.authorization === `Bearer ${token}` : ip === '127.0.0.1' || ip === '::1')) { res.status(403).end(); return; }
    res.type('text/plain').send(metrics.prometheus(await onlineCount()));
  });
  // Derlenmiş web istemcisi ve yönetim paneli (isteğe bağlı; üretimde genelde nginx sunar)
  const serveSpa = (prefix: string, dir: string) => {
    if (!dir || !existsSync(dir)) return;
    app.use(prefix, express.static(dir, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (/\/assets\//.test(p)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
    app.get(prefix === '/' ? /^\/(?!api|metrics).*/ : new RegExp(`^${prefix}(/.*)?$`), (_req, res) => res.sendFile(resolve(dir, 'index.html')));
    log(`statik: ${prefix} → ${dir}`);
  };
  serveSpa('/admin', config.adminDist);
  serveSpa('/', config.webDist);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Bulunamadı' }));
  app.use(errorHandler);

  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  let presence: Presence;
  let driver: RedisDriver | undefined;
  if (config.scaleWithRedis) { presence = new RedisPresence(config.redisUrl); driver = new RedisDriver(config.redisUrl); log('Colyseus: Redis presence + driver (çok süreçli mod)'); }
  else presence = new LocalPresence();
  setBusPresence(presence);
  const gameServer = new Server({
    transport: new WebSocketTransport({ server: httpServer, pingInterval: 4000, pingMaxRetries: 3, maxPayload: 32 * 1024 }),
    presence, driver, greet: false, gracefullyShutdown: false, publicAddress: process.env.PUBLIC_ADDRESS,
  });
  gameServer.define('hub', HubRoom);
  gameServer.define('match', MatchRoom);

  const port = opts.port ?? config.port;
  await gameServer.listen(port, config.host);
  const actualPort = (httpServer.address() as { port: number } | null)?.port ?? port;
  // Tek küresel hub odası
  const hubs = await matchMaker.query({ name: 'hub' });
  if (!hubs.length) await matchMaker.createRoom('hub', {});
  log(`dinleniyor :${actualPort} bölge=${config.region.id} sürüm=${config.version}`);

  const nodeId = `${os.hostname()}:${actualPort}`;
  const heartbeat = setInterval(async () => {
    try {
      const m = metrics.snapshot(await onlineCount());
      await exec(`INSERT INTO server_nodes (id, region, url, version, started_at, last_seen, players, rooms, cpu_pct, mem_mb, tick_avg_ms, tick_max_ms)
        VALUES (?, ?, ?, ?, FROM_UNIXTIME(?), UTC_TIMESTAMP(), ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE last_seen = UTC_TIMESTAMP(), players = VALUES(players), rooms = VALUES(rooms), cpu_pct = VALUES(cpu_pct), mem_mb = VALUES(mem_mb), tick_avg_ms = VALUES(tick_avg_ms), tick_max_ms = VALUES(tick_max_ms), version = VALUES(version)`,
        [nodeId, config.region.id, config.publicUrl, config.version, Math.floor(metrics.startedAt / 1000), m.ccu, m.rooms, m.cpuPct, m.rssMb, m.tick.avgMs, m.tick.maxMs]);
    } catch { /* DB geçici olarak yoksa */ }
  }, 15_000);
  heartbeat.unref();

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(heartbeat);
    try { await gameServer.gracefullyShutdown(false); } catch { /* */ }
    await new Promise<void>((r) => httpServer.close(() => r()));
    await closePool().catch(() => undefined);
    await closeRedis();
  };
  void redisHealthy;
  return { port: actualPort, close, gameServer };
}

async function bootstrapAdmin(log: (...a: unknown[]) => void): Promise<void> {
  const { user, pass } = config.bootstrapAdmin;
  if (!user || !pass) return;
  const anySuper = await one('SELECT id FROM users WHERE role = ? LIMIT 1', ['superadmin']);
  if (anySuper) return;
  const existing = await findUserByLogin(user);
  if (existing) { await exec('UPDATE users SET role = ? WHERE id = ?', ['superadmin', existing.id]); log(`mevcut kullanıcı süper yönetici yapıldı: ${user}`); return; }
  await createUser({ username: user, password: pass, guest: false, role: 'superadmin' });
  log(`ilk süper yönetici oluşturuldu: ${user} (parolayı ilk girişte değiştirin)`);
}

// Doğrudan çalıştırıldığında
const isMain = process.argv[1] && /index\.(ts|js|mjs)$/.test(process.argv[1]) || process.argv[1]?.endsWith('server.mjs');
if (isMain) {
  process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e); void logError('server', 'error', `unhandledRejection: ${(e as Error)?.message ?? String(e)}`, (e as Error)?.stack); });
  process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e); void logError('server', 'fatal', `uncaughtException: ${e.message}`, e.stack); });
  startServer().then((s) => {
    const stop = async (sig: string) => { console.log(`[sunucu] ${sig} alındı, kapatılıyor...`); await s.close(); process.exit(0); };
    process.on('SIGTERM', () => void stop('SIGTERM'));
    process.on('SIGINT', () => void stop('SIGINT'));
  }).catch((e) => { console.error('[sunucu] başlatılamadı:', e); process.exit(1); });
}
