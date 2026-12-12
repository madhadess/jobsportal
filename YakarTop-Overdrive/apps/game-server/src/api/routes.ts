import { Router, type Request } from 'express';
import { existsSync, createReadStream } from 'node:fs';
import { matchMaker } from '@colyseus/core';
import { ARENAS, CHARACTERS, COSMETICS, RANK_TIERS, type TeamSize, type MatchKind, type BotLevel } from '@yt/shared';
import { config } from '../config';
import { query, one, parseJson, type Row } from '../db/pool';
import {
  createUser, login, refreshSession, revokeSession, issueSession, guestName, usernameTaken, emailTaken, upgradeGuest, changePassword,
  publicUser, saveSettings, updateProfile, profileOf, getUser, AuthError,
} from '../services/accounts';
import { passwordProblem } from '../auth/password';
import { str, int, oneOf, usernameProblem, EMAIL_RE, ValidationError } from '../security/validate';
import { requireAuth, optionalAuth, requireRegistered, rateLimit, clientIp, type AuthedRequest } from './http';
import { currentSeason, leaderboard, battlePassState } from '../services/progression';
import { catalog, inventory, buy, equip, unlockPremiumPass, claimTier, BATTLEPASS_PREMIUM_COST } from '../services/shop';
import { friends, requestFriend, respondFriend, removeFriend, blockUser, unblockUser, report, REPORT_REASONS, onlineCount } from '../services/social';
import { settings } from '../services/settings';
import { logError } from '../services/errors';
import { listTournaments, getTournament, registerTeam } from '../services/tournaments';
import { notifyUser } from '../bus';
import { metrics } from '../monitoring/metrics';

const meta = (req: Request) => ({ ip: clientIp(req), ua: String(req.headers['user-agent'] ?? ''), client: req.headers['x-client'] === 'desktop' ? 'desktop' : 'web' });
const U = (req: Request) => (req as AuthedRequest).user;

