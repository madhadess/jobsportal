import { config } from '../config';
import { exec, one, query, tx, json, parseJson, type Row } from '../db/pool';
import { hashPassword, verifyPassword } from '../auth/password';
import { newRefreshToken, sha256, signToken, verifyToken, randomId, type AccessClaims } from '../auth/tokens';
import { COSMETICS, CHARACTERS, rankFromMmr, START_MMR, XP_PER_LEVEL } from '@yt/shared';

export type Role = AccessClaims['role'];
export interface UserRow {
  id: number; username: string; email: string | null; pass_hash: string | null; is_guest: number; role: Role;
  level: number; xp: number; coins: number; title: string | null; card_id: string | null; favorite_char: string | null;
  region: string | null; settings: unknown; created_at: Date; last_login_at: Date | null; banned_until: Date | null; ban_reason: string | null;
  muted_until: Date | null; queue_ban_until: Date | null; deleted: number;
}

export class AuthError extends Error { constructor(msg: string, public status = 401, public code = 'auth') { super(msg); } }

export async function getUser(id: number): Promise<UserRow | null> {
  return one<UserRow>('SELECT * FROM users WHERE id = ? AND deleted = 0', [id]);
}

export async function findUserByLogin(login: string): Promise<UserRow | null> {
  const lc = login.trim().toLocaleLowerCase('tr');
  return one<UserRow>('SELECT * FROM users WHERE (username_lc = ? OR email = ?) AND deleted = 0 LIMIT 1', [lc, lc]);
}

export function banInfo(u: Pick<UserRow, 'banned_until' | 'ban_reason'>): { until: Date; reason: string } | null {
  if (u.banned_until && new Date(u.banned_until).getTime() > Date.now()) return { until: new Date(u.banned_until), reason: u.ban_reason ?? '' };
  return null;
}

const DEFAULT_COSMETICS = COSMETICS.filter((c) => c.source === 'default').map((c) => c.id);

