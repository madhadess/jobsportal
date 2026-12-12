/**
 * HubRoom — giriş yapmış her istemcinin kalıcı bağlantısı: çevrimiçi durum, arkadaş bildirimleri,
 * parti, sıraya girme ve "maç bulundu" koltuk rezervasyonları.
 * Tek bir küresel hub odası vardır (Redis sürücüsüyle süreçler arasında da tektir); eşleştirici burada çalışır.
 */
import { Room, matchMaker, type Client, type AuthContext } from '@colyseus/core';
import { randomUUID } from 'node:crypto';
import { HubC, HubS, type QueueMode, type QueueRequest, type TeamSize, type PartyMsg, type QueueStatusMsg, type InviteMsg } from '@yt/shared';
import { authenticate, AuthError, getUser, type UserRow } from '../services/accounts';
import { getMmr } from '../services/progression';
import { areFriends, friends, getPresence, onlineCount, setPresence } from '../services/social';
import { settings } from '../services/settings';
import { Matchmaker, type FormedMatch, type Ticket } from '../matchmaking/Matchmaker';
import { userChannel, type BusMessage } from '../bus';
import { config } from '../config';
import { TokenBucket } from '../security/rateLimit';
import { logError } from '../services/errors';

interface HubUser { userId: number; name: string; level: number; guest: boolean; client: Client; bucket: TokenBucket; sub: (m: BusMessage) => void }
interface Party { id: string; leader: number; members: number[]; invites: Map<number, number> } // userId → son kullanma (ms)

const PARTY_MAX = 5;
const INVITE_TTL_MS = 60_000;

export class HubRoom extends Room {
  override maxClients = 10000;
  override autoDispose = false;
  private users = new Map<number, HubUser>();
  private parties = new Map<string, Party>();
  private partyOf = new Map<number, string>();
  mm!: Matchmaker;
  private broadcastSub = (m: BusMessage) => this.broadcast(m.type, m.payload);

  static override async onAuth(token: string, _o: unknown, _c: AuthContext): Promise<{ user: UserRow }> {
    try { return { user: (await authenticate(token, 'game')).user }; } catch (e) { throw e instanceof AuthError ? new Error(e.message) : e; }
  }

  override onCreate(): void {
    const s = settings().matchmaking;
    this.mm = new Matchmaker({ baseWindow: s.baseWindow, widenPerSec: s.widenPerSec, maxMmrWindow: s.maxMmrWindow, botFillSec: s.botFillSec, ffaPlayers: 6 });
    hubInstance = this;
    void this.presence.subscribe('broadcast', this.broadcastSub);
    this.clock.setInterval(() => void this.matchmakeTick(), 1000);
    this.clock.setInterval(() => this.sendQueueUpdates(), 3000);
    this.clock.setInterval(() => this.expireInvites(), 10_000);

    this.onMessage(HubC.Queue, (c, m: QueueRequest) => void this.handleQueue(c, m));
    this.onMessage(HubC.CancelQueue, (c) => this.cancelQueue(this.uid(c), 'Sıradan çıkıldı'));
    this.onMessage(HubC.PartyInvite, (c, m: { userId?: number }) => void this.partyInvite(c, m?.userId));
    this.onMessage(HubC.PartyAccept, (c, m: { partyId?: string }) => void this.partyAccept(c, m?.partyId));
    this.onMessage(HubC.PartyDecline, (c, m: { partyId?: string }) => this.partyDecline(c, m?.partyId));
    this.onMessage(HubC.PartyLeave, (c) => this.leaveParty(this.uid(c)));
    this.onMessage(HubC.PartyKick, (c, m: { userId?: number }) => this.partyKick(c, m?.userId));
    this.onMessage(HubC.RoomInvite, (c, m: { userId?: number; roomId?: string; code?: string }) => void this.roomInvite(c, m));
    this.onMessage(HubC.Ping, (c, m: { t?: number }) => c.send('po', { t: m?.t ?? 0, now: Date.now() }));
    this.onMessage('*', () => undefined);
  }

  private uid(c: Client): number { return (c.userData as { userId: number })?.userId ?? 0; }
  private limited(c: Client): boolean {
    const u = this.users.get(this.uid(c));
    if (!u || u.bucket.take()) return false;
    c.send(HubS.Error, { text: 'Çok hızlı istek gönderiyorsun' });
    return true;
  }