export function publicRouter(): Router {
  const r = Router();

  // ── Sağlık / bölge / durum ──
  r.get('/health', async (_req, res) => {
    let db = false;
    try { await one('SELECT 1 AS ok'); db = true; } catch { /* */ }
    res.status(db ? 200 : 503).json({ ok: db, db, version: config.version, region: config.region.id, time: Date.now() });
  });
  r.get('/ping', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ t: Date.now(), region: config.region.id }); });
  r.get('/status', async (_req, res) => {
    const s = settings();
    res.json({ version: config.version, region: config.region, regions: config.regions.length ? config.regions : [{ ...config.region, url: config.publicUrl }],
      maintenance: s.maintenance, motd: s.motd, online: await onlineCount(), activeMatches: metrics.activeMatches, season: await currentSeason() });
  });
  r.get('/content', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ characters: CHARACTERS, arenas: Object.values(ARENAS).map((a) => ({ id: a.id, name: a.name, lore: a.lore, features: a.features, theme: a.theme })), ranks: RANK_TIERS, cosmetics: COSMETICS });
  });

  // ── Kimlik ──
  const authLimit = rateLimit('auth', 12, 60_000);
  r.post('/auth/register', authLimit, async (req, res) => {
    const username = str(req.body?.username, 'Kullanıcı adı', { min: 3, max: 16 });
    const up = usernameProblem(username);
    if (up) throw new ValidationError(up, 'username');
    const email = req.body?.email ? str(req.body.email, 'E-posta', { max: 190, pattern: EMAIL_RE }) : null;
    const pw = req.body?.password;
    const pp = passwordProblem(pw);
    if (pp) throw new ValidationError(pp, 'password');
    if (await usernameTaken(username)) throw new ValidationError('Bu kullanıcı adı alınmış', 'username');
    if (email && (await emailTaken(email))) throw new ValidationError('Bu e-posta kayıtlı', 'email');
    const u = await createUser({ username, email, password: pw as string, guest: false, ip: clientIp(req) });
    res.status(201).json(await issueSession(u, 'game', meta(req)));
  });
  r.post('/auth/login', authLimit, async (req, res) => {
    const name = str(req.body?.login, 'Kullanıcı adı', { min: 1, max: 190 });
    const pw = str(req.body?.password, 'Parola', { min: 1, max: 128 });
    res.json(await login(name, pw, 'game', meta(req)));
  });
  r.post('/auth/guest', rateLimit('guest', 5, 60_000), async (req, res) => {
    const u = await createUser({ username: await guestName(), guest: true, ip: clientIp(req) });
    res.status(201).json(await issueSession(u, 'game', meta(req)));
  });
  r.post('/auth/refresh', rateLimit('refresh', 30, 60_000), async (req, res) => {
    res.json(await refreshSession(String(req.body?.refreshToken ?? ''), 'game', meta(req)));
  });
  r.post('/auth/logout', async (req, res) => { await revokeSession(String(req.body?.refreshToken ?? '')); res.json({ ok: true }); });
  r.post('/auth/upgrade', requireAuth, authLimit, async (req, res) => {
    const u = U(req);
    if (!u.is_guest) throw new AuthError('Hesap zaten kayıtlı', 400);
    const username = str(req.body?.username, 'Kullanıcı adı', { min: 3, max: 16 });
    const up = usernameProblem(username);
    if (up) throw new ValidationError(up, 'username');
    const email = req.body?.email ? str(req.body.email, 'E-posta', { max: 190, pattern: EMAIL_RE }) : null;
    const pp = passwordProblem(req.body?.password);
    if (pp) throw new ValidationError(pp, 'password');
    if (username.toLocaleLowerCase('tr') !== u.username.toLocaleLowerCase('tr') && (await usernameTaken(username))) throw new ValidationError('Bu kullanıcı adı alınmış', 'username');
    if (email && (await emailTaken(email))) throw new ValidationError('Bu e-posta kayıtlı', 'email');
    const nu = await upgradeGuest(u.id, username, email, req.body.password);
    res.json(await issueSession(nu, 'game', meta(req)));
  });
  r.post('/auth/password', requireAuth, requireRegistered, authLimit, async (req, res) => {
    const pp = passwordProblem(req.body?.newPassword);
    if (pp) throw new ValidationError(pp, 'newPassword');
    await changePassword(U(req).id, String(req.body?.oldPassword ?? ''), req.body.newPassword);
    res.json({ ok: true });
  });

  // ── Profil ──
  r.get('/me', requireAuth, async (req, res) => res.json(await publicUser(U(req))));
  r.put('/me/settings', requireAuth, rateLimit('settings', 30, 60_000, 'user'), async (req, res) => { await saveSettings(U(req).id, req.body?.settings); res.json({ ok: true }); });
  r.put('/me/profile', requireAuth, async (req, res) => {
    await updateProfile(U(req).id, {
      title: req.body?.title === undefined ? undefined : str(req.body.title, 'Unvan', { max: 48, optional: true }) || null,
      cardId: req.body?.cardId, favoriteChar: req.body?.favoriteChar,
    });
    res.json(await publicUser((await getUser(U(req).id))!));
  });
  r.get('/profile/:id', optionalAuth, async (req, res) => {
    const id = int(req.params.id, 'id', 1, 2 ** 53);
    const p = await profileOf(id, (await currentSeason()).id);
    if (!p) { res.status(404).json({ error: 'Oyuncu bulunamadı' }); return; }
    res.json(p);
  });
  r.get('/search/players', requireAuth, rateLimit('search', 30, 60_000, 'user'), async (req, res) => {
    const q = str(req.query.q, 'Arama', { min: 2, max: 16 }).toLocaleLowerCase('tr').replace(/[%_\\]/g, '');
    res.json(await query<Row>('SELECT id, username, level, title FROM users WHERE username_lc LIKE ? AND deleted = 0 AND is_guest = 0 LIMIT 20', [`${q}%`]));
  });

  // ── Sıralama ──
  r.get('/leaderboard/:size', async (req, res) => {
    const ts = int(req.params.size, 'size', 1, 5) as TeamSize;
    const limit = int(req.query.limit, 'limit', 1, 200, 100), offset = int(req.query.offset, 'offset', 0, 10000, 0);
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ season: await currentSeason(), teamSize: ts, entries: await leaderboard(ts, limit, offset) });
  });

  // ── Maç geçmişi / replay ──
  r.get('/matches/:id', optionalAuth, async (req, res) => {
    const id = str(req.params.id, 'id', { max: 36, pattern: /^[0-9a-f-]{36}$/ });
    const m = await one<Row>('SELECT * FROM matches WHERE id = ?', [id]);
    if (!m) { res.status(404).json({ error: 'Maç bulunamadı' }); return; }
    const players = await query<Row>('SELECT idx, user_id, name, team, character_id, is_bot, bot_level, stats, mmr_before, mmr_after, xp_gain, coin_gain, won, mvp, left_early, afk FROM match_players WHERE match_id = ? ORDER BY idx', [id]);
    res.json({ ...m, score: parseJson(m.score, []), highlights: parseJson(m.highlights, []), replayAvailable: !!m.replay_path, replay_path: undefined,
      players: players.map((p) => ({ ...p, stats: parseJson(p.stats, {}) })) });
  });
  r.get('/matches/:id/replay', optionalAuth, rateLimit('replay', 20, 60_000), async (req, res) => {
    const id = str(req.params.id, 'id', { max: 36, pattern: /^[0-9a-f-]{36}$/ });
    const m = await one<Row>('SELECT replay_path FROM matches WHERE id = ?', [id]);
    if (!m?.replay_path || !existsSync(m.replay_path)) { res.status(404).json({ error: 'Replay bulunamadı' }); return; }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `inline; filename="${id}.ytr.gz"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    createReadStream(m.replay_path).pipe(res);
  });
  r.get('/me/matches', requireAuth, async (req, res) => {
    const rows = await query<Row>(
      `SELECT m.id, m.kind, m.team_size, m.arena_id, m.ended_at, m.duration_sec, m.score, m.winner_team, m.replay_path IS NOT NULL AS has_replay, mp.team, mp.character_id, mp.won, mp.mvp, mp.stats, mp.mmr_before, mp.mmr_after
       FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE mp.user_id = ? AND m.status = 'completed' ORDER BY m.ended_at DESC LIMIT 50`, [U(req).id]);
    res.json(rows.map((x) => ({ ...x, score: parseJson(x.score, []), stats: parseJson(x.stats, {}) })));
  });

  // ── Odalar ──
  r.get('/rooms/code/:code', requireAuth, rateLimit('roomcode', 30, 60_000, 'user'), async (req, res) => {
    const code = str(req.params.code, 'Kod', { min: 6, max: 6, pattern: /^[A-Z0-9]{6}$/i }).toUpperCase();
    const rooms = await matchMaker.query({ name: 'match' });
    const room = rooms.find((x) => (x.metadata as { code?: string })?.code === code);
    if (!room) { res.status(404).json({ error: 'Bu kodla oda bulunamadı' }); return; }
    res.json({ roomId: room.roomId, metadata: room.metadata, clients: room.clients, locked: room.locked });
  });
  r.post('/rooms', requireAuth, rateLimit('roomcreate', 10, 60_000, 'user'), async (req, res) => {
    const kind = oneOf(req.body?.kind, 'kind', ['custom', 'bots', 'training', 'parkour'] as const) as MatchKind;
    const teamSize = int(req.body?.teamSize, 'teamSize', 1, 5, kind === 'training' || kind === 'parkour' ? 1 : 3) as TeamSize;
    const botLevel = oneOf(req.body?.botLevel, 'botLevel', ['easy', 'normal', 'hard', 'pro'] as const, 'normal') as BotLevel;
    const arenaId = req.body?.arenaId as string | undefined;
    const u = U(req);
    const room = await matchMaker.createRoom('match', { kind, teamSize, arenaId, hostUserId: u.id, botLevel, fillBots: kind === 'bots' || kind === 'training', config: kind === 'custom' ? req.body?.config : undefined });
    const reservation = await matchMaker.reserveSeatFor(room, { platform: meta(req).client }, { user: u });
    res.status(201).json({ roomId: room.roomId, code: (room.metadata as { code?: string })?.code, reservation });
  });
  r.get('/rooms/public', requireAuth, async (_req, res) => {
    // Özel odalar listelenmez; izlenebilir canlı maçlar (turnuva) listelenir
    const rooms = await matchMaker.query({ name: 'match' });
    res.json(rooms.filter((x) => (x.metadata as { kind?: string })?.kind === 'tournament').map((x) => ({ roomId: x.roomId, metadata: x.metadata, clients: x.clients })));
  });

  // ── Mağaza / envanter / sezon bileti ──
  r.get('/shop', optionalAuth, async (req, res) => res.json({ items: await catalog(U(req)?.id ?? null), battlePassCost: BATTLEPASS_PREMIUM_COST }));
  r.post('/shop/buy', requireAuth, requireRegistered, rateLimit('buy', 20, 60_000, 'user'), async (req, res) => {
    res.json(await buy(U(req).id, str(req.body?.cosmeticId, 'Ürün', { max: 48 })));
  });
  r.get('/inventory', requireAuth, async (req, res) => res.json(await inventory(U(req).id)));
  r.put('/loadout/:characterId', requireAuth, async (req, res) => {
    res.json(await equip(U(req).id, str(req.params.characterId, 'Karakter', { max: 16 }), req.body ?? {}));
  });
  r.get('/battlepass', requireAuth, async (req, res) => res.json(await battlePassState(U(req).id)));
  r.post('/battlepass/premium', requireAuth, requireRegistered, async (req, res) => res.json(await unlockPremiumPass(U(req).id)));
  r.post('/battlepass/claim', requireAuth, async (req, res) => {
    res.json(await claimTier(U(req).id, int(req.body?.tier, 'tier', 1, 100), oneOf(req.body?.track, 'track', ['free', 'premium'] as const)));
  });

  // ── Sosyal ──
  r.get('/friends', requireAuth, async (req, res) => res.json(await friends(U(req).id)));
  r.post('/friends/request', requireAuth, requireRegistered, rateLimit('friendreq', 20, 60_000, 'user'), async (req, res) => {
    const out = await requestFriend(U(req).id, str(req.body?.username, 'Kullanıcı adı', { min: 3, max: 16 }));
    notifyUser(out.targetId, 'fu', { what: out.autoAccepted ? 'accepted' : 'request', from: { userId: U(req).id, name: U(req).username } });
    res.json(out);
  });
  r.post('/friends/respond', requireAuth, async (req, res) => {
    const from = int(req.body?.userId, 'userId', 1, 2 ** 53);
    const accept = req.body?.accept === true;
    await respondFriend(U(req).id, from, accept);
    if (accept) notifyUser(from, 'fu', { what: 'accepted', from: { userId: U(req).id, name: U(req).username } });
    res.json({ ok: true });
  });
  r.delete('/friends/:id', requireAuth, async (req, res) => { await removeFriend(U(req).id, int(req.params.id, 'id', 1, 2 ** 53)); res.json({ ok: true }); });
  r.post('/block/:id', requireAuth, async (req, res) => { await blockUser(U(req).id, int(req.params.id, 'id', 1, 2 ** 53)); res.json({ ok: true }); });
  r.delete('/block/:id', requireAuth, async (req, res) => { await unblockUser(U(req).id, int(req.params.id, 'id', 1, 2 ** 53)); res.json({ ok: true }); });
  r.post('/reports', requireAuth, rateLimit('report', 10, 60_000, 'user'), async (req, res) => {
    const id = await report(U(req).id, int(req.body?.targetId, 'targetId', 1, 2 ** 53), oneOf(req.body?.reason, 'reason', REPORT_REASONS),
      str(req.body?.details, 'Açıklama', { max: 1000, optional: true }), req.body?.matchId ? str(req.body.matchId, 'matchId', { max: 36, pattern: /^[0-9a-f-]{36}$/ }) : null);
    res.status(201).json({ id });
  });

  // ── Duyurular / turnuvalar ──
  r.get('/news', async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(await query<Row>(`SELECT id, title, body, kind, pinned, created_at FROM announcements WHERE published = 1 AND (starts_at IS NULL OR starts_at <= UTC_TIMESTAMP()) AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP()) ORDER BY pinned DESC, created_at DESC LIMIT 20`));
  });
  r.get('/tournaments', async (_req, res) => res.json(await listTournaments(false)));
  r.get('/tournaments/:id', async (req, res) => {
    const t = await getTournament(int(req.params.id, 'id', 1, 2 ** 31));
    if (!t || t.status === 'draft') { res.status(404).json({ error: 'Turnuva bulunamadı' }); return; }
    res.json(t);
  });
  r.post('/tournaments/:id/register', requireAuth, requireRegistered, rateLimit('treg', 5, 60_000, 'user'), async (req, res) => {
    const members = Array.isArray(req.body?.members) ? (req.body.members as unknown[]).map((m) => int(m, 'üye', 1, 2 ** 53)).slice(0, 5) : [];
    const id = await registerTeam(int(req.params.id, 'id', 1, 2 ** 31), U(req).id, str(req.body?.name, 'Takım adı', { min: 2, max: 32 }), members);
    res.status(201).json({ id });
  });

  // ── İstemci hata raporu ──
  r.post('/client-error', optionalAuth, rateLimit('clienterr', 20, 60_000), async (req, res) => {
    const msg = typeof req.body?.message === 'string' ? req.body.message : 'bilinmeyen';
    await logError('client', req.body?.level === 'warn' ? 'warn' : 'error', msg, typeof req.body?.stack === 'string' ? req.body.stack : undefined,
      { url: String(req.body?.url ?? '').slice(0, 200), ua: String(req.headers['user-agent'] ?? '').slice(0, 200), version: String(req.body?.version ?? '') }, U(req)?.id);
    res.status(204).end();
  });

  return r;
}
