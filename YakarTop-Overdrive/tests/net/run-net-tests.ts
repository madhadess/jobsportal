/**
 * Gerçek çok oyunculu entegrasyon testleri.
 * Ayrı bir süreçte gerçek oyun sunucusunu (MySQL + Redis ile) başlatır ve her oyuncu için ayrı istemci
 * (REST oturumu + hub bağlantısı + maç WebSocket'i + istemci tahmini) çalıştırır.
 *
 * Kullanım: npx tsx tests/net/run-net-tests.ts [test-adı ...]
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import mysql from 'mysql2/promise';
import { Client, type Room } from 'colyseus.js';
import { ApiClient, ColyseusMatchTransport, GameSession, HubClient, MemoryTokenStore } from '@yt/network';
import { MsgC, type LobbyStateMsg, type MatchResult, type TeamSize, type QueueMode, CHARACTERS } from '@yt/shared';
import { NetBotInput } from './netbot';
import { LatencyProxy, type NetCondition } from './latency-proxy';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const PORT = 25670 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const MYSQL_SOCKET = process.env.MYSQL_SOCKET ?? (existsSync('/var/run/mysqld/mysqld.sock') ? '/var/run/mysqld/mysqld.sock' : undefined);
const DB = { host: '127.0.0.1', user: 'yakartop', password: 'dev-only-password', database: 'yakartop_test', ...(MYSQL_SOCKET ? { socketPath: MYSQL_SOCKET } : {}) };
const ADMIN = { user: 'testkurucu', pass: 'TestKurucu2026!' };

interface TestOutcome { name: string; ok: boolean; durationSec: number; details: Record<string, unknown>; error?: string }
const outcomes: TestOutcome[] = [];
let server: ChildProcess | null = null;
let serverLog = '';
let userCounter = 0;
const runId = Date.now().toString(36).slice(-4);

function log(...a: unknown[]) { console.log(`[net ${new Date().toISOString().slice(11, 19)}]`, ...a); }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resetDb(): Promise<void> {
  const c = await mysql.createConnection({ host: DB.host, user: 'root', ...(MYSQL_SOCKET ? { socketPath: MYSQL_SOCKET } : {}) }).catch(() => mysql.createConnection({ host: DB.host, user: DB.user, password: DB.password, ...(MYSQL_SOCKET ? { socketPath: MYSQL_SOCKET } : {}) }));
  await c.query('DROP DATABASE IF EXISTS yakartop_test');
  await c.query('CREATE DATABASE yakartop_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  await c.end();
}

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/game-server/src/index.ts'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), MYSQL_DATABASE: DB.database, ...(MYSQL_SOCKET ? { MYSQL_SOCKET } : {}), NODE_ENV: 'development', RATE_LIMIT_MULT: '50', BOOTSTRAP_ADMIN_USER: ADMIN.user, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.pass,
      REPLAY_DIR: resolve(root, 'tests/reports/replays'), SNAPSHOT_RATE: '30', SPECTATOR_DELAY_SEC: '2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (d) => { serverLog += d.toString(); });
  server.stderr!.on('data', (d) => { serverLog += d.toString(); });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) { log('sunucu hazır', PORT); return; } } catch { /* henüz değil */ }
  }
  throw new Error(`sunucu başlamadı:\n${serverLog}`);
}