  override async onJoin(client: Client, _o: unknown, auth: { user: UserRow }): Promise<void> {
    const u = auth.user;
    const prev = this.users.get(u.id);
    if (prev && prev.client.sessionId !== client.sessionId) {
      prev.client.send(HubS.Notify, { kind: 'session', text: 'Hesabına başka bir cihazdan giriş yapıldı' });
      void this.presence.unsubscribe(userChannel(u.id), prev.sub);
      prev.client.leave(4001);
    }
    client.userData = { userId: u.id };
    const sub = (m: BusMessage) => client.send(m.type, m.payload);
    this.users.set(u.id, { userId: u.id, name: u.username, level: u.level, guest: !!u.is_guest, client, bucket: new TokenBucket(4, 12), sub });
    await this.presence.subscribe(userChannel(u.id), sub);
    const cur = (await getPresence([u.id])).get(u.id);
    if (!cur || cur.status === 'offline') await setPresence(u.id, { status: 'online', since: Date.now() });
    const st = settings();
    client.send(HubS.State, {
      motd: st.motd, maintenance: st.maintenance, region: config.region, regions: config.regions, online: await onlineCount(),
      party: this.partyMsg(this.partyOf.get(u.id)), queue: this.queueStatusFor(u.id), friends: await friends(u.id),
    });
    void this.notifyFriends(u.id, 'online');
  }

  override async onLeave(client: Client, consented: boolean): Promise<void> {
    const id = this.uid(client);
    const u = this.users.get(id);
    if (!u || u.client.sessionId !== client.sessionId) return;
    if (!consented) {
      try {
        const nc = await this.allowReconnection(client, 30);
        u.client = nc; nc.userData = { userId: id };
        return;
      } catch { /* süre doldu */ }
    }
    this.users.delete(id);
    void this.presence.unsubscribe(userChannel(id), u.sub);
    this.cancelQueue(id, null);
    this.leaveParty(id);
    const cur = (await getPresence([id])).get(id);
    if (!cur || cur.status === 'online' || cur.status === 'queue') await setPresence(id, null);
    void this.notifyFriends(id, 'offline');
  }

  private async notifyFriends(userId: number, what: 'online' | 'offline'): Promise<void> {
    try {
      const f = await friends(userId);
      for (const fr of f.friends) this.users.get(fr.userId)?.client.send(HubS.Friends, { userId, what });
    } catch { /* */ }
  }

  // ─────────────────────────────── Sıra ───────────────────────────────
  private async handleQueue(c: Client, m: QueueRequest): Promise<void> {
    if (this.limited(c)) return;
    const id = this.uid(c);
    const mode = m?.mode as QueueMode;
    const teamSize = m?.teamSize as TeamSize;
    if (!['ranked', 'unranked', 'ffa'].includes(mode) || ![1, 2, 3, 4, 5].includes(teamSize)) return void c.send(HubS.Error, { text: 'Geçersiz sıra isteği' });
    const st = settings();
    if (st.maintenance.enabled) return void c.send(HubS.Error, { text: `Bakım: ${st.maintenance.message}` });
    const partyId = this.partyOf.get(id);
    const party = partyId ? this.parties.get(partyId) : null;
    if (party && party.leader !== id) return void c.send(HubS.Error, { text: 'Sıraya yalnızca parti lideri girebilir' });
    const memberIds = party ? party.members : [id];
    if (mode === 'ffa' && memberIds.length > 1) return void c.send(HubS.Error, { text: 'Herkese Karşı modu tek başına oynanır' });
    if (memberIds.length > teamSize) return void c.send(HubS.Error, { text: `Parti ${teamSize}v${teamSize} için çok kalabalık` });
    const members: Ticket['members'] = [];
    for (const uid of memberIds) {
      const user = await getUser(uid);
      if (!user) return;
      if (user.queue_ban_until && new Date(user.queue_ban_until).getTime() > Date.now()) {
        const mins = Math.ceil((new Date(user.queue_ban_until).getTime() - Date.now()) / 60000);
        return void c.send(HubS.Error, { text: `${user.username} için sıra yasağı: ${mins} dk (maç terk cezası)` });
      }
      if (mode === 'ranked' && user.is_guest) return void c.send(HubS.Error, { text: 'Dereceli maçlar için kayıtlı hesap gerekli' });
      const pres = (await getPresence([uid])).get(uid);
      if (pres?.status === 'in_match') return void c.send(HubS.Error, { text: `${user.username} şu anda bir maçta` });
      members.push({ userId: uid, name: user.username, mmr: (await getMmr(uid, teamSize)).mmr });
    }
    for (const uid of memberIds) this.mm.removeUser(uid);
    const t: Ticket = { id: randomUUID(), mode, teamSize, region: config.region.id, members, partyId: partyId ?? undefined, since: Date.now() };
    this.mm.add(t);
    for (const uid of memberIds) { void setPresence(uid, { status: 'queue', since: Date.now(), detail: `${mode}:${teamSize}` }); this.sendQueue(uid); }
  }

