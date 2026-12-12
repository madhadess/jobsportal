import { Router, type Request } from 'express';
import { randomBytes } from 'node:crypto';
import { matchMaker } from '@colyseus/core';
import { ABILITY_MAP, CHARACTERS, COMPETITIVE_ARENAS, COSMETICS, COSMETIC_MAP, seasonSoftReset, type AbilityDef, type TeamSize } from '@yt/shared';
import { config } from '../config';
import { exec, one, query, tx, json, parseJson, type Row } from '../db/pool';
import { login, revokeSession, revokeAllSessions, getUser, isStaff, type Role } from '../services/accounts';
import { requireAdmin, cookie, parseCookies, clientIp, rateLimit, type AuthedRequest } from './http';
import { str, int, oneOf, bool, ValidationError } from '../security/validate';
import { metrics } from '../monitoring/metrics';
import { onlineCount } from '../services/social';
import { settings, putSetting, putArena, reloadBalance, baseAbility } from '../services/settings';
import { invalidateShopCache } from '../services/shop';
import { currentSeason, invalidateSeasonCache } from '../services/progression';
import { listTournaments, getTournament, createTournament, setStatus, startTournament, launchMatch } from '../services/tournaments';
import { getHub } from '../rooms/HubRoom';
import type { MatchRoom } from '../rooms/MatchRoom';
import { notifyAll, notifyUser } from '../bus';

const U = (req: Request) => (req as AuthedRequest).user;

async function audit(req: Request, action: string, targetType: string | null, targetId: string | number | null, details?: unknown): Promise<void> {
  await exec('INSERT INTO audit_logs (admin_id, action, target_type, target_id, details, ip) VALUES (?, ?, ?, ?, ?, ?)',
    [U(req).id, action, targetType, targetId === null ? null : String(targetId), details === undefined ? null : json(details), clientIp(req)]);
}

const BALANCE_FIELDS: Record<string, [number, number]> = {
  cooldownSec: [0, 300], energyCost: [0, 100], hpCost: [0, 100], castTicks: [0, 240], recoveryTicks: [0, 240], activeTicks: [0, 1800],
  damage: [0, 200], radius: [0, 30], range: [0, 60], moveMulWhileCasting: [0, 2],
};