// ─────────────────────────────── İstemci ───────────────────────────────
class TestClient {
  api: ApiClient;
  hub: HubClient;
  session: GameSession | null = null;
  room: Room | null = null;
  bot: NetBotInput;
  name = '';
  userId = 0;
  result: { result: MatchResult; rewards: Record<number, unknown> } | null = null;
  lobby: LobbyStateMsg | null = null;
  welcomeCount = 0;
  snapshots = 0;
  rttSamples: number[] = [];
  closedCode: number | null = null;
  constructor(public url = BASE, seed = 1) {
    this.api = new ApiClient(BASE, new MemoryTokenStore());
    this.hub = new HubClient(url, this.api);
    this.bot = new NetBotInput(seed);
  }
  async register(): Promise<void> {
    this.name = `t${runId}${++userCounter}`;
    const s = await this.api.register(this.name, 'Parola123x');
    this.userId = s.user.id;
  }
  async connectHub(): Promise<void> { await this.hub.connect(); }
  attachRoom(room: Room, characterId: string): void {
    this.room = room;
    const t = new ColyseusMatchTransport(room);
    const session = new GameSession(t, this.bot);
    this.bot.session = session;
    this.session = session;
    session.events.on('lobby', (l) => {
      this.lobby = l;
      if (l.stage === 'select' && l.you >= 0 && !l.seats[l.you]!.locked) {
        // Takımda alınmış karakterden kaçın
        const taken = new Set(l.seats.filter((s) => s.team === l.seats[l.you]!.team && s.locked).map((s) => s.characterId));
        const pick = taken.has(characterId) ? CHARACTERS.find((c) => !taken.has(c.id))!.id : characterId;
        session.send(MsgC.PickCharacter, { characterId: pick, lock: true });
      }
    });
    session.events.on('welcome', () => { this.welcomeCount++; });
    session.events.on('result', (r) => { this.result = r as TestClient['result']; });
    session.events.on('closed', (c) => { this.closedCode = c; });
    t.events.on('snapshot', () => { this.snapshots++; });
  }
  tick(): void {
    if (!this.session) return;
    this.session.update();
    if (this.session.clock.synced && Math.random() < 0.02) this.rttSamples.push(this.session.clock.rtt);
  }
  async close(): Promise<void> {
    try { await this.session?.close(); } catch { /* */ }
    try { await this.hub.disconnect(); } catch { /* */ }
  }
}

function runLoop(clients: TestClient[]): () => void {
  const h = setInterval(() => { for (const c of clients) c.tick(); }, 8);
  return () => clearInterval(h);
}

async function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`zaman aşımı: ${what}`);
    await sleep(100);
  }
}