  private cancelQueue(userId: number, reason: string | null): void {
    const t = this.mm.removeUser(userId);
    if (!t) return;
    for (const m of t.members) {
      void setPresence(m.userId, { status: 'online', since: Date.now() });
      const u = this.users.get(m.userId);
      u?.client.send(HubS.Queue, { state: 'idle' } satisfies QueueStatusMsg);
      if (reason && m.userId !== userId) u?.client.send(HubS.Notify, { kind: 'queue', text: reason });
    }
  }

  private queueStatusFor(userId: number): QueueStatusMsg {
    const t = this.mm.find(userId);
    if (!t) return { state: 'idle' };
    return { state: 'searching', mode: t.mode, teamSize: t.teamSize, since: t.since, estimateSec: this.mm.estimateSec(t), playersInQueue: this.mm.count(t.mode, t.teamSize), window: Math.round(this.mm.window(t, Date.now())) };
  }
  private sendQueue(userId: number): void { this.users.get(userId)?.client.send(HubS.Queue, this.queueStatusFor(userId)); }
  private sendQueueUpdates(): void { for (const t of this.mm.allTickets()) for (const m of t.members) this.sendQueue(m.userId); }

  private async matchmakeTick(): Promise<void> {
    const s = settings().matchmaking;
    Object.assign(this.mm.params, { baseWindow: s.baseWindow, widenPerSec: s.widenPerSec, maxMmrWindow: s.maxMmrWindow, botFillSec: s.botFillSec });
    // Bağlantısı kopmuş kullanıcıların biletlerini temizle
    for (const t of this.mm.allTickets()) if (t.members.some((m) => !this.users.has(m.userId))) this.mm.remove(t.id);
    const formed = this.mm.process();
    for (const f of formed) await this.launch(f).catch((e) => {
      void logError('server', 'error', `maç oluşturulamadı: ${(e as Error).message}`, (e as Error).stack);
      for (const t of f.teams.flat()) { t.since = Date.now(); this.mm.add(t); }
    });
  }

  private async launch(f: FormedMatch): Promise<void> {
    const kind = f.mode === 'ffa' ? 'ffa' : f.mode;
    const roster = f.teams.flatMap((team, ti) => team.flatMap((t) => t.members.map((m) => ({ userId: m.userId, name: m.name, team: f.mode === 'ffa' ? ti : ti, partyId: t.partyId }))));
    const room = await matchMaker.createRoom('match', { kind, teamSize: f.teamSize, roster, fillBots: f.fillBots || kind !== 'ranked', ffaPlayers: f.mode === 'ffa' ? 6 : undefined });
    for (const r of roster) {
      const u = this.users.get(r.userId);
      if (!u) continue;
      const user = await getUser(r.userId);
      if (!user) continue;
      const reservation = await matchMaker.reserveSeatFor(room, {}, { user });
      void setPresence(r.userId, { status: 'in_match', roomId: room.roomId, since: Date.now() });
      u.client.send(HubS.Queue, { state: 'found' } satisfies QueueStatusMsg);
      u.client.send(HubS.MatchFound, { reservation, matchId: room.roomId, kind, teamSize: f.teamSize, arenaId: room.metadata?.arenaId });
    }
  }

  // ─────────────────────────────── Parti ───────────────────────────────
  private partyMsg(id: string | undefined): PartyMsg | null {
    const p = id ? this.parties.get(id) : undefined;
    if (!p) return null;
    return { id: p.id, leader: p.leader, members: p.members.map((uid) => ({ userId: uid, name: this.users.get(uid)?.name ?? `#${uid}`, level: this.users.get(uid)?.level ?? 1, leader: uid === p.leader, ready: true })) };
  }
  private sendParty(p: Party): void {
    const msg = this.partyMsg(p.id);
    for (const uid of p.members) this.users.get(uid)?.client.send(HubS.Party, msg);
  }

  private async partyInvite(c: Client, target?: number): Promise<void> {
    if (this.limited(c) || typeof target !== 'number') return;
    const id = this.uid(c);
    if (target === id) return;
    if (!(await areFriends(id, target))) return void c.send(HubS.Error, { text: 'Yalnızca arkadaşlarını partiye davet edebilirsin' });
    const tu = this.users.get(target);
    if (!tu) return void c.send(HubS.Error, { text: 'Oyuncu çevrimdışı' });
    let pid = this.partyOf.get(id);
    let p = pid ? this.parties.get(pid) : undefined;
    if (!p) { pid = randomUUID(); p = { id: pid, leader: id, members: [id], invites: new Map() }; this.parties.set(pid, p); this.partyOf.set(id, pid); }
    if (p.leader !== id) return void c.send(HubS.Error, { text: 'Yalnızca lider davet edebilir' });
    if (p.members.length >= PARTY_MAX) return void c.send(HubS.Error, { text: 'Parti dolu' });
    if (this.mm.find(id)) this.cancelQueue(id, 'Parti değişti, sıra iptal edildi');
    p.invites.set(target, Date.now() + INVITE_TTL_MS);
    const me = this.users.get(id)!;
    tu.client.send(HubS.Invite, { kind: 'party', from: { userId: id, name: me.name }, partyId: p.id, expiresAt: Date.now() + INVITE_TTL_MS } satisfies InviteMsg);
    this.sendParty(p);
  }

