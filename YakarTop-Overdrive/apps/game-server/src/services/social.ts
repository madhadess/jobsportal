import { exec, one, query, type Row } from '../db/pool';
import { redis, redisHealthy } from '../redis';

export class SocialError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export type PresenceStatus = 'online' | 'queue' | 'in_match' | 'in_lobby' | 'offline';
export interface Presence { status: PresenceStatus; roomId?: string; detail?: string; since: number }

/** Çevrimiçi durum: Redis HASH (çok süreçli), yoksa süreç içi Map. */
const memPresence = new Map<number, Presence>();
export async function setPresence(userId: number, p: Presence | null): Promise<void> {
  if (p) memPresence.set(userId, p); else memPresence.delete(userId);
  if (redisHealthy()) {
    try {
      if (p) await redis().hset('presence', String(userId), JSON.stringify(p));
      else await redis().hdel('presence', String(userId));
    } catch { /* yoksay */ }
  }
}
export async function getPresence(ids: number[]): Promise<Map<number, Presence>> {
  const out = new Map<number, Presence>();
  if (!ids.length) return out;
  if (redisHealthy()) {
    try {
      const vals = await redis().hmget('presence', ...ids.map(String));
      ids.forEach((id, i) => { const v = vals[i]; if (v) out.set(id, JSON.parse(v) as Presence); });
      return out;
    } catch { /* belleğe düş */ }
  }
  for (const id of ids) { const p = memPresence.get(id); if (p) out.set(id, p); }
  return out;
}
export async function onlineCount(): Promise<number> {
  if (redisHealthy()) { try { return await redis().hlen('presence'); } catch { /* */ } }
  return memPresence.size;
}

export async function friends(userId: number) {
  const rows = await query<Row>(
    `SELECT f.user_id, f.friend_id, f.status, f.created_at, u.username, u.level, u.title, u.favorite_char
     FROM friends f JOIN users u ON u.id = IF(f.user_id = ?, f.friend_id, f.user_id)
     WHERE (f.user_id = ? OR f.friend_id = ?) AND u.deleted = 0`, [userId, userId, userId]);
  const ids = rows.map((r) => (r.user_id === userId ? r.friend_id : r.user_id) as number);
  const pres = await getPresence(ids);
  const list = rows.map((r) => {
    const other = (r.user_id === userId ? r.friend_id : r.user_id) as number;
    const outgoing = r.user_id === userId;
    return {
      userId: other, username: r.username as string, level: r.level as number, title: r.title as string | null, favoriteChar: r.favorite_char as string | null,
      status: r.status as 'pending' | 'accepted' | 'blocked', direction: outgoing ? 'out' : 'in', presence: pres.get(other) ?? { status: 'offline', since: 0 },
    };
  });
  return {
    friends: list.filter((f) => f.status === 'accepted'),
    incoming: list.filter((f) => f.status === 'pending' && f.direction === 'in'),
    outgoing: list.filter((f) => f.status === 'pending' && f.direction === 'out'),
    blocked: list.filter((f) => f.status === 'blocked' && f.direction === 'out'),
  };
}

export async function areFriends(a: number, b: number): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM friends WHERE status = 'accepted' AND ((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))`, [a, b, b, a]));
}
export async function isBlocked(by: number, target: number): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM friends WHERE status = 'blocked' AND user_id = ? AND friend_id = ?`, [by, target]));
}

export async function requestFriend(userId: number, targetName: string): Promise<{ targetId: number; autoAccepted: boolean }> {
  const t = await one<Row>('SELECT id, is_guest FROM users WHERE username_lc = ? AND deleted = 0', [targetName.trim().toLocaleLowerCase('tr')]);
  if (!t) throw new SocialError('Oyuncu bulunamadı', 404);
  if (t.id === userId) throw new SocialError('Kendini arkadaş olarak ekleyemezsin');
  if (await isBlocked(t.id, userId)) throw new SocialError('Bu oyuncuya istek gönderilemiyor');
  const cnt = await one<Row>(`SELECT COUNT(*) AS n FROM friends WHERE (user_id = ? OR friend_id = ?) AND status = 'accepted'`, [userId, userId]);
  if ((cnt?.n ?? 0) >= 200) throw new SocialError('Arkadaş listesi dolu (200)');
  const reverse = await one<Row>('SELECT status FROM friends WHERE user_id = ? AND friend_id = ?', [t.id, userId]);
  if (reverse?.status === 'pending') {
    await exec(`UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?`, [t.id, userId]);
    return { targetId: t.id, autoAccepted: true };
  }
  if (reverse?.status === 'accepted') throw new SocialError('Zaten arkadaşsınız');
  const existing = await one<Row>('SELECT status FROM friends WHERE user_id = ? AND friend_id = ?', [userId, t.id]);
  if (existing?.status === 'accepted') throw new SocialError('Zaten arkadaşsınız');
  if (existing?.status === 'pending') throw new SocialError('İstek zaten gönderildi');
  await exec(`INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 'pending') ON DUPLICATE KEY UPDATE status = 'pending', created_at = UTC_TIMESTAMP()`, [userId, t.id]);
  return { targetId: t.id, autoAccepted: false };
}

export async function respondFriend(userId: number, fromId: number, accept: boolean): Promise<void> {
  const r = await one<Row>(`SELECT status FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'pending'`, [fromId, userId]);
  if (!r) throw new SocialError('Bekleyen istek yok', 404);
  if (accept) await exec(`UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?`, [fromId, userId]);
  else await exec('DELETE FROM friends WHERE user_id = ? AND friend_id = ?', [fromId, userId]);
}

export async function removeFriend(userId: number, otherId: number): Promise<void> {
  await exec(`DELETE FROM friends WHERE status <> 'blocked' AND ((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))`, [userId, otherId, otherId, userId]);
}

export async function blockUser(userId: number, otherId: number): Promise<void> {
  if (userId === otherId) throw new SocialError('Geçersiz');
  await removeFriend(userId, otherId);
  await exec(`INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 'blocked') ON DUPLICATE KEY UPDATE status = 'blocked'`, [userId, otherId]);
}
export async function unblockUser(userId: number, otherId: number): Promise<void> {
  await exec(`DELETE FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'blocked'`, [userId, otherId]);
}

export const REPORT_REASONS = ['cheating', 'toxicity', 'afk', 'griefing', 'name', 'other'] as const;
export async function report(reporterId: number, targetId: number, reason: (typeof REPORT_REASONS)[number], details: string, matchId: string | null): Promise<number> {
  if (reporterId === targetId) throw new SocialError('Kendini raporlayamazsın');
  const target = await one('SELECT id FROM users WHERE id = ?', [targetId]);
  if (!target) throw new SocialError('Oyuncu bulunamadı', 404);
  const recent = await one<Row>('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)', [reporterId]);
  if ((recent?.n ?? 0) >= 20) throw new SocialError('Günlük rapor sınırına ulaştın', 429);
  const dup = await one('SELECT id FROM reports WHERE reporter_id = ? AND target_id = ? AND (match_id <=> ?) LIMIT 1', [reporterId, targetId, matchId]);
  if (dup) throw new SocialError('Bu oyuncuyu bu maç için zaten raporladın');
  const res = await exec('INSERT INTO reports (reporter_id, target_id, match_id, reason, details) VALUES (?, ?, ?, ?, ?)', [reporterId, targetId, matchId, reason, details.slice(0, 1000)]);
  return res.insertId;
}