async function adminApi(): Promise<{ call: (method: string, path: string, body?: unknown) => Promise<any> }> {
  const r = await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: ADMIN.user, password: ADMIN.pass }) });
  if (!r.ok) throw new Error(`admin girişi başarısız: ${r.status} ${await r.text()}`);
  const cookies = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const { csrf } = await r.json() as { csrf: string };
  return {
    call: async (method, path, body) => {
      const res = await fetch(`${BASE}/api/admin${path}`, { method, headers: { 'content-type': 'application/json', cookie: cookies, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
      const txt = await res.text();
      if (!res.ok) throw new Error(`admin ${method} ${path}: ${res.status} ${txt}`);
      try { return JSON.parse(txt); } catch { return txt; }
    },
  };
}

async function dbq<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await mysql.createConnection(DB);
  try { const [rows] = await c.query(sql, params); return rows as T[]; } finally { await c.end(); }
}

/** Sıra üzerinden tam bir maç: N v N gerçek istemci. */
async function queueMatch(name: string, mode: QueueMode, teamSize: TeamSize, opts: { cond?: NetCondition; partyOf2?: boolean; dropAt?: { clientIdx: number; afterSec: number; reconnect: boolean } } = {}): Promise<void> {
  const t0 = Date.now();
  const n = mode === 'ffa' ? 6 : teamSize * 2;
  let proxy: LatencyProxy | null = null;
  if (opts.cond) { proxy = new LatencyProxy(PORT, opts.cond); await proxy.listen(); }
  const url = proxy ? `http://127.0.0.1:${proxy.port}` : BASE;
  const clients = Array.from({ length: n }, (_, i) => new TestClient(url, 1000 + i * 17 + userCounter));
  const details: Record<string, unknown> = { mode, teamSize, players: n, condition: opts.cond ?? 'yerel' };
  let stop: () => void = () => undefined;
  try {
    for (const c of clients) await c.register();
    for (const c of clients) await c.connectHub();
    // Parti testi: ilk iki istemci arkadaş olup parti kurar
    if (opts.partyOf2) {
      await clients[0]!.api.post('/friends/request', { username: clients[1]!.name });
      await clients[1]!.api.post('/friends/respond', { userId: clients[0]!.userId, accept: true });
      const invited = new Promise<string>((res) => clients[1]!.hub.events.on('invite', (i) => res(i.partyId!)));
      clients[0]!.hub.partyInvite(clients[1]!.userId);
      const pid = await Promise.race([invited, sleep(5000).then(() => '')]);
      if (!pid) throw new Error('parti daveti gelmedi');
      const joined = new Promise<void>((res) => clients[0]!.hub.events.on('party', (p) => { if (p && p.members.length === 2) res(); }));
      clients[1]!.hub.partyAccept(pid);
      await Promise.race([joined, sleep(5000)]);
      details.party = [clients[0]!.name, clients[1]!.name];
    }
    const found: Promise<void>[] = clients.map((c, i) => new Promise<void>((res, rej) => {
      c.hub.events.on('matchFound', async (m) => {
        try { const room = await c.hub.consume(m.reservation); c.attachRoom(room, CHARACTERS[(i * 5 + userCounter) % 12]!.id); res(); } catch (e) { rej(e); }
      });
    }));
    const errors: string[] = [];
    for (const c of clients) c.hub.events.on('error', (e) => errors.push(`${c.name}: ${e.text}`));
    for (let i = 0; i < clients.length; i++) {
      if (opts.partyOf2 && i === 1) continue; // parti lideri sıraya girer
      clients[i]!.hub.queue({ mode, teamSize });
    }
    stop = runLoop(clients);
    await Promise.race([Promise.all(found), sleep(30000).then(() => { throw new Error(`maç bulunamadı (${errors.join('; ')})`); })]);
    details.matchFoundSec = +((Date.now() - t0) / 1000).toFixed(1);
    await waitFor(() => clients.every((c) => c.welcomeCount > 0), 40000, 'karşılama (seçim bitti)');
    details.matchStartSec = +((Date.now() - t0) / 1000).toFixed(1);
    if (opts.partyOf2) {
      const l = clients[0]!.lobby!;
      const t0i = l.seats.find((s) => s.userId === clients[0]!.userId)!.team, t1i = l.seats.find((s) => s.userId === clients[1]!.userId)!.team;
      details.partySameTeam = t0i === t1i;
      if (t0i !== t1i) throw new Error('parti üyeleri farklı takımlara düştü');
    }
    // Kopma / yeniden bağlanma
    if (opts.dropAt) {
      await sleep(opts.dropAt.afterSec * 1000);
      const c = clients[opts.dropAt.clientIdx]!;
      const token = c.room!.reconnectionToken;
      const before = c.welcomeCount;
      log(`${name}: ${c.name} bağlantısı koparılıyor (reconnect=${opts.dropAt.reconnect})`);
      // WebSocket'i istemci tarafında zorla kapat (kablo çekilmesi gibi, onay olmadan)
      (c.room as unknown as { connection: { transport: { ws: { close: (code: number) => void } } } }).connection.transport.ws.close(4999);
      await sleep(3000);
      if (opts.dropAt.reconnect) {
        const room = await new Client(url.replace('http', 'ws')).reconnect(token);
        c.session?.predictor.dispose();
        c.attachRoom(room, 'rai');
        await waitFor(() => c.welcomeCount > 0 && c.snapshots > 10, 10000, 'yeniden bağlanma sonrası karşılama');
        details.reconnected = true;
        details.reconnectWelcome = c.welcomeCount > before || c.welcomeCount > 0;
      } else {
        c.session = null; // geri dönmeyecek
        details.abandonedBy = c.name;
      }
    }
    await waitFor(() => clients.every((c) => c.result || (opts.dropAt && !opts.dropAt.reconnect && c === clients[opts.dropAt.clientIdx])), 6 * 60_000, 'maç sonucu');
    const res = clients.find((c) => c.result)!.result!.result;
    details.durationSec = +((Date.now() - t0) / 1000).toFixed(1);
    details.score = res.score; details.winner = res.winner; details.rounds = res.rounds.length;
    details.events = { elims: res.players.reduce((s, p) => s + p.stats.eliminations, 0), throws: res.players.reduce((s, p) => s + p.stats.throws, 0), catches: res.players.reduce((s, p) => s + p.stats.catches, 0), hits: res.players.reduce((s, p) => s + p.stats.hits, 0) };
    // Tüm istemciler aynı sonucu almalı
    const sig = (r: MatchResult) => JSON.stringify([r.matchId, r.score, r.winner]);
    for (const c of clients) if (c.result && sig(c.result.result) !== sig(res)) throw new Error('istemciler farklı sonuç aldı');
    // Sunucu kaydı ile karşılaştır
    await sleep(1500);
    const rows = await dbq('SELECT * FROM matches WHERE id = ?', [res.matchId]);
    if (!rows.length) throw new Error('maç veritabanına yazılmadı');
    const m = rows[0];
    const dbScore = typeof m.score === 'string' ? JSON.parse(m.score) : m.score;
    if (JSON.stringify(dbScore) !== JSON.stringify(res.score) || m.winner_team !== res.winner) throw new Error(`DB sonucu uyuşmuyor: ${JSON.stringify(dbScore)} vs ${JSON.stringify(res.score)}`);
    const mps = await dbq('SELECT user_id, team, won, left_early, mmr_before, mmr_after, xp_gain FROM match_players WHERE match_id = ?', [res.matchId]);
    details.dbPlayers = mps.length;
    details.humanPlayers = mps.filter((x) => x.user_id).length;
    if (mode === 'ranked') {
      const withMmr = mps.filter((x) => x.user_id && x.mmr_after !== null);
      details.mmrChanges = withMmr.map((x) => x.mmr_after - x.mmr_before);
      if (withMmr.length !== mps.filter((x) => x.user_id).length) throw new Error('dereceli maçta MMR güncellenmedi');
      const winners = withMmr.filter((x) => x.won && !x.left_early), losers = withMmr.filter((x) => !x.won);
      if (winners.some((x) => x.mmr_after <= x.mmr_before) || losers.some((x) => x.mmr_after >= x.mmr_before)) throw new Error('MMR yönü yanlış');
    }
    if (opts.dropAt && !opts.dropAt.reconnect) {
      const ab = clients[opts.dropAt.clientIdx]!;
      const row = mps.find((x) => x.user_id === ab.userId);
      details.abandonLeftEarly = row?.left_early === 1;
      if (row?.left_early !== 1) throw new Error('terk eden oyuncu left_early olarak işaretlenmedi');
      const pen = await dbq(`SELECT * FROM sanctions WHERE user_id = ? AND type = 'leave_penalty'`, [ab.userId]);
      details.leavePenalty = pen.length > 0;
      if (mode === 'ranked' && !pen.length) throw new Error('terk cezası uygulanmadı');
    }
    // Replay dosyası gerçek kayıt mı?
    if (m.replay_path && existsSync(m.replay_path)) {
      const rep = JSON.parse(gunzipSync(readFileSync(m.replay_path)).toString());
      details.replayFrames = rep.frames.length;
      details.replayInputs = rep.inputs.length;
      const lastFrame = rep.frames[rep.frames.length - 1];
      details.replayFinalScore = lastFrame[4];
    }
    // Ağ istatistikleri
    const st = clients.filter((c) => c.session).map((c) => c.session!.stats());
    const rtts = clients.flatMap((c) => c.rttSamples);
    details.net = {
      avgRttMs: rtts.length ? Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length) : null,
      reconciles: st.map((s) => s.reconciles), corrections: st.map((s) => s.corrections), teleports: st.map((s) => s.teleports), avgPredErrorM: st.map((s) => s.avgErrorM), maxPredErrorM: Math.max(...st.map((s) => s.maxErrorM)),
      avgSnapshotsPerSec: Math.round(st.reduce((a, s) => a + s.snapshotsPerSec, 0) / Math.max(1, st.length)),
      interpDelayTicks: st.map((s) => s.interpDelayTicks),
      snapshotsReceived: clients.map((c) => c.snapshots),
      botInputs: clients.map((c) => c.bot.stats),
    };
    if (proxy) details.proxy = proxy.stats;
    outcomes.push({ name, ok: true, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details });
    log(`✓ ${name}`, JSON.stringify({ score: res.score, dur: details.durationSec, net: details.net }));
  } catch (e) {
    outcomes.push({ name, ok: false, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details, error: (e as Error).message });
    log(`✗ ${name}: ${(e as Error).message}`);
  } finally {
    stop();
    for (const c of clients) await c.close();
    if (proxy) await proxy.close();
  }
}