  private async partyAccept(c: Client, pid?: string): Promise<void> {
    if (this.limited(c) || typeof pid !== 'string') return;
    const id = this.uid(c);
    const p = this.parties.get(pid);
    const exp = p?.invites.get(id);
    if (!p || !exp || exp < Date.now()) return void c.send(HubS.Error, { text: 'Davetin süresi dolmuş' });
    if (p.members.length >= PARTY_MAX) return void c.send(HubS.Error, { text: 'Parti dolu' });
    this.leaveParty(id);
    this.cancelQueue(id, null);
    if (this.mm.find(p.leader)) this.cancelQueue(p.leader, 'Partiye yeni üye katıldı, sıra iptal edildi');
    p.invites.delete(id);
    p.members.push(id);
    this.partyOf.set(id, p.id);
    this.sendParty(p);
  }
  private partyDecline(c: Client, pid?: string): void {
    const id = this.uid(c);
    const p = pid ? this.parties.get(pid) : undefined;
    if (!p) return;
    p.invites.delete(id);
    this.users.get(p.leader)?.client.send(HubS.Notify, { kind: 'party', text: `${this.users.get(id)?.name ?? 'Oyuncu'} parti davetini reddetti` });
    this.sendParty(p);
  }

  private leaveParty(userId: number): void {
    const pid = this.partyOf.get(userId);
    if (!pid) return;
    const p = this.parties.get(pid);
    this.partyOf.delete(userId);
    if (!p) return;
    if (this.mm.find(p.leader)) this.cancelQueue(p.leader, 'Bir üye partiden ayrıldı, sıra iptal edildi');
    p.members = p.members.filter((m) => m !== userId);
    this.users.get(userId)?.client.send(HubS.Party, null);
    if (p.members.length <= 1) {
      for (const m of p.members) { this.partyOf.delete(m); this.users.get(m)?.client.send(HubS.Party, null); }
      this.parties.delete(pid);
      return;
    }
    if (p.leader === userId) p.leader = p.members[0]!;
    this.sendParty(p);
  }
  private partyKick(c: Client, target?: number): void {
    const id = this.uid(c);
    const pid = this.partyOf.get(id);
    const p = pid ? this.parties.get(pid) : undefined;
    if (!p || p.leader !== id || typeof target !== 'number' || target === id || !p.members.includes(target)) return;
    this.users.get(target)?.client.send(HubS.Notify, { kind: 'party', text: 'Partiden çıkarıldın' });
    this.leaveParty(target);
  }
  private expireInvites(): void {
    const now = Date.now();
    for (const p of this.parties.values()) for (const [u, e] of p.invites) if (e < now) p.invites.delete(u);
  }

  private async roomInvite(c: Client, m: { userId?: number; roomId?: string; code?: string }): Promise<void> {
    if (this.limited(c) || typeof m?.userId !== 'number' || typeof m.roomId !== 'string') return;
    const id = this.uid(c);
    if (!(await areFriends(id, m.userId))) return void c.send(HubS.Error, { text: 'Yalnızca arkadaşlarını davet edebilirsin' });
    const tu = this.users.get(m.userId);
    if (!tu) return void c.send(HubS.Error, { text: 'Oyuncu çevrimdışı' });
    tu.client.send(HubS.Invite, { kind: 'room', from: { userId: id, name: this.users.get(id)?.name ?? '' }, roomId: m.roomId, code: typeof m.code === 'string' ? m.code.slice(0, 8) : undefined, expiresAt: Date.now() + INVITE_TTL_MS } satisfies InviteMsg);
  }

  /** Yönetim paneli için */
  summary() {
    return {
      online: this.users.size, parties: this.parties.size,
      queues: this.mm.allTickets().map((t) => ({ mode: t.mode, teamSize: t.teamSize, players: t.members.map((m) => m.name), waitSec: Math.round((Date.now() - t.since) / 1000), mmr: Math.round(t.members.reduce((s, m) => s + m.mmr, 0) / t.members.length) })),
    };
  }
  kickUser(userId: number, reason: string): void {
    const u = this.users.get(userId);
    if (!u) return;
    u.client.send(HubS.Notify, { kind: 'kick', text: reason });
    u.client.leave(4004);
  }

  override onDispose(): void {
    void this.presence.unsubscribe('broadcast', this.broadcastSub);
    if (hubInstance === this) hubInstance = null;
  }
}

let hubInstance: HubRoom | null = null;
export const getHub = (): HubRoom | null => hubInstance;