export async function createUser(o: { username: string; email?: string | null; password?: string | null; guest: boolean; role?: Role; ip?: string }): Promise<UserRow> {
  const passHash = o.password ? await hashPassword(o.password) : null;
  const id = await tx(async (c) => {
    const res = await exec(
      'INSERT INTO users (username, username_lc, email, pass_hash, is_guest, role, coins, last_ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [o.username, o.username.toLocaleLowerCase('tr'), o.email ? o.email.toLowerCase() : null, passHash, o.guest ? 1 : 0, o.role ?? 'player', o.guest ? 0 : 500, o.ip ?? null], c);
    const uid = res.insertId;
    await exec('INSERT INTO player_stats (user_id) VALUES (?)', [uid], c);
    if (DEFAULT_COSMETICS.length) {
      await exec(`INSERT INTO inventory (user_id, cosmetic_id, source) VALUES ${DEFAULT_COSMETICS.map(() => '(?, ?, ?)').join(',')}`,
        DEFAULT_COSMETICS.flatMap((cid) => [uid, cid, 'default']), c);
    }
    if (!o.guest) await exec('INSERT INTO economy_tx (user_id, delta, balance, reason) VALUES (?, 500, 500, ?)', [uid, 'welcome_bonus'], c);
    return uid;
  });
  return (await getUser(id))!;
}

export async function usernameTaken(name: string): Promise<boolean> {
  return !!(await one('SELECT id FROM users WHERE username_lc = ?', [name.toLocaleLowerCase('tr')]));
}
export async function emailTaken(email: string): Promise<boolean> {
  return !!(await one('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]));
}

export async function guestName(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const n = `Misafir${Math.floor(1000 + Math.random() * 899000)}`;
    if (!(await usernameTaken(n))) return n;
  }
  return `Misafir${randomId(3)}`;
}

export interface SessionTokens { accessToken: string; refreshToken: string; expiresIn: number; user: PublicUser }

export async function issueSession(u: UserRow, kind: 'game' | 'admin', meta: { ip?: string; ua?: string; client?: string }): Promise<SessionTokens> {
  const refresh = newRefreshToken();
  const sid = sha256(refresh);
  const ttl = kind === 'admin' ? config.adminTtlSec : config.refreshTtlSec;
  await exec('INSERT INTO sessions (id, user_id, kind, expires_at, ip, user_agent, client) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND), ?, ?, ?)',
    [sid, u.id, kind, ttl, meta.ip ?? null, (meta.ua ?? '').slice(0, 255), meta.client ?? null]);
  await exec('UPDATE users SET last_login_at = UTC_TIMESTAMP(), last_ip = ? WHERE id = ?', [meta.ip ?? null, u.id]);
  return { accessToken: accessFor(u, sid, kind), refreshToken: refresh, expiresIn: kind === 'admin' ? config.adminTtlSec : config.accessTtlSec, user: await publicUser(u) };
}

function accessFor(u: UserRow, sid: string, kind: 'game' | 'admin'): string {
  return signToken({ sub: u.id, name: u.username, role: u.role, guest: !!u.is_guest, kind, sid },
    kind === 'admin' ? config.adminJwtSecret : config.jwtSecret, kind === 'admin' ? config.adminTtlSec : config.accessTtlSec);
}

/** Yenileme belirtecini döndürür (rotasyon). İptal edilmiş belirteç yeniden kullanılırsa kullanıcının tüm oturumları kapatılır. */
export async function refreshSession(refresh: string, kind: 'game' | 'admin', meta: { ip?: string; ua?: string }): Promise<SessionTokens> {
  if (typeof refresh !== 'string' || refresh.length < 20 || refresh.length > 200) throw new AuthError('Geçersiz oturum');
  const sid = sha256(refresh);
  const s = await one<Row>('SELECT * FROM sessions WHERE id = ? AND kind = ?', [sid, kind]);
  if (!s) throw new AuthError('Oturum bulunamadı');
  if (s.revoked) {
    await exec('UPDATE sessions SET revoked = 1 WHERE user_id = ?', [s.user_id]);
    throw new AuthError('Oturum yeniden kullanıldı; güvenlik için tüm oturumlar kapatıldı');
  }
  if (new Date(s.expires_at).getTime() < Date.now()) throw new AuthError('Oturum süresi doldu');
  const u = await getUser(s.user_id);
  if (!u) throw new AuthError('Kullanıcı bulunamadı');
  const b = banInfo(u);
  if (b) throw new AuthError(`Hesap askıya alındı: ${b.reason}`, 403, 'banned');
  if (kind === 'admin' && !isStaff(u.role)) throw new AuthError('Yetkisiz', 403);
  await exec('UPDATE sessions SET revoked = 1 WHERE id = ?', [sid]);
  return issueSession(u, kind, { ...meta, client: s.client ?? undefined });
}

export async function revokeSession(refresh: string): Promise<void> {
  if (typeof refresh !== 'string') return;
  await exec('UPDATE sessions SET revoked = 1 WHERE id = ?', [sha256(refresh)]);
}
export async function revokeAllSessions(userId: number): Promise<void> {
  await exec('UPDATE sessions SET revoked = 1 WHERE user_id = ?', [userId]);
}

/** Erişim belirtecini doğrular ve oturumun hâlâ geçerli/kullanıcının yasaklı olmadığını kontrol eder. */
export async function authenticate(token: unknown, kind: 'game' | 'admin'): Promise<{ claims: AccessClaims; user: UserRow }> {
  const claims = verifyToken(token, kind === 'admin' ? config.adminJwtSecret : config.jwtSecret, kind);
  if (!claims) throw new AuthError('Geçersiz veya süresi dolmuş belirteç');
  const s = await one<Row>('SELECT revoked FROM sessions WHERE id = ?', [claims.sid]);
  if (!s || s.revoked) throw new AuthError('Oturum kapatılmış');
  const user = await getUser(claims.sub);
  if (!user) throw new AuthError('Kullanıcı bulunamadı');
  const b = banInfo(user);
  if (b) throw new AuthError(`Hesap askıya alındı: ${b.reason}`, 403, 'banned');
  return { claims, user };
}

export async function login(loginName: string, password: string, kind: 'game' | 'admin', meta: { ip?: string; ua?: string; client?: string }): Promise<SessionTokens> {
  const u = await findUserByLogin(loginName);
  const ok = await verifyPassword(password, u?.pass_hash ?? null);
  if (!u || !ok) throw new AuthError('Kullanıcı adı veya parola hatalı');
  const b = banInfo(u);
  if (b) throw new AuthError(`Hesap ${b.until.toISOString().slice(0, 16).replace('T', ' ')} tarihine kadar askıda: ${b.reason}`, 403, 'banned');
  if (kind === 'admin' && !isStaff(u.role)) throw new AuthError('Bu panel yalnızca yetkili personel içindir', 403);
  return issueSession(u, kind, meta);
}

export const isStaff = (r: Role): boolean => r === 'moderator' || r === 'admin' || r === 'superadmin';
const ROLE_LEVEL: Record<Role, number> = { player: 0, moderator: 1, admin: 2, superadmin: 3 };
export const roleAtLeast = (r: Role, need: Role): boolean => ROLE_LEVEL[r] >= ROLE_LEVEL[need];

/** Misafiri kalıcı hesaba yükseltir (ilerleme korunur). */
export async function upgradeGuest(userId: number, username: string, email: string | null, password: string): Promise<UserRow> {
  const passHash = await hashPassword(password);
  await exec('UPDATE users SET username = ?, username_lc = ?, email = ?, pass_hash = ?, is_guest = 0, coins = coins + 500 WHERE id = ? AND is_guest = 1',
    [username, username.toLocaleLowerCase('tr'), email ? email.toLowerCase() : null, passHash, userId]);
  return (await getUser(userId))!;
}

export async function changePassword(userId: number, oldPw: string, newPw: string): Promise<void> {
  const u = await getUser(userId);
  if (!u || !(await verifyPassword(oldPw, u.pass_hash))) throw new AuthError('Mevcut parola hatalı', 400);
  await exec('UPDATE users SET pass_hash = ? WHERE id = ?', [await hashPassword(newPw), userId]);
  await revokeAllSessions(userId);
}

export interface PublicUser {
  id: number; username: string; guest: boolean; role: Role; level: number; xp: number; xpToNext: number; coins: number;
  title: string | null; cardId: string | null; favoriteChar: string | null; createdAt: string; settings: Record<string, unknown>;
}
export async function publicUser(u: UserRow): Promise<PublicUser> {
  return {
    id: u.id, username: u.username, guest: !!u.is_guest, role: u.role, level: u.level, xp: u.xp, xpToNext: XP_PER_LEVEL(u.level), coins: u.coins,
    title: u.title, cardId: u.card_id, favoriteChar: u.favorite_char, createdAt: new Date(u.created_at).toISOString(),
    settings: parseJson<Record<string, unknown>>(u.settings, {}),
  };
}

export async function saveSettings(userId: number, settings: unknown): Promise<void> {
  const s = JSON.stringify(settings ?? {});
  if (s.length > 16000) throw new AuthError('Ayarlar çok büyük', 400);
  await exec('UPDATE users SET settings = ? WHERE id = ?', [s, userId]);
}

export async function updateProfile(userId: number, p: { title?: string | null; cardId?: string | null; favoriteChar?: string | null }): Promise<void> {
  if (p.favoriteChar && !CHARACTERS.some((c) => c.id === p.favoriteChar)) throw new AuthError('Geçersiz karakter', 400);
  if (p.cardId) {
    const own = await one('SELECT 1 FROM inventory WHERE user_id = ? AND cosmetic_id = ?', [userId, p.cardId]);
    if (!own) throw new AuthError('Bu kart sende yok', 400);
  }
  await exec('UPDATE users SET title = COALESCE(?, title), card_id = COALESCE(?, card_id), favorite_char = COALESCE(?, favorite_char) WHERE id = ?',
    [p.title ?? null, p.cardId ?? null, p.favoriteChar ?? null, userId]);
}

/** Herkese açık profil: seviye, rütbeler, istatistikler, son maçlar. */
export async function profileOf(userId: number, seasonId: number) {
  const u = await getUser(userId);
  if (!u) return null;
  const stats = await one<Row>('SELECT * FROM player_stats WHERE user_id = ?', [userId]);
  const mmrRows = await query<Row>('SELECT mode, mmr, peak, games, wins, losses FROM mmr WHERE user_id = ? AND season_id = ?', [userId, seasonId]);
  const chars = await query<Row>('SELECT character_id, games, wins, eliminations, damage_dealt FROM character_stats WHERE user_id = ? ORDER BY games DESC', [userId]);
  const recent = await query<Row>(
    `SELECT m.id, m.kind, m.team_size, m.arena_id, m.ended_at, m.duration_sec, m.score, mp.team, mp.character_id, mp.won, mp.mvp, mp.stats, mp.mmr_before, mp.mmr_after
     FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE mp.user_id = ? AND m.status = 'completed' ORDER BY m.ended_at DESC LIMIT 20`, [userId]);
  const ranks: Record<string, unknown> = {};
  for (const ts of [1, 2, 3, 4, 5]) {
    const r = mmrRows.find((x) => x.mode === `ranked_${ts}v${ts}`);
    const mmr = r?.mmr ?? START_MMR;
    ranks[`${ts}v${ts}`] = { mmr, peak: r?.peak ?? mmr, games: r?.games ?? 0, wins: r?.wins ?? 0, losses: r?.losses ?? 0, rank: rankFromMmr(mmr), placement: (r?.games ?? 0) < 10 };
  }
  return {
    user: await publicUser(u), stats, ranks, characters: chars,
    recent: recent.map((r) => ({ ...r, score: parseJson(r.score, []), stats: parseJson(r.stats, {}) })),
  };
}

export { json };