/** Özel oda: kodla katılım, oda sahibi ayarları, bot ekleme, izleyici. */
async function customRoomTest(): Promise<void> {
  const name = 'özel oda (kod + bot + izleyici)';
  const t0 = Date.now();
  const details: Record<string, unknown> = {};
  const host = new TestClient(BASE, 5), guest = new TestClient(BASE, 6), spec = new TestClient(BASE, 7);
  let stop: () => void = () => undefined;
  try {
    for (const c of [host, guest, spec]) await c.register();
    const created = await host.api.post<{ roomId: string; code: string; reservation: unknown }>('/rooms', { kind: 'custom', teamSize: 2 });
    details.code = created.code;
    const hroom = await host.hub.consume(created.reservation);
    host.attachRoom(hroom, 'goran');
    const look = await guest.api.get<{ roomId: string }>(`/rooms/code/${created.code}`);
    guest.attachRoom(await guest.hub.joinMatch(look.roomId, {}), 'yuki');
    stop = runLoop([host, guest, spec]);
    await waitFor(() => !!host.lobby && !!guest.lobby && guest.lobby.you >= 0 && host.lobby.seats.filter((s) => s.userId).length === 2, 8000, 'iki oyuncu lobide');
    host.session!.send(MsgC.Configure, { roundsToWin: 1, roundTimeSec: 60, arenaId: 'neon_tokyo' });
    // Konuğu karşı takıma al
    const gseat = guest.lobby!.seats[guest.lobby!.you]!;
    if (gseat.team === host.lobby!.seats[host.lobby!.you]!.team) guest.session!.send(MsgC.SwitchTeam, { team: 1 - gseat.team });
    // Takım değişikliği sunucuda işlenmeden bot eklenirse koltuk yarışı olur — önce değişikliği bekle
    await waitFor(() => { const h = host.lobby!, g = guest.lobby!; return g.you >= 0 && h.you >= 0 && g.seats[g.you]!.team !== h.seats[h.you]!.team; }, 5000, 'konuk karşı takımda');
    host.session!.send(MsgC.AddBot, { team: 0, level: 'normal' });
    host.session!.send(MsgC.AddBot, { team: 1, level: 'hard' });
    await waitFor(() => host.lobby!.seats.filter((s) => s.isBot).length === 2 && host.lobby!.config?.roundsToWin === 1, 5000, 'bot + ayar');
    details.seats = host.lobby!.seats.map((s) => ({ team: s.team, bot: s.isBot, name: s.name, ch: s.characterId }));
    // İzleyici olarak katıl (özel odada izin var)
    spec.attachRoom(await spec.hub.joinMatch(look.roomId, { spectate: true }), 'rai');
    host.session!.send(MsgC.StartMatch, {});
    await waitFor(() => host.welcomeCount > 0 && guest.welcomeCount > 0 && spec.welcomeCount > 0, 10000, 'maç başladı');
    details.spectatorWelcome = spec.session!.welcome?.spectator;
    await waitFor(() => !!host.result && !!guest.result, 4 * 60_000, 'özel maç sonucu');
    details.score = host.result!.result.score;
    details.spectatorSnapshots = spec.snapshots;
    if (spec.snapshots < 50) throw new Error('izleyici anlık görüntü almadı');
    // Özel maçlar ödül/MMR vermez
    const mp = await dbq('SELECT xp_gain, mmr_after FROM match_players WHERE match_id = ? AND user_id IS NOT NULL', [host.result!.result.matchId]);
    details.noRewards = mp.every((x) => x.xp_gain === 0 && x.mmr_after === null);
    // Rövanş: lobiye dönüş
    host.session!.send(MsgC.Rematch, {});
    await waitFor(() => host.lobby?.stage === 'select', 5000, 'rövanş lobisi');
    details.rematchLobby = true;
    outcomes.push({ name, ok: true, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details });
    log(`✓ ${name}`, JSON.stringify(details.score));
  } catch (e) {
    outcomes.push({ name, ok: false, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details, error: (e as Error).message });
    log(`✗ ${name}: ${(e as Error).message}`);
  } finally { stop(); for (const c of [host, guest, spec]) await c.close(); }
}