export function adminRouter(): Router {
  const r = Router();
  const mod = requireAdmin('moderator'), adm = requireAdmin('admin'), sup = requireAdmin('superadmin');

  // ── Oturum ──
  r.post('/auth/login', rateLimit('adminlogin', 6, 5 * 60_000), async (req, res) => {
    const s = await login(str(req.body?.login, 'Kullanıcı adı', { max: 190 }), str(req.body?.password, 'Parola', { max: 128 }), 'admin', { ip: clientIp(req), ua: String(req.headers['user-agent'] ?? ''), client: 'admin' });
    const csrf = randomBytes(24).toString('base64url');
    res.setHeader('Set-Cookie', [
      cookie('yt_admin', s.accessToken, { httpOnly: true, maxAgeSec: config.adminTtlSec, path: '/' }),
      cookie('yt_admin_r', s.refreshToken, { httpOnly: true, maxAgeSec: config.adminTtlSec, path: '/api/admin/auth' }),
      cookie('yt_csrf', csrf, { httpOnly: false, maxAgeSec: config.adminTtlSec, path: '/' }),
    ]);
    await exec('INSERT INTO audit_logs (admin_id, action, ip) VALUES (?, ?, ?)', [s.user.id, 'login', clientIp(req)]);
    res.json({ user: s.user, csrf, expiresIn: s.expiresIn });
  });
  r.post('/auth/logout', async (req, res) => {
    const c = parseCookies(req.headers.cookie);
    if (c.yt_admin_r) await revokeSession(c.yt_admin_r);
    res.setHeader('Set-Cookie', ['yt_admin', 'yt_csrf'].map((n) => cookie(n, '', { httpOnly: n !== 'yt_csrf', maxAgeSec: 0 })).concat(cookie('yt_admin_r', '', { httpOnly: true, maxAgeSec: 0, path: '/api/admin/auth' })));
    res.json({ ok: true });
  });
  r.get('/me', mod, async (req, res) => res.json({ id: U(req).id, username: U(req).username, role: U(req).role, csrf: parseCookies(req.headers.cookie).yt_csrf }));

  // ── Gösterge paneli ──
  r.get('/dashboard', mod, async (_req, res) => {
    const hub = getHub();
    const totals = await one<Row>(`SELECT (SELECT COUNT(*) FROM users WHERE is_guest = 0) AS users, (SELECT COUNT(*) FROM users WHERE is_guest = 1) AS guests,
      (SELECT COUNT(*) FROM matches WHERE started_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)) AS matches24h,
      (SELECT COUNT(*) FROM error_logs WHERE created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)) AS errors24h,
      (SELECT COUNT(*) FROM reports WHERE status = 'open') AS openReports,
      (SELECT COUNT(*) FROM users WHERE created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)) AS newUsers24h`);
    const perHour = await query<Row>(`SELECT DATE_FORMAT(started_at, '%Y-%m-%d %H:00') AS h, COUNT(*) AS n FROM matches WHERE started_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 24 HOUR) GROUP BY h ORDER BY h`);
    const charPick = await query<Row>(`SELECT character_id, COUNT(*) AS picks, SUM(won) AS wins FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE m.started_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY) AND mp.is_bot = 0 GROUP BY character_id`);
    res.json({ metrics: metrics.snapshot(await onlineCount()), totals, hub: hub?.summary() ?? null, matchesPerHour: perHour, characterStats: charPick, maintenance: settings().maintenance });
  });
  r.get('/metrics', mod, async (_req, res) => res.json(metrics.snapshot(await onlineCount())));

  // ── Kullanıcılar ──
  r.get('/users', mod, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 64).replace(/[%_\\]/g, '') : '';
    const page = int(req.query.page, 'page', 0, 100000, 0);
    const where = q ? 'WHERE (username_lc LIKE ? OR email LIKE ? OR id = ?)' : '';
    const params = q ? [`%${q.toLocaleLowerCase('tr')}%`, `%${q.toLowerCase()}%`, Number(q) || 0] : [];
    const rows = await query<Row>(`SELECT id, username, email, role, is_guest, level, coins, created_at, last_login_at, last_ip, banned_until, muted_until, queue_ban_until FROM users ${where} ORDER BY id DESC LIMIT 50 OFFSET ?`, [...params, page * 50]);
    const total = await one<Row>(`SELECT COUNT(*) AS n FROM users ${where}`, params);
    res.json({ rows, total: total?.n ?? 0, page });
  });
  r.get('/users/:id', mod, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const u = await getUser(id);
    if (!u) { res.status(404).json({ error: 'Bulunamadı' }); return; }
    const [sanctions, sessions, reports, tx, stats, matches] = await Promise.all([
      query<Row>('SELECT * FROM sanctions WHERE user_id = ? ORDER BY starts_at DESC LIMIT 50', [id]),
      query<Row>('SELECT LEFT(id, 12) AS id, kind, created_at, last_used_at, expires_at, ip, user_agent, client, revoked FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20', [id]),
      query<Row>('SELECT * FROM reports WHERE target_id = ? OR reporter_id = ? ORDER BY created_at DESC LIMIT 50', [id, id]),
      query<Row>('SELECT * FROM economy_tx WHERE user_id = ? ORDER BY id DESC LIMIT 50', [id]),
      one<Row>('SELECT * FROM player_stats WHERE user_id = ?', [id]),
      query<Row>('SELECT m.id, m.kind, m.team_size, m.arena_id, m.ended_at, mp.won, mp.character_id, mp.left_early, mp.afk FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE mp.user_id = ? ORDER BY m.started_at DESC LIMIT 30', [id]),
    ]);
    const { pass_hash: _ph, ...safe } = u;
    res.json({ user: safe, sanctions, sessions, reports, transactions: tx, stats, matches });
  });
  r.post('/users/:id/role', sup, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const role = oneOf(req.body?.role, 'role', ['player', 'moderator', 'admin', 'superadmin'] as const) as Role;
    if (id === U(req).id) throw new ValidationError('Kendi rolünü değiştiremezsin');
    await exec('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    await revokeAllSessions(id);
    await audit(req, 'user.role', 'user', id, { role });
    res.json({ ok: true });
  });
  r.post('/users/:id/sanction', mod, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const type = oneOf(req.body?.type, 'type', ['warn', 'mute', 'queue_ban', 'ban'] as const);
    const minutes = int(req.body?.minutes, 'minutes', 0, 60 * 24 * 3650, 0);
    const reason = str(req.body?.reason, 'Gerekçe', { min: 3, max: 255 });
    const target = await getUser(id);
    if (!target) { res.status(404).json({ error: 'Bulunamadı' }); return; }
    if (isStaff(target.role) && U(req).role !== 'superadmin') throw new ValidationError('Yetkililere yalnızca süper yönetici yaptırım uygulayabilir');
    if (U(req).role === 'moderator' && (minutes === 0 || minutes > 7 * 24 * 60) && type === 'ban') throw new ValidationError('Moderatörler en fazla 7 günlük yasak verebilir');
    await tx(async (c) => {
      await exec('INSERT INTO sanctions (user_id, type, reason, ends_at, created_by) VALUES (?, ?, ?, IF(? = 0, NULL, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)), ?)', [id, type, reason, minutes, minutes, U(req).id], c);
      const until = minutes === 0 ? '2099-12-31 00:00:00' : null;
      if (type === 'ban') await exec('UPDATE users SET banned_until = COALESCE(?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)), ban_reason = ? WHERE id = ?', [until, minutes, reason, id], c);
      if (type === 'mute') await exec('UPDATE users SET muted_until = COALESCE(?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)) WHERE id = ?', [until, minutes, id], c);
      if (type === 'queue_ban') await exec('UPDATE users SET queue_ban_until = COALESCE(?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)) WHERE id = ?', [until, minutes, id], c);
    });
    if (type === 'ban') { await revokeAllSessions(id); getHub()?.kickUser(id, `Hesabın askıya alındı: ${reason}`); }
    else notifyUser(id, 'nt', { kind: 'sanction', text: type === 'warn' ? `Uyarı: ${reason}` : `Yaptırım (${type}): ${reason}` });
    await audit(req, `user.sanction.${type}`, 'user', id, { minutes, reason });
    res.json({ ok: true });
  });
  r.post('/sanctions/:id/revoke', mod, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const s = await one<Row>('SELECT * FROM sanctions WHERE id = ?', [id]);
    if (!s) { res.status(404).json({ error: 'Bulunamadı' }); return; }
    await exec('UPDATE sanctions SET revoked = 1 WHERE id = ?', [id]);
    if (s.type === 'ban') await exec('UPDATE users SET banned_until = NULL, ban_reason = NULL WHERE id = ?', [s.user_id]);
    if (s.type === 'mute') await exec('UPDATE users SET muted_until = NULL WHERE id = ?', [s.user_id]);
    if (s.type === 'queue_ban' || s.type === 'leave_penalty') await exec('UPDATE users SET queue_ban_until = NULL WHERE id = ?', [s.user_id]);
    await audit(req, 'sanction.revoke', 'sanction', id, { userId: s.user_id, type: s.type });
    res.json({ ok: true });
  });
  r.post('/users/:id/sessions/revoke', mod, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    await revokeAllSessions(id);
    getHub()?.kickUser(id, 'Oturumların bir yönetici tarafından kapatıldı');
    await audit(req, 'user.sessions.revoke', 'user', id);
    res.json({ ok: true });
  });
  r.post('/users/:id/coins', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const delta = int(req.body?.delta, 'delta', -1_000_000, 1_000_000);
    const reason = str(req.body?.reason, 'Gerekçe', { min: 3, max: 32 });
    const bal = await tx(async (c) => {
      const u = await one<Row>('SELECT coins FROM users WHERE id = ? FOR UPDATE', [id], c);
      if (!u) throw new ValidationError('Kullanıcı yok');
      const nb = Math.max(0, u.coins + delta);
      await exec('UPDATE users SET coins = ? WHERE id = ?', [nb, id], c);
      await exec('INSERT INTO economy_tx (user_id, delta, balance, reason, ref) VALUES (?, ?, ?, ?, ?)', [id, nb - u.coins, nb, 'admin', reason], c);
      return nb;
    });
    await audit(req, 'user.coins', 'user', id, { delta, reason });
    res.json({ coins: bal });
  });
  r.post('/users/:id/grant', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const cid = str(req.body?.cosmeticId, 'Kozmetik', { max: 48 });
    if (!COSMETIC_MAP[cid]) throw new ValidationError('Kozmetik yok');
    await exec('INSERT IGNORE INTO inventory (user_id, cosmetic_id, source) VALUES (?, ?, ?)', [id, cid, 'admin']);
    await audit(req, 'user.grant', 'user', id, { cosmeticId: cid });
    res.json({ ok: true });
  });

  // ── Canlı maçlar / sunucular ──
  r.get('/matches/live', mod, async (_req, res) => {
    const rooms = await matchMaker.query({ name: 'match' });
    const out = rooms.map((x) => {
      const local = matchMaker.getLocalRoomById(x.roomId) as MatchRoom | undefined;
      return local ? local.adminSummary() : { roomId: x.roomId, metadata: x.metadata, clients: x.clients, remote: true };
    });
    res.json(out);
  });
  r.post('/matches/:roomId/abort', adm, async (req, res) => {
    const roomId = str(req.params.roomId, 'roomId', { max: 64 });
    const reason = str(req.body?.reason, 'Gerekçe', { min: 3, max: 200 });
    const local = matchMaker.getLocalRoomById(roomId) as MatchRoom | undefined;
    if (local) local.adminAbort(reason);
    else await matchMaker.remoteRoomCall(roomId, 'adminAbort', [reason]);
    await audit(req, 'match.abort', 'room', roomId, { reason });
    res.json({ ok: true });
  });
  r.get('/matches', mod, async (req, res) => {
    const page = int(req.query.page, 'page', 0, 100000, 0);
    const rows = await query<Row>('SELECT id, kind, team_size, arena_id, region, started_at, ended_at, duration_sec, winner_team, score, status, replay_path IS NOT NULL AS has_replay FROM matches ORDER BY started_at DESC LIMIT 50 OFFSET ?', [page * 50]);
    res.json(rows.map((x) => ({ ...x, score: parseJson(x.score, []) })));
  });
  r.get('/matches/:id/log', mod, async (req, res) => {
    const m = await one<Row>('SELECT log FROM match_logs WHERE match_id = ?', [str(req.params.id, 'id', { max: 36 })]);
    res.type('text/plain').send(m?.log ?? '');
  });
  r.get('/servers', mod, async (_req, res) => {
    res.json({ self: { region: config.region, version: config.version, metrics: metrics.snapshot(await onlineCount()) }, nodes: await query<Row>('SELECT * FROM server_nodes ORDER BY last_seen DESC') });
  });

  // ── Denge (karakter/yetenek ayarı) ──
  r.get('/balance', mod, async (_req, res) => {
    const overrides = await query<Row>('SELECT target, data, active, updated_by, updated_at FROM balance_overrides');
    res.json({
      characters: CHARACTERS.map((c) => ({ id: c.id, name: c.name, role: c.role, stats: c.stats, passive: c.passive, abilities: c.abilities.map((a) => ({ ...a, base: baseAbility(a.id) })) })),
      overrides: overrides.map((o) => ({ ...o, data: parseJson(o.data, {}) })), editable: BALANCE_FIELDS,
    });
  });
  r.put('/balance/:abilityId', adm, async (req, res) => {
    const id = str(req.params.abilityId, 'Yetenek', { max: 48 });
    if (!ABILITY_MAP[id]) throw new ValidationError('Yetenek bulunamadı');
    const data: Partial<AbilityDef> = {};
    for (const [k, [lo, hi]] of Object.entries(BALANCE_FIELDS)) {
      const v = req.body?.[k];
      if (v === undefined || v === null || v === '') continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) throw new ValidationError(`${k} ${lo}-${hi} aralığında olmalı`, k);
      (data as Record<string, number>)[k] = n;
    }
    await exec('INSERT INTO balance_overrides (target, data, active, updated_by) VALUES (?, ?, 1, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), active = 1, updated_by = VALUES(updated_by)', [id, json(data), U(req).id]);
    const n = await reloadBalance();
    await audit(req, 'balance.update', 'ability', id, data);
    res.json({ ok: true, activeOverrides: n, note: 'Yeni değerler bundan sonra başlayan maçlarda geçerlidir.' });
  });
  r.delete('/balance/:abilityId', adm, async (req, res) => {
    const id = str(req.params.abilityId, 'Yetenek', { max: 48 });
    await exec('DELETE FROM balance_overrides WHERE target = ?', [id]);
    await reloadBalance();
    await audit(req, 'balance.reset', 'ability', id);
    res.json({ ok: true });
  });

  // ── Arenalar ──
  r.get('/arenas', mod, (_req, res) => res.json(COMPETITIVE_ARENAS.map((a) => ({ id: a, ...settings().arenas[a] }))));
  r.put('/arenas/:id', adm, async (req, res) => {
    const id = oneOf(req.params.id, 'arena', COMPETITIVE_ARENAS);
    const c = { enabled: bool(req.body?.enabled, true), inRanked: bool(req.body?.inRanked, true), weight: int(req.body?.weight, 'weight', 0, 1000, 100) };
    await putArena(id, c);
    await audit(req, 'arena.update', 'arena', id, c);
    res.json({ ok: true });
  });

  // ── Turnuvalar ──
  r.get('/tournaments', mod, async (_req, res) => res.json(await listTournaments(true)));
  r.get('/tournaments/:id', mod, async (req, res) => res.json(await getTournament(int(req.params.id, 'id', 1, 2 ** 31))));
  r.post('/tournaments', adm, async (req, res) => {
    const id = await createTournament({
      name: str(req.body?.name, 'Ad', { min: 3, max: 80 }), teamSize: int(req.body?.teamSize, 'teamSize', 1, 5) as TeamSize,
      maxTeams: int(req.body?.maxTeams, 'maxTeams', 2, 64, 8), arenaPool: Array.isArray(req.body?.arenaPool) ? req.body.arenaPool : undefined,
      startsAt: typeof req.body?.startsAt === 'string' ? req.body.startsAt.slice(0, 19).replace('T', ' ') : null, adminId: U(req).id,
    });
    await audit(req, 'tournament.create', 'tournament', id, req.body);
    res.status(201).json({ id });
  });
  r.post('/tournaments/:id/status', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    const st = oneOf(req.body?.status, 'status', ['draft', 'registration', 'cancelled'] as const);
    await setStatus(id, st);
    await audit(req, 'tournament.status', 'tournament', id, { status: st });
    res.json({ ok: true });
  });
  r.post('/tournaments/:id/start', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    const b = await startTournament(id);
    await audit(req, 'tournament.start', 'tournament', id);
    res.json(b);
  });
  r.post('/tournaments/:id/launch', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    const key = str(req.body?.key, 'key', { max: 16, pattern: /^r\d+m\d+$/ });
    const out = await launchMatch(id, key);
    await audit(req, 'tournament.launch', 'tournament', id, { key, roomId: out.roomId });
    res.json(out);
  });

  // ── Sezonlar ──
  r.get('/seasons', mod, async (_req, res) => res.json(await query<Row>('SELECT * FROM seasons ORDER BY id DESC')));
  r.post('/seasons', sup, async (req, res) => {
    const name = str(req.body?.name, 'Ad', { min: 3, max: 64 });
    const starts = str(req.body?.startsAt, 'Başlangıç', { max: 19, pattern: /^\d{4}-\d{2}-\d{2}/ });
    const ends = str(req.body?.endsAt, 'Bitiş', { max: 19, pattern: /^\d{4}-\d{2}-\d{2}/ });
    const r2 = await exec('INSERT INTO seasons (name, starts_at, ends_at, active) VALUES (?, ?, ?, 0)', [name, starts.replace('T', ' '), ends.replace('T', ' ')]);
    await audit(req, 'season.create', 'season', r2.insertId, { name, starts, ends });
    res.status(201).json({ id: r2.insertId });
  });
  r.post('/seasons/:id/activate', sup, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    const prev = await currentSeason();
    if (prev.id === id) throw new ValidationError('Bu sezon zaten aktif');
    // Yumuşak sıfırlama: önceki sezon MMR'si yeni sezona taşınır (merkeze doğru sıkıştırılır)
    await tx(async (c) => {
      await exec('UPDATE seasons SET active = 0', [], c);
      await exec('UPDATE seasons SET active = 1 WHERE id = ?', [id], c);
      const rows = await query<Row>('SELECT user_id, mode, mmr FROM mmr WHERE season_id = ?', [prev.id], c);
      for (const row of rows) {
        const m = seasonSoftReset(row.mmr);
        await exec('INSERT IGNORE INTO mmr (user_id, mode, season_id, mmr, peak, games, wins, losses) VALUES (?, ?, ?, ?, ?, 0, 0, 0)', [row.user_id, row.mode, id, m, m], c);
      }
    });
    invalidateSeasonCache();
    await audit(req, 'season.activate', 'season', id, { previous: prev.id });
    res.json({ ok: true });
  });

  // ── Kozmetikler / ekonomi ──
  r.get('/cosmetics', mod, async (_req, res) => {
    const cfg = await query<Row>('SELECT * FROM cosmetic_config');
    const owners = await query<Row>('SELECT cosmetic_id, COUNT(*) AS n FROM inventory GROUP BY cosmetic_id');
    res.json(COSMETICS.map((c) => ({ ...c, config: cfg.find((x) => x.cosmetic_id === c.id) ?? null, owners: owners.find((o) => o.cosmetic_id === c.id)?.n ?? 0 })));
  });
  r.put('/cosmetics/:id', adm, async (req, res) => {
    const id = str(req.params.id, 'id', { max: 48 });
    if (!COSMETIC_MAP[id]) throw new ValidationError('Kozmetik yok');
    const price = req.body?.price === null || req.body?.price === undefined ? null : int(req.body.price, 'price', 0, 100000);
    await exec('INSERT INTO cosmetic_config (cosmetic_id, price, enabled, featured) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE price = VALUES(price), enabled = VALUES(enabled), featured = VALUES(featured)',
      [id, price, bool(req.body?.enabled, true) ? 1 : 0, bool(req.body?.featured, false) ? 1 : 0]);
    invalidateShopCache();
    await audit(req, 'cosmetic.update', 'cosmetic', id, req.body);
    res.json({ ok: true });
  });
  r.get('/economy', mod, async (_req, res) => {
    const totals = await one<Row>('SELECT SUM(coins) AS circulating, AVG(coins) AS avgBalance, MAX(coins) AS maxBalance FROM users WHERE is_guest = 0');
    const flows = await query<Row>(`SELECT reason, SUM(delta) AS total, COUNT(*) AS n FROM economy_tx WHERE created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY) GROUP BY reason ORDER BY total DESC`);
    const top = await query<Row>('SELECT id, username, coins FROM users ORDER BY coins DESC LIMIT 20');
    const sales = await query<Row>(`SELECT ref AS cosmetic_id, COUNT(*) AS n, -SUM(delta) AS coins FROM economy_tx WHERE reason = 'purchase' AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY) GROUP BY ref ORDER BY n DESC LIMIT 30`);
    res.json({ totals, flows, top, sales });
  });

  // ── Raporlar ──
  r.get('/reports', mod, async (req, res) => {
    const status = oneOf(req.query.status, 'status', ['open', 'reviewing', 'resolved', 'dismissed'] as const, 'open');
    res.json(await query<Row>(`SELECT r.*, a.username AS reporter_name, t.username AS target_name FROM reports r JOIN users a ON a.id = r.reporter_id JOIN users t ON t.id = r.target_id WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 200`, [status]));
  });
  r.post('/reports/:id', mod, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const status = oneOf(req.body?.status, 'status', ['open', 'reviewing', 'resolved', 'dismissed'] as const);
    const resolution = str(req.body?.resolution, 'Çözüm', { max: 500, optional: true });
    await exec('UPDATE reports SET status = ?, resolution = ?, handled_by = ? WHERE id = ?', [status, resolution || null, U(req).id, id]);
    await audit(req, 'report.update', 'report', id, { status, resolution });
    res.json({ ok: true });
  });

  // ── Duyurular ──
  r.get('/announcements', mod, async (_req, res) => res.json(await query<Row>('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 100')));
  r.post('/announcements', adm, async (req, res) => {
    const a = {
      title: str(req.body?.title, 'Başlık', { min: 2, max: 120 }), body: str(req.body?.body, 'Metin', { min: 2, max: 8000 }),
      kind: oneOf(req.body?.kind, 'kind', ['news', 'patch', 'event', 'maintenance'] as const, 'news'), published: bool(req.body?.published, false), pinned: bool(req.body?.pinned, false),
    };
    const r2 = await exec('INSERT INTO announcements (title, body, kind, published, pinned, author_id) VALUES (?, ?, ?, ?, ?, ?)', [a.title, a.body, a.kind, a.published ? 1 : 0, a.pinned ? 1 : 0, U(req).id]);
    if (a.published) notifyAll('nt', { kind: 'news', text: a.title });
    await audit(req, 'announcement.create', 'announcement', r2.insertId, a);
    res.status(201).json({ id: r2.insertId });
  });
  r.put('/announcements/:id', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    await exec('UPDATE announcements SET title = COALESCE(?, title), body = COALESCE(?, body), published = COALESCE(?, published), pinned = COALESCE(?, pinned) WHERE id = ?',
      [req.body?.title ? str(req.body.title, 'Başlık', { max: 120 }) : null, req.body?.body ? str(req.body.body, 'Metin', { max: 8000 }) : null,
        typeof req.body?.published === 'boolean' ? (req.body.published ? 1 : 0) : null, typeof req.body?.pinned === 'boolean' ? (req.body.pinned ? 1 : 0) : null, id]);
    await audit(req, 'announcement.update', 'announcement', id, req.body);
    res.json({ ok: true });
  });
  r.delete('/announcements/:id', adm, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 31);
    await exec('DELETE FROM announcements WHERE id = ?', [id]);
    await audit(req, 'announcement.delete', 'announcement', id);
    res.json({ ok: true });
  });

  // ── Ayarlar (kurallar, bakım, eşleştirme) ──
  r.get('/settings', mod, (_req, res) => res.json(settings()));
  r.put('/settings/:key', adm, async (req, res) => {
    const key = str(req.params.key, 'key', { max: 48, pattern: /^(rules:(all|ranked|unranked|custom|bots|training|ffa|tournament|parkour)|maintenance|motd|matchmaking)$/ });
    const v = req.body?.value;
    if (key.startsWith('rules:')) {
      if (typeof v !== 'object' || v === null) throw new ValidationError('value nesne olmalı');
      const allowed: Record<string, [number, number]> = { roundsToWin: [1, 7], startHp: [20, 500], roundTimeSec: [30, 600], suddenDeathSec: [10, 300], zoneDps: [0, 50], fallDamage: [0, 100], afkWarnSec: [5, 120], afkKickSec: [10, 300], reconnectGraceSec: [5, 300], maxLagCompMs: [0, 250] };
      for (const [k, val] of Object.entries(v)) {
        const lim = allowed[k];
        if (!lim) throw new ValidationError(`Bilinmeyen kural: ${k}`);
        if (typeof val !== 'number' || val < lim[0] || val > lim[1]) throw new ValidationError(`${k} ${lim[0]}-${lim[1]} aralığında olmalı`);
      }
    } else if (key === 'maintenance') {
      if (typeof v?.enabled !== 'boolean') throw new ValidationError('enabled gerekli');
      if (v.enabled) notifyAll('nt', { kind: 'maintenance', text: String(v.message ?? 'Bakım çalışması') });
    } else if (key === 'motd') {
      if (typeof v !== 'string' || v.length > 300) throw new ValidationError('motd en fazla 300 karakter');
    } else if (key === 'matchmaking') {
      for (const k of Object.keys(v ?? {})) if (!['botFillSec', 'maxMmrWindow', 'baseWindow', 'widenPerSec'].includes(k) || typeof v[k] !== 'number') throw new ValidationError(`Geçersiz alan: ${k}`);
    }
    await putSetting(key, v, U(req).id);
    await audit(req, 'settings.update', 'setting', key, v);
    res.json({ ok: true, settings: settings() });
  });

  // ── Kayıtlar ──
  r.get('/errors', mod, async (req, res) => {
    const source = typeof req.query.source === 'string' && ['server', 'client', 'room'].includes(req.query.source) ? req.query.source : null;
    res.json(await query<Row>(`SELECT * FROM error_logs ${source ? 'WHERE source = ?' : ''} ORDER BY id DESC LIMIT 200`, source ? [source] : []));
  });
  r.get('/audit', adm, async (_req, res) => {
    res.json(await query<Row>('SELECT a.*, u.username AS admin_name FROM audit_logs a LEFT JOIN users u ON u.id = a.admin_id ORDER BY a.id DESC LIMIT 300'));
  });

  return r;
}