/** Kötü niyetli istemci: bozuk/sel girdileri sunucuyu bozmamalı. */
async function abuseTest(): Promise<void> {
  const name = 'kötü niyetli istemci (bozuk girdi, sel, bilinmeyen mesaj)';
  const t0 = Date.now();
  const details: Record<string, unknown> = {};
  const a = new TestClient(BASE, 9);
  let stop: () => void = () => undefined;
  try {
    await a.register();
    const created = await a.api.post<{ roomId: string; reservation: unknown }>('/rooms', { kind: 'bots', teamSize: 1, botLevel: 'easy' });
    const room = await a.hub.consume(created.reservation);
    a.attachRoom(room, 'kaen');
    stop = runLoop([a]);
    await waitFor(() => !!a.lobby, 5000, 'lobi');
    room.send(MsgC.StartMatch, {});
    await waitFor(() => a.welcomeCount > 0, 8000, 'maç başladı');
    // Bozuk girdiler
    const junk: unknown[] = [null, 'x', [1, 2], [NaN, 1, 1, 1, 1, 1, 1, 1], [1e12, 0, 999, 999, 99999999, 9999, -1, 999], { a: 1 }, Array(5000).fill(1)];
    for (let i = 0; i < 400; i++) room.send(MsgC.Input, junk[i % junk.length]);
    for (let i = 0; i < 50; i++) room.send('zz_unknown', { x: i });
    room.send(MsgC.Configure, { teamSize: 5 }); // oda sahibi değil / maç sırasında: yok sayılmalı
    room.send(MsgC.Chat, { text: 'a'.repeat(5000) });
    await sleep(2000);
    const h = await fetch(`${BASE}/api/health`);
    details.serverAlive = h.ok;
    details.stillConnected = a.closedCode === null;
    details.snapshotsAfterAbuse = a.snapshots;
    const adm = await adminApi();
    const live = await adm.call('GET', '/matches/live');
    const mine = live.find((x: { players?: { userId?: number }[] }) => x.players?.some((p) => p.userId === a.userId));
    details.violationsCounted = mine?.players?.find((p: { userId?: number }) => p.userId === a.userId)?.violations ?? null;
    if (!h.ok) throw new Error('sunucu çöktü');
    if (!(details.violationsCounted as number > 0)) throw new Error('ihlaller sayılmadı');
    outcomes.push({ name, ok: true, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details });
    log(`✓ ${name}`, JSON.stringify(details));
  } catch (e) {
    outcomes.push({ name, ok: false, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details, error: (e as Error).message });
    log(`✗ ${name}: ${(e as Error).message}`);
  } finally { stop(); await a.close(); }
}

/** REST güvenlik denetimleri: yetkisiz erişim, CSRF, SQL enjeksiyon denemesi, hız sınırı. */
async function securityTest(): Promise<void> {
  const name = 'REST güvenliği (yetki, CSRF, enjeksiyon, doğrulama)';
  const t0 = Date.now();
  const details: Record<string, unknown> = {};
  try {
    const c = new TestClient();
    await c.register();
    const r1 = await fetch(`${BASE}/api/me`);
    details.noTokenStatus = r1.status;
    const r2 = await fetch(`${BASE}/api/admin/dashboard`, { headers: { authorization: `Bearer ${c.api.accessToken}` } });
    details.playerToAdmin = r2.status;
    const login = await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: ADMIN.user, password: ADMIN.pass }) });
    const cookies = (login.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; ');
    const r3 = await fetch(`${BASE}/api/admin/settings/motd`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: cookies }, body: JSON.stringify({ value: 'x' }) });
    details.adminWithoutCsrf = r3.status;
    const r4 = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: "' OR 1=1 --", password: 'x' }) });
    details.sqlInjectionLogin = r4.status;
    const r5 = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'a', password: '1' }) });
    details.weakRegister = r5.status;
    const r6 = await fetch(`${BASE}/api/profile/1%20OR%201=1`);
    details.badProfileId = r6.status;
    const tampered = c.api.accessToken!.replace(/\.[^.]+$/, '.AAAA');
    const r7 = await fetch(`${BASE}/api/me`, { headers: { authorization: `Bearer ${tampered}` } });
    details.tamperedToken = r7.status;
    // Refresh rotasyonu + yeniden kullanım tespiti
    const tok = c.api.tokens.get()!;
    const a1 = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: tok.refreshToken }) });
    const a2 = await fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: tok.refreshToken }) });
    details.refreshRotate = a1.status; details.refreshReuse = a2.status;
    const ok = r1.status === 401 && r2.status === 401 && r3.status === 403 && r4.status === 401 && r5.status === 400 && r6.status === 400 && r7.status === 401 && a1.status === 200 && a2.status === 401;
    outcomes.push({ name, ok, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details, error: ok ? undefined : 'beklenmeyen durum kodu' });
    log(`${ok ? '✓' : '✗'} ${name}`, JSON.stringify(details));
    await c.close();
  } catch (e) {
    outcomes.push({ name, ok: false, durationSec: +((Date.now() - t0) / 1000).toFixed(1), details, error: (e as Error).message });
  }
}

// ─────────────────────────────── Ana akış ───────────────────────────────
async function main(): Promise<void> {
  const only = process.argv.slice(2);
  const want = (n: string) => !only.length || only.some((o) => n.startsWith(o));
  await resetDb();
  await startServer();
  try {
    const adm = await adminApi();
    // Testler kısa sürsün: tek tur kazanan, 45 sn tur (kurallar sunucuda yapılandırılabilir)
    await adm.call('PUT', '/settings/rules:all', { value: { roundsToWin: 2, roundTimeSec: 45, suddenDeathSec: 20 } });
    await adm.call('PUT', '/settings/matchmaking', { value: { botFillSec: 8, baseWindow: 200, widenPerSec: 50, maxMmrWindow: 800 } });
    if (want('security')) await securityTest();
    for (const ts of [1, 2, 3, 4, 5] as TeamSize[]) if (want(`unranked-${ts}v${ts}`)) await queueMatch(`unranked-${ts}v${ts} (gerçek istemciler)`, 'unranked', ts);
    if (want('ranked-2v2')) await queueMatch('ranked-2v2 (MMR doğrulama)', 'ranked', 2);
    if (want('party')) await queueMatch('party-2v2 (parti aynı takım)', 'unranked', 2, { partyOf2: true });
    if (want('ffa')) await queueMatch('ffa-6 (herkese karşı)', 'ffa', 3);
    if (want('latency')) await queueMatch('latency-1v1 (80±25 ms tek yön, %2 kayıp duraklaması)', 'unranked', 1, { cond: { latencyMs: 80, jitterMs: 25, lossPct: 2 } });
    if (want('highlatency')) await queueMatch('highlatency-2v2 (150±40 ms, %5 kayıp)', 'unranked', 2, { cond: { latencyMs: 150, jitterMs: 40, lossPct: 5 } });
    if (want('reconnect')) await queueMatch('reconnect-2v2 (kopma + yeniden bağlanma)', 'unranked', 2, { dropAt: { clientIdx: 1, afterSec: 12, reconnect: true } });
    if (want('abandon')) await queueMatch('abandon-ranked-1v1 (terk + ceza)', 'ranked', 1, { dropAt: { clientIdx: 0, afterSec: 10, reconnect: false } });
    if (want('custom')) await customRoomTest();
    if (want('abuse')) await abuseTest();
    await adm.call('PUT', '/settings/rules:all', { value: {} });
  } finally {
    server?.kill('SIGTERM');
    await sleep(800);
  }
  mkdirSync(resolve(root, 'tests/reports'), { recursive: true });
  const report = { date: new Date().toISOString(), environment: { cpus: (await import('node:os')).cpus().length, node: process.version }, outcomes };
  writeFileSync(resolve(root, 'tests/reports/net-results.json'), JSON.stringify(report, null, 2));
  const passed = outcomes.filter((o) => o.ok).length;
  log(`SONUÇ: ${passed}/${outcomes.length} geçti`);
  for (const o of outcomes) log(`${o.ok ? 'GEÇTİ ' : 'KALDI '} ${o.name} (${o.durationSec}s)${o.error ? ' — ' + o.error : ''}`);
  if (passed !== outcomes.length) writeFileSync(resolve(root, 'tests/reports/net-server.log'), serverLog);
  process.exit(passed === outcomes.length ? 0 : 1);
}

main().catch((e) => { console.error(e); server?.kill('SIGTERM'); writeFileSync(resolve(root, 'tests/reports/net-server.log'), serverLog); process.exit(1); });
