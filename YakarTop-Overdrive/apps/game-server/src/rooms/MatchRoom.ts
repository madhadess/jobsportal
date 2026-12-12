/**
 * MatchRoom — sunucu-otoriter maç odası.
 *
 * Aşamalar: select (karakter seçimi / özel oda lobisi) → match (60 Hz MatchSim) → ended (sonuç; özel odalarda rövanş).
 * İstemciler yalnızca girdi gönderir; konum, isabet, yakalama, hasar ve maç sonucu tamamen burada hesaplanır.
 */
import { Room, type Client, type AuthContext } from '@colyseus/core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { MatchSim, ReplayRecorder } from '@yt/game-engine/sim';
import {
  CHARACTERS, COMPETITIVE_ARENAS, DEFAULT_RULES, MsgC, MsgS, PFlag, PROTOCOL_VERSION, Phase, StatusType, TICK_RATE,
  decodeInput, encodeSnapshot, rulesFor, distXZ,
  type ArenaId, type BotLevel, type CustomConfig, type LobbySeat, type LobbyStateMsg, type MatchKind, type MatchRules, type PlayerInfo,
  type SelfState, type SimEvent, type Snapshot, type TeamSize, type WelcomeMsg, type LoadoutCosmetics, rankFromMmr,
} from '@yt/shared';
import { config } from '../config';
import { authenticate, AuthError, type UserRow } from '../services/accounts';
import { recordMatch, applyLeavePenalty, getMmr, type MatchRecordPlayer, type RewardOut } from '../services/progression';
import { loadoutFor } from '../services/shop';
import { rulesOverride, pickArena } from '../services/settings';
import { areFriends, setPresence } from '../services/social';
import { logError } from '../services/errors';
import { TokenBucket } from '../security/rateLimit';
import { sanitizeChat } from '../security/validate';
import { metrics } from '../monitoring/metrics';

export interface SeatPlan { userId: number; name: string; team: number; partyId?: string; characterId?: string }

export interface MatchRoomOptions {
  kind: MatchKind;
  teamSize: TeamSize;
  arenaId?: ArenaId;
  roster?: SeatPlan[];           // eşleştirmeden gelen kesin kadro
  hostUserId?: number;           // özel oda sahibi
  code?: string;                 // özel oda kodu
  botLevel?: BotLevel;
  fillBots?: boolean;
  config?: Partial<CustomConfig>;
  tournament?: { id: number; matchKey: string };
  ffaPlayers?: number;
}

interface AuthData { user: UserRow }

interface Seat {
  idx: number;
  team: number;
  userId?: number;
  name: string;
  characterId: string;
  locked: boolean;
  ready: boolean;
  isBot: boolean;
  botLevel?: BotLevel;
  sessionId?: string;
  connected: boolean;
  platform?: 'web' | 'desktop' | 'bot';
  level?: number;
  rank?: string;
  partyId?: string;
  cosmetics?: LoadoutCosmetics;
  leftEarly: boolean;
  afkTicks: number;
  rtt: number;
  inputBucket: TokenBucket;
  chatBucket: TokenBucket;
  violations: number;
  simIdx?: number;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRoomCode(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  return s;
}

const SELECT_SECONDS_MATCHMADE = 25;
const SELECT_SECONDS_TOURNAMENT = 90;
const RESULT_LINGER_SEC = 25;

export class MatchRoom extends Room<object, { code: string; kind: MatchKind; teamSize: number; arenaId: string; stage: string; players: number; region: string; host: string }> {
  override maxClients = 40;
  override autoDispose = true;

  private opts!: MatchRoomOptions;
  private kind!: MatchKind;
  private teamSize!: TeamSize;
  private arenaId!: ArenaId;
  private seats: Seat[] = [];
  private stage: 'select' | 'match' | 'ended' = 'select';
  private hostUserId = 0;
  private code = '';
  private selectEndsAt = 0;
  private customCfg: CustomConfig | null = null;
  private sim: MatchSim | null = null;
  private recorder: ReplayRecorder | null = null;
  private matchId = '';
  private seed = 0;
  private pendingEvents: SimEvent[] = [];
  private accumulator = 0;
  private lastLoop = 0;
  private spectatorBuffer: { tick: number; data: unknown[] }[] = [];
  private spectatorDelayTicks = 0;
  private log: string[] = [];
  private startedAtMs = 0;
  private finished = false;
  private snapshotEvery = 2;
  private disposed = false;
  private resultSent: unknown = null;

  static override async onAuth(token: string, _options: unknown, _ctx: AuthContext): Promise<AuthData> {
    try {
      const { user } = await authenticate(token, 'game');
      return { user };
    } catch (e) {
      throw e instanceof AuthError ? new Error(e.message) : e;
    }
  }

  override onCreate(o: MatchRoomOptions): void {
    this.opts = o;
    this.kind = o.kind;
    this.teamSize = (o.ffaPlayers ? 3 : o.teamSize) as TeamSize;
    this.code = o.code ?? makeRoomCode();
    this.hostUserId = o.hostUserId ?? 0;
    this.seed = (Math.random() * 2 ** 31) | 0;
    this.snapshotEvery = Math.max(1, Math.round(TICK_RATE / config.snapshotRate));
    this.spectatorDelayTicks = this.kind === 'custom' || this.kind === 'training' ? 0 : config.spectatorDelaySec * TICK_RATE;

    if (o.kind === 'parkour') this.arenaId = 'parkour_lab';
    else if (o.arenaId && (COMPETITIVE_ARENAS as string[]).includes(o.arenaId)) this.arenaId = o.arenaId;
    else this.arenaId = pickArena(o.kind === 'ranked');

    if (o.kind === 'custom' || o.kind === 'tournament') {
      this.customCfg = {
        arenaId: this.arenaId, teamSize: o.teamSize, roundsToWin: DEFAULT_RULES.roundsToWin, roundTimeSec: rulesFor('custom', o.teamSize).roundTimeSec,
        startHp: DEFAULT_RULES.startHp, ballCount: DEFAULT_RULES.ballsPerTeamSize[o.teamSize], barrier: true, shrink: true, allowDuplicates: true,
        botLevel: 'normal', spectators: true, ffa: false,
      };
      if (o.config) this.applyConfig(o.config);
      void this.setPrivate(true);
    }

    // Kadro yerleşimi
    const totalSeats = this.kind === 'ffa' ? (o.ffaPlayers ?? 6) : this.kind === 'training' || this.kind === 'parkour' ? 1 : this.teamSize * 2;
    for (let i = 0; i < totalSeats; i++) {
      const team = this.kind === 'ffa' ? i : this.kind === 'training' || this.kind === 'parkour' ? 0 : i < this.teamSize ? 0 : 1;
      this.seats.push(this.emptySeat(i, team));
    }
    if (o.roster) {
      for (const r of o.roster) {
        const s = this.seats.find((x) => x.team === r.team && x.userId === undefined && !x.isBot) ?? this.seats.find((x) => x.userId === undefined && !x.isBot);
        if (!s) continue;
        s.userId = r.userId; s.name = r.name; s.partyId = r.partyId;
        if (r.characterId) s.characterId = r.characterId;
      }
      const selSec = this.kind === 'tournament' ? SELECT_SECONDS_TOURNAMENT : SELECT_SECONDS_MATCHMADE;
      this.selectEndsAt = Date.now() + selSec * 1000;
      this.clock.setTimeout(() => this.onSelectTimeout(), selSec * 1000);
      // Eşleşen oyuncular gelmezse oda boşa çalışmasın
      this.clock.setTimeout(() => { if (this.stage === 'select' && !this.seats.some((s) => s.connected)) void this.disconnect(); }, (selSec + 20) * 1000);
    }

    void this.updateMeta();
    this.registerMessages();
    this.lastLoop = performance.now();
    this.setSimulationInterval(() => this.loop(), 4);
    this.logLine(`oda oluşturuldu kind=${this.kind} ts=${this.teamSize} arena=${this.arenaId} code=${this.code}`);
    metrics.roomCreated();
  }

  private emptySeat(idx: number, team: number): Seat {
    return {
      idx, team, name: '', characterId: CHARACTERS[(idx * 5 + 3) % CHARACTERS.length]!.id, locked: false, ready: false, isBot: false, connected: false,
      leftEarly: false, afkTicks: 0, rtt: 80, inputBucket: new TokenBucket(140, 200), chatBucket: new TokenBucket(0.5, 4), violations: 0,
    };
  }

  // ─────────────────────────────── Bağlantılar ───────────────────────────────
  override async onJoin(client: Client<unknown, AuthData>, options: { spectate?: boolean; platform?: string; characterId?: string } = {}, auth?: AuthData): Promise<void> {
    const user = auth!.user;
    const platform = options.platform === 'desktop' ? 'desktop' : 'web';
    // Zaten bir koltuğu var mı? (yeniden bağlanma sekmesi / çift giriş)
    let seat = this.seats.find((s) => s.userId === user.id);
    const wantsSpectate = options.spectate === true;
    if (seat && seat.connected && seat.sessionId && seat.sessionId !== client.sessionId) {
      const old = this.clients.find((c) => c.sessionId === seat!.sessionId);
      old?.send(MsgS.Kicked, { reason: 'Başka bir cihazdan bağlanıldı' });
      old?.leave(4001);
    }
    if (!seat && !wantsSpectate) {
      if (this.opts.roster || this.kind === 'ranked' || this.kind === 'unranked' || this.kind === 'tournament') {
        throw new Error('Bu maçta koltuğun yok');
      }
      if (this.stage !== 'select') throw new Error('Maç başladı; yalnızca izleyebilirsin');
      seat = this.seats.find((s) => s.userId === undefined && !s.isBot);
      if (!seat) throw new Error('Oda dolu');
      seat.userId = user.id; seat.name = user.username;
      if (!this.hostUserId) this.hostUserId = user.id;
    }
    if (seat && !wantsSpectate) {
      seat.name = user.username; seat.sessionId = client.sessionId; seat.connected = true; seat.platform = platform; seat.level = user.level;
      if (options.characterId && CHARACTERS.some((c) => c.id === options.characterId) && !seat.locked && this.characterAllowed(seat, options.characterId)) seat.characterId = options.characterId;
      else if (!seat.locked && user.favorite_char && this.characterAllowed(seat, user.favorite_char)) seat.characterId = user.favorite_char;
      seat.cosmetics = await loadoutFor(user.id, seat.characterId).catch(() => ({}));
      if (this.kind === 'ranked') {
        const m = await getMmr(user.id, this.teamSize).catch(() => null);
        if (m) seat.rank = rankFromMmr(m.mmr).label;
      }
      client.userData = { seat: seat.idx, userId: user.id, spectator: false };
      if (this.sim) this.sim.setConnected(seat.simIdx ?? -1, true);
      this.logLine(`katıldı ${user.username}#${user.id} koltuk=${seat.idx} platform=${platform}`);
      void setPresence(user.id, { status: this.stage === 'match' ? 'in_match' : 'in_lobby', roomId: this.roomId, since: Date.now() });
    } else {
      // İzleyici
      const allowed = this.customCfg?.spectators !== false && (this.kind === 'custom' || this.kind === 'tournament' || await this.isFriendOfPlayer(user.id));
      if (!allowed) throw new Error('Bu maçı izleme iznin yok');
      client.userData = { seat: -1, userId: user.id, spectator: true };
      this.logLine(`izleyici ${user.username}#${user.id}`);
    }
    if (this.stage === 'match' && this.sim) client.send(MsgS.Welcome, this.welcomeFor(client));
    if (this.stage === 'ended' && this.resultSent) client.send(MsgS.Result, this.resultSent);
    this.broadcastLobby();
    void this.updateMeta();
  }

  private async isFriendOfPlayer(uid: number): Promise<boolean> {
    for (const s of this.seats) if (s.userId && (await areFriends(uid, s.userId))) return true;
    return false;
  }

  override async onLeave(client: Client, consented: boolean): Promise<void> {
    const ud = client.userData as { seat: number; userId: number; spectator: boolean } | undefined;
    if (!ud || ud.spectator) { this.broadcastLobby(); return; }
    const seat = this.seats[ud.seat];
    if (!seat || seat.sessionId !== client.sessionId) return;
    seat.connected = false;
    if (this.sim) this.sim.setConnected(seat.simIdx ?? -1, false);
    this.logLine(`ayrıldı ${seat.name} koltuk=${seat.idx} consented=${consented}`);
    this.broadcastLobby();

    if (this.stage === 'select' && !this.opts.roster) {
      // Özel oda lobisi: koltuğu boşalt
      if (consented) this.freeSeat(seat);
      else {
        try { await this.allowReconnection(client, 20); seat.connected = true; this.broadcastLobby(); return; } catch { this.freeSeat(seat); }
      }
      if (seat.userId === undefined && this.hostUserId && !this.seats.some((s) => s.userId === this.hostUserId)) {
        this.hostUserId = this.seats.find((s) => s.userId && !s.isBot)?.userId ?? 0;
      }
      this.broadcastLobby();
      return;
    }
    if (this.stage === 'ended') return;
    // Maç sırasında: yeniden bağlanma süresi; bu sürede yedek bot oynar
    const secs = this.sim?.rules.reconnectGraceSec ?? DEFAULT_RULES.reconnectGraceSec;
    try {
      const c = await this.allowReconnection(client, consented ? 0.01 : secs);
      seat.sessionId = c.sessionId; seat.connected = true;
      c.userData = ud;
      if (this.sim) { this.sim.setConnected(seat.simIdx ?? -1, true); c.send(MsgS.Welcome, this.welcomeFor(c)); }
      this.logLine(`yeniden bağlandı ${seat.name}`);
      this.broadcastLobby();
    } catch {
      if (this.stage === 'match' && !this.finished) {
        seat.leftEarly = true;
        this.logLine(`terk etti ${seat.name}`);
        if (seat.userId) void setPresence(seat.userId, { status: 'online', since: Date.now() });
        this.checkAbandon();
      }
    }
  }

  private freeSeat(seat: Seat): void {
    if (seat.userId) void setPresence(seat.userId, { status: 'online', since: Date.now() });
    const fresh = this.emptySeat(seat.idx, seat.team);
    this.seats[seat.idx] = fresh;
  }

  /** Bir takımın tüm insanları ayrıldıysa maçı hükmen bitir (botlar insanların yerine galibiyet almaz). */
  private checkAbandon(): void {
    if (!this.sim || this.finished) return;
    const humanTeams = new Set(this.seats.filter((s) => s.userId && !s.isBot).map((s) => s.team));
    for (const t of humanTeams) {
      const anyActive = this.seats.some((s) => s.team === t && s.userId && !s.leftEarly);
      if (!anyActive && this.kind !== 'ffa' && this.kind !== 'training' && this.kind !== 'parkour') {
        this.logLine(`takım ${t} maçı terk etti → hükmen`);
        this.sim.forfeit(t);
        return;
      }
    }
    if (!this.seats.some((s) => s.userId && !s.leftEarly)) { this.logLine('tüm insanlar ayrıldı'); this.finishMatch(true); }
  }

  // ─────────────────────────────── Mesajlar ───────────────────────────────
  private seatOf(client: Client): Seat | null {
    const ud = client.userData as { seat: number; spectator: boolean } | undefined;
    if (!ud || ud.spectator) return null;
    const s = this.seats[ud.seat];
    return s && s.sessionId === client.sessionId ? s : null;
  }

  private registerMessages(): void {
    this.onMessage(MsgC.Input, (client, msg: unknown) => {
      const seat = this.seatOf(client);
      if (!seat || !this.sim || this.stage !== 'match') return;
      if (!seat.inputBucket.take()) { this.violation(client, seat, 'input_rate'); return; }
      // Tek girdi veya artıklık için son birkaç girdinin dizisi
      const list = Array.isArray(msg) && Array.isArray(msg[0]) ? (msg as unknown[]).slice(0, 4) : [msg];
      for (const raw of list) {
        const inp = decodeInput(raw);
        if (!inp) { this.violation(client, seat, 'bad_input'); continue; }
        // İstemcinin bildirdiği görüntü tick'i yalnızca gecikme telafisi için kullanılır; makul aralığa kırpılır
        if (inp.tick > this.sim.tick + 30 || inp.tick < this.sim.tick - 120) inp.tick = this.sim.tick;
        this.sim.pushInput(seat.simIdx ?? -1, inp);
      }
    });
    this.onMessage(MsgC.Ping, (client, msg: { t?: number }) => {
      const seat = this.seatOf(client);
      const t = typeof msg?.t === 'number' ? msg.t : 0;
      const q = seat && this.sim ? this.sim.players[seat.simIdx ?? -1]?.inputQueue.length ?? 0 : 0;
      client.send(MsgS.Pong, { t, st: this.sim?.tick ?? 0, q, now: Date.now() });
    });
    this.onMessage('rtt', (client, msg: { rtt?: number }) => {
      const seat = this.seatOf(client);
      if (!seat || typeof msg?.rtt !== 'number' || !Number.isFinite(msg.rtt)) return;
      seat.rtt = Math.max(0, Math.min(1000, msg.rtt));
      this.sim?.setRtt(seat.simIdx ?? -1, seat.rtt);
    });
    this.onMessage(MsgC.PickCharacter, async (client, msg: { characterId?: string; lock?: boolean }) => {
      const seat = this.seatOf(client);
      if (!seat || this.stage !== 'select' || seat.locked) return;
      const id = msg?.characterId;
      if (typeof id !== 'string' || !CHARACTERS.some((c) => c.id === id)) return;
      if (!this.characterAllowed(seat, id)) { client.send(MsgS.Notice, { level: 'warn', text: 'Bu karakter takımında zaten seçildi' }); return; }
      seat.characterId = id;
      if (seat.userId) seat.cosmetics = await loadoutFor(seat.userId, id).catch(() => ({}));
      if (msg.lock) { seat.locked = true; seat.ready = true; }
      this.broadcastLobby();
      this.maybeStartMatchmade();
    });
    this.onMessage(MsgC.Ready, (client, msg: { ready?: boolean }) => {
      const seat = this.seatOf(client);
      if (!seat || this.stage !== 'select') return;
      seat.ready = msg?.ready !== false;
      if (this.opts.roster) seat.locked = seat.ready;
      this.broadcastLobby();
      this.maybeStartMatchmade();
    });
    this.onMessage(MsgC.SwitchTeam, (client, msg: { team?: number }) => {
      const seat = this.seatOf(client);
      if (!seat || this.stage !== 'select' || this.opts.roster || this.kind !== 'custom') return;
      const team = msg?.team;
      if (team !== 0 && team !== 1) return;
      if (seat.team === team) return;
      const target = this.seats.find((s) => s.team === team && s.userId === undefined && !s.isBot);
      if (!target) { client.send(MsgS.Notice, { level: 'warn', text: 'Takım dolu' }); return; }
      // Koltukları değiştir
      const a = seat.idx, b = target.idx;
      const sa = { ...seat, idx: b, team: target.team }, sb = { ...target, idx: a, team: seat.team };
      this.seats[b] = sa; this.seats[a] = sb;
      (client.userData as { seat: number }).seat = b;
      this.broadcastLobby();
    });
    this.onMessage(MsgC.AddBot, (client, msg: { team?: number; level?: BotLevel }) => {
      if (!this.isHost(client) || this.stage !== 'select') return;
      const level = (['easy', 'normal', 'hard', 'pro'] as const).includes(msg?.level as BotLevel) ? msg.level! : this.customCfg?.botLevel ?? 'normal';
      const s = this.seats.find((x) => (msg?.team === undefined || x.team === msg.team) && x.userId === undefined && !x.isBot);
      if (!s) return;
      this.makeBot(s, level);
      this.broadcastLobby();
    });
    this.onMessage(MsgC.RemoveBot, (client, msg: { idx?: number }) => {
      if (!this.isHost(client) || this.stage !== 'select') return;
      const s = this.seats[msg?.idx ?? -1];
      if (s?.isBot) { this.seats[s.idx] = this.emptySeat(s.idx, s.team); this.broadcastLobby(); }
    });
    this.onMessage(MsgC.Kick, (client, msg: { idx?: number }) => {
      if (!this.isHost(client) || this.stage !== 'select') return;
      const s = this.seats[msg?.idx ?? -1];
      if (!s || !s.userId || s.userId === this.hostUserId) return;
      const c = this.clients.find((x) => x.sessionId === s.sessionId);
      c?.send(MsgS.Kicked, { reason: 'Oda sahibi seni çıkardı' });
      c?.leave(4002);
      this.freeSeat(s);
      this.broadcastLobby();
    });
    this.onMessage(MsgC.Configure, (client, msg: Partial<CustomConfig>) => {
      if (!this.isHost(client) || this.stage !== 'select' || !this.customCfg) return;
      this.applyConfig(msg ?? {});
      this.broadcastLobby();
      void this.updateMeta();
    });
    this.onMessage(MsgC.StartMatch, (client) => {
      if (!this.isHost(client) || this.stage !== 'select') return;
      const humans = this.seats.filter((s) => s.userId && s.connected);
      if (!humans.length) return;
      // Boş koltukları bot ile doldur (oda sahibi istemişse) — boş koltuklar maçta yer almaz
      void this.startMatch();
    });
    this.onMessage(MsgC.Rematch, (client) => {
      if (!this.isHost(client) || this.stage !== 'ended' || this.kind !== 'custom') return;
      this.resetToLobby();
    });
    this.onMessage(MsgC.Chat, (client, msg: { text?: string; team?: boolean }) => {
      const seat = this.seatOf(client);
      const ud = client.userData as { userId: number; spectator: boolean } | undefined;
      if (!ud) return;
      const bucket = seat?.chatBucket ?? new TokenBucket(0.5, 2);
      if (!bucket.take()) { client.send(MsgS.Notice, { level: 'warn', text: 'Çok hızlı mesaj gönderiyorsun' }); return; }
      const text = sanitizeChat(msg?.text);
      if (!text) return;
      const name = seat?.name ?? 'İzleyici';
      const payload = { from: name, team: seat?.team ?? -1, teamOnly: !!msg?.team, text, at: Date.now() };
      if (msg?.team && seat) {
        for (const c of this.clients) { const s = this.seatOf(c); if (s && s.team === seat.team) c.send(MsgS.Chat, payload); }
      } else if (seat) this.broadcast(MsgS.Chat, payload);
      else for (const c of this.clients) if ((c.userData as { spectator?: boolean })?.spectator) c.send(MsgS.Chat, payload);
      this.logLine(`sohbet ${name}: ${text}`);
    });
    this.onMessage(MsgC.Emote, (client, msg: { id?: string }) => {
      const seat = this.seatOf(client);
      if (!seat || typeof msg?.id !== 'string' || msg.id.length > 48 || !seat.chatBucket.take(0.5)) return;
      this.broadcast(MsgS.Emote, { idx: seat.idx, id: msg.id });
    });
    this.onMessage('*', (client, type) => {
      const seat = this.seatOf(client);
      if (seat) this.violation(client, seat, `unknown_msg:${String(type).slice(0, 16)}`);
    });
  }

  private violation(client: Client, seat: Seat, what: string): void {
    seat.violations++;
    metrics.violation();
    if (seat.violations === 1 || seat.violations % 50 === 0) this.logLine(`ihlal ${seat.name} ${what} n=${seat.violations}`);
    if (seat.violations > 600) {
      this.logLine(`ATILDI ${seat.name}: çok fazla protokol ihlali`);
      client.send(MsgS.Kicked, { reason: 'Protokol ihlali' });
      client.leave(4003);
    }
  }

  private isHost(client: Client): boolean {
    const ud = client.userData as { userId: number } | undefined;
    return !!ud && ud.userId === this.hostUserId && (this.kind === 'custom' || this.kind === 'tournament' || this.kind === 'bots' || this.kind === 'training' || this.kind === 'parkour');
  }

  private uniquePerTeam(): boolean {
    if (this.kind === 'ranked' || this.kind === 'tournament') return true;
    if (this.kind === 'custom') return !(this.customCfg?.allowDuplicates ?? true);
    return false;
  }
  private characterAllowed(seat: Seat, id: string): boolean {
    if (!this.uniquePerTeam()) return true;
    return !this.seats.some((s) => s !== seat && s.team === seat.team && (s.userId || s.isBot) && s.characterId === id && (s.locked || s.isBot));
  }

  private makeBot(s: Seat, level: BotLevel): void {
    s.isBot = true; s.botLevel = level; s.platform = 'bot'; s.ready = true; s.locked = true; s.connected = true;
    const taken = new Set(this.seats.filter((x) => x.team === s.team && x !== s && (x.userId || x.isBot)).map((x) => x.characterId));
    const pool = CHARACTERS.filter((c) => !taken.has(c.id));
    s.characterId = (pool.length ? pool : CHARACTERS)[Math.floor(Math.random() * (pool.length || CHARACTERS.length))]!.id;
    const nm = ['VEGA', 'NOVA', 'ORBİT', 'KIVILCIM', 'ZİRVE', 'ŞİMŞEK', 'POYRAZ', 'ATLAS', 'TUNA', 'MERCAN', 'YAKUT', 'KUZGUN'];
    s.name = `${nm[(s.idx * 7 + this.seed) % nm.length]}·BOT`;
  }

  private applyConfig(c: Partial<CustomConfig>): void {
    const cfg = this.customCfg!;
    if (typeof c.arenaId === 'string' && (COMPETITIVE_ARENAS as string[]).includes(c.arenaId)) { cfg.arenaId = c.arenaId; this.arenaId = c.arenaId; }
    if ([1, 2, 3, 4, 5].includes(c.teamSize as number) && c.teamSize !== cfg.teamSize && this.kind === 'custom') {
      const occupied = this.seats.filter((s) => s.userId);
      const ts = c.teamSize as TeamSize;
      const per = [0, 0];
      for (const s of occupied) per[s.team]!++;
      if (Math.max(per[0]!, per[1]!) <= ts) {
        const old = this.seats;
        cfg.teamSize = ts; this.teamSize = ts;
        this.seats = [];
        for (let i = 0; i < ts * 2; i++) this.seats.push(this.emptySeat(i, i < ts ? 0 : 1));
        for (const s of old.filter((x) => x.userId || x.isBot)) {
          const slot = this.seats.find((n) => n.team === s.team && !n.userId && !n.isBot);
          if (!slot) continue;
          this.seats[slot.idx] = { ...s, idx: slot.idx };
          const cl = this.clients.find((x) => x.sessionId === s.sessionId);
          if (cl) (cl.userData as { seat: number }).seat = slot.idx;
        }
        cfg.ballCount = DEFAULT_RULES.ballsPerTeamSize[ts];
        cfg.roundTimeSec = rulesFor('custom', ts).roundTimeSec;
      }
    }
    const clampInt = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
    cfg.roundsToWin = clampInt(c.roundsToWin, 1, 5, cfg.roundsToWin);
    cfg.roundTimeSec = clampInt(c.roundTimeSec, 45, 300, cfg.roundTimeSec);
    cfg.startHp = clampInt(c.startHp, 50, 250, cfg.startHp);
    cfg.ballCount = clampInt(c.ballCount, 1, 11, cfg.ballCount);
    if (typeof c.barrier === 'boolean') cfg.barrier = c.barrier;
    if (typeof c.shrink === 'boolean') cfg.shrink = c.shrink;
    if (typeof c.allowDuplicates === 'boolean') cfg.allowDuplicates = c.allowDuplicates;
    if (typeof c.spectators === 'boolean') cfg.spectators = c.spectators;
    if ((['easy', 'normal', 'hard', 'pro'] as const).includes(c.botLevel as BotLevel)) cfg.botLevel = c.botLevel!;
  }

  // ─────────────────────────────── Seçim → Maç ───────────────────────────────
  private maybeStartMatchmade(): void {
    if (!this.opts.roster || this.stage !== 'select') return;
    const humans = this.seats.filter((s) => s.userId);
    if (humans.length && humans.every((s) => s.locked && s.connected)) void this.startMatch();
  }

  private onSelectTimeout(): void {
    if (this.stage !== 'select') return;
    // Kilitlemeyenler için geçerli bir karakter seç
    for (const s of this.seats) {
      if (!s.userId || s.locked) continue;
      if (!this.characterAllowed(s, s.characterId)) {
        const free = CHARACTERS.find((c) => this.characterAllowed(s, c.id));
        if (free) s.characterId = free.id;
      }
      s.locked = true;
    }
    void this.startMatch();
  }

  private buildRules(): MatchRules {
    const base = rulesFor(this.kind, this.teamSize, rulesOverride(this.kind));
    if (!this.customCfg) return base;
    const c = this.customCfg;
    return {
      ...base, roundsToWin: c.roundsToWin, roundTimeSec: c.roundTimeSec, startHp: c.startHp, barrier: c.barrier,
      ballsPerTeamSize: { ...base.ballsPerTeamSize, [this.teamSize]: c.ballCount },
      shrinkStartFrac: c.shrink ? base.shrinkStartFrac : 2, shrinkEndFrac: c.shrink ? base.shrinkEndFrac : 2,
    };
  }

  private async startMatch(): Promise<void> {
    if (this.stage !== 'select') return;
    const fill = this.opts.fillBots ?? (this.kind === 'unranked' || this.kind === 'bots' || this.kind === 'ffa' || this.kind === 'training');
    const lvl = this.opts.botLevel ?? this.customCfg?.botLevel ?? 'normal';
    for (const s of this.seats) if (!s.userId && !s.isBot && fill) this.makeBot(s, lvl);
    // Eşleştirilmiş ama hiç gelmeyen oyuncular: dereceli maçta terk sayılır ve yerlerine bot oynar (karşı takım haksız kayba uğramasın)
    for (const s of this.seats) if (s.userId && !s.connected && this.opts.roster) { s.leftEarly = true; this.logLine(`gelmedi ${s.name}`); }
    const active = this.seats.filter((s) => s.userId || s.isBot);
    if (!active.length) return;
    if (this.kind !== 'ffa' && this.kind !== 'training' && this.kind !== 'parkour' && this.kind !== 'custom') {
      if (!active.some((s) => s.team === 0) || !active.some((s) => s.team === 1)) { this.broadcast(MsgS.Notice, { level: 'error', text: 'Takımlar eksik' }); return; }
    }
    if (this.kind === 'custom' && (!active.some((s) => s.team === 0) || !active.some((s) => s.team === 1))) {
      this.broadcast(MsgS.Notice, { level: 'warn', text: 'Her iki takımda da en az bir oyuncu veya bot olmalı' });
      return;
    }
    this.stage = 'match';
    const rules = this.buildRules();
    this.matchId = randomUUID();
    // Eğitim modu: hedef mankenleri
    const players: PlayerInfo[] = active.map((s) => ({
      idx: 0, name: s.name, team: s.team, characterId: s.characterId, isBot: s.isBot, botLevel: s.botLevel, userId: s.userId,
      cosmetics: s.cosmetics, connected: s.isBot || s.connected, platform: s.platform,
    }));
    if (this.kind === 'training') {
      for (let i = 0; i < 3; i++) players.push({ idx: 0, name: `HEDEF-${i + 1}`, team: 1, characterId: CHARACTERS[(i * 4 + 5) % 12]!.id, isBot: true, botLevel: 'easy', connected: true, platform: 'bot' });
    }
    // Koltuk → sim indeks eşlemesi
    active.forEach((s, i) => { s.simIdx = i; });
    try {
      this.sim = await MatchSim.create({ matchId: this.matchId, arenaId: this.arenaId, teamSize: this.teamSize, kind: this.kind, rules, seed: this.seed, players });
    } catch (e) {
      await logError('room', 'error', `MatchSim.create başarısız: ${(e as Error).message}`, (e as Error).stack, { roomId: this.roomId });
      this.broadcast(MsgS.Notice, { level: 'error', text: 'Maç başlatılamadı' });
      this.stage = 'select';
      return;
    }
    if (this.disposed) { this.sim.dispose(); this.sim = null; return; }
    for (const s of active) { const si = s.simIdx!; if (s.userId && !s.connected) this.sim.setConnected(si, false); this.sim.setRtt(si, s.rtt); }
    this.recorder = new ReplayRecorder(this.sim, Number(process.env.REPLAY_RECORD_EVERY ?? 2));
    this.startedAtMs = Date.now();
    this.sim.startMatch();
    this.accumulator = 0;
    this.lastLoop = performance.now();
    this.logLine(`maç başladı id=${this.matchId} oyuncular=${players.map((p) => `${p.name}(${p.characterId},T${p.team})`).join(' ')}`);
    for (const c of this.clients) c.send(MsgS.Welcome, this.welcomeFor(c));
    for (const s of active) if (s.userId) void setPresence(s.userId, { status: 'in_match', roomId: this.roomId, since: Date.now() });
    this.broadcastLobby();
    void this.updateMeta();
    await this.lock();
    metrics.matchStarted();
    if (this.opts.roster) this.clock.setTimeout(() => this.checkAbandon(), 1000);
  }

  private simIdxOf(client: Client): number {
    return this.seatOf(client)?.simIdx ?? -1;
  }

  private welcomeFor(client: Client): WelcomeMsg {
    const sim = this.sim!;
    const spectator = (client.userData as { spectator?: boolean })?.spectator ?? true;
    return {
      protocol: PROTOCOL_VERSION, you: spectator ? -1 : this.simIdxOf(client), matchId: this.matchId, arenaId: this.arenaId, teamSize: this.teamSize, kind: this.kind,
      rules: sim.rules, tickRate: TICK_RATE, snapshotRate: TICK_RATE / this.snapshotEvery, serverTick: sim.tick, seed: this.seed, spectator, region: config.region.id,
      players: sim.cfg.players.map((p, i) => ({ ...p, idx: i, connected: sim.players[i]?.info.connected ?? true })),
      spectatorDelayTicks: spectator ? this.spectatorDelayTicks : 0,
    };
  }

  // ─────────────────────────────── Döngü ───────────────────────────────
  private loop(): void {
    const now = performance.now();
    let dt = now - this.lastLoop;
    this.lastLoop = now;
    if (!this.sim || this.stage !== 'match') return;
    if (dt > 250) dt = 250; // süreç duraklaması sonrası sarmal ölümü önle
    this.accumulator += dt;
    const step = 1000 / TICK_RATE;
    let n = 0;
    while (this.accumulator >= step && n < 5) {
      this.accumulator -= step;
      n++;
      this.tick();
      if (!this.sim) return;
    }
    if (n === 5) this.accumulator = 0;
  }

  private tick(): void {
    const sim = this.sim!;
    try {
      sim.step();
    } catch (e) {
      void logError('room', 'fatal', `sim.step hata: ${(e as Error).message}`, (e as Error).stack, { roomId: this.roomId, matchId: this.matchId, tick: sim.tick });
      this.logLine(`HATA ${(e as Error).message}`);
      this.finishMatch(true);
      return;
    }
    metrics.tick(sim.tickTimeMs);
    const ev = sim.events;
    sim.events = [];
    this.recorder?.record(sim, ev);
    for (const e of ev) {
      this.pendingEvents.push(e);
      if (e.t === 'elim') this.logLine(`t=${sim.tick} eleme p${e.p} by p${e.by}`);
      else if (e.t === 'round_end') this.logLine(`t=${sim.tick} tur ${e.r} bitti kazanan=${e.win} (${e.reason}) skor=${sim.score.join('-')}`);
      else if (e.t === 'sudden_death') this.logLine(`t=${sim.tick} ani ölüm`);
    }
    if (sim.tick % this.snapshotEvery === 0 || sim.phase === Phase.MatchEnd) this.sendSnapshots();
    if (sim.phase === Phase.MatchEnd && !this.finished) this.finishMatch(false);
  }

  /** Her takım için ayrı anlık görüntü: rakip görünmez oyuncular (yakınında kimse yoksa) gizlenir. */
  private sendSnapshots(): void {
    const sim = this.sim!;
    const snap = sim.snapshot(this.pendingEvents);
    this.pendingEvents = [];
    const full = encodeSnapshot(snap);
    // İzleyiciler (gecikmeli, filtresiz)
    if (this.clients.some((c) => (c.userData as { spectator?: boolean })?.spectator)) {
      this.spectatorBuffer.push({ tick: snap.tick, data: full });
      while (this.spectatorBuffer.length && this.spectatorBuffer[0]!.tick < snap.tick - this.spectatorDelayTicks - 120) this.spectatorBuffer.shift();
      let sd: unknown[] | null = null;
      for (let i = this.spectatorBuffer.length - 1; i >= 0; i--) if (this.spectatorBuffer[i]!.tick <= snap.tick - this.spectatorDelayTicks) { sd = this.spectatorBuffer[i]!.data; break; }
      if (sd) for (const c of this.clients) if ((c.userData as { spectator?: boolean })?.spectator) c.send(MsgS.Snapshot, [sd, 0]);
    }
    const perTeam = new Map<number, unknown[]>();
    for (const c of this.clients) {
      const idx = this.simIdxOf(c);
      if (idx < 0) continue;
      const p = sim.players[idx];
      if (!p) continue;
      let data = perTeam.get(p.team);
      if (!data) { data = this.filterFor(snap, p.team, full); perTeam.set(p.team, data); }
      const self: SelfState | 0 = sim.selfState(idx);
      c.send(MsgS.Snapshot, [data, self]);
    }
  }

  private filterFor(snap: Snapshot, team: number, full: unknown[]): unknown[] {
    const sim = this.sim!;
    const hidden: number[] = [];
    for (const p of sim.players) {
      if (p.team === team || !p.alive || !sim.hasStatus(p, StatusType.Stealth)) continue;
      const near = sim.players.some((o) => o.team === team && o.alive && distXZ(o.ms.pos, p.ms.pos) < 4);
      if (!near) hidden.push(p.idx);
    }
    if (!hidden.length) return full;
    const s: Snapshot = {
      ...snap,
      players: snap.players.map((pl) => hidden.includes(pl.idx)
        ? { ...pl, pos: { x: 0, y: -100, z: 0 }, vel: { x: 0, y: 0, z: 0 }, flags: pl.flags | PFlag.Hidden, chargeT: 0, actionDir: { x: 0, y: 0, z: 1 } }
        : pl),
      balls: snap.balls.map((b) => (b.state === 1 && hidden.includes(b.owner) ? { ...b, pos: { x: 0, y: -100, z: 0 }, vel: { x: 0, y: 0, z: 0 } } : b)),
      // Görünmez oyuncunun konum ipucu veren olayları (hareket/atılma) takım dışına gönderilmez
      events: snap.events.filter((e) => !((e.t === 'move' || e.t === 'cast') && hidden.includes((e as { p: number }).p))),
    };
    return encodeSnapshot(s);
  }

  // ─────────────────────────────── Bitiş ───────────────────────────────
  private finishMatch(aborted: boolean): void {
    if (this.finished || !this.sim) return;
    this.finished = true;
    this.stage = 'ended';
    const sim = this.sim;
    // Son olayları gönder
    if (!aborted) this.sendSnapshots();
    const result = sim.result();
    const players: MatchRecordPlayer[] = sim.cfg.players.map((p, i) => {
      const seat = this.seats.find((s) => s.simIdx === i);
      return { ...p, idx: i, leftEarly: seat?.leftEarly ?? false, afk: sim.players[i]?.wentAfk ?? false };
    });
    const replay = this.recorder?.finish(result) ?? null;
    let replayPath: string | null = null;
    if (replay && this.kind !== 'training') {
      try {
        mkdirSync(config.replayDir, { recursive: true });
        replayPath = resolve(config.replayDir, `${this.matchId}.ytr.gz`);
        writeFileSync(replayPath, gzipSync(Buffer.from(JSON.stringify(replay)), { level: 6 }));
      } catch (e) {
        replayPath = null;
        void logError('room', 'error', `replay yazılamadı: ${(e as Error).message}`, (e as Error).stack, { matchId: this.matchId });
      }
    }
    this.logLine(`maç bitti skor=${sim.score.join('-')} kazanan=${result?.winner} süre=${Math.round(sim.tick / 60)}s iptal=${aborted}`);
    const persist = async () => {
      let rewards: Record<number, RewardOut> = {};
      if (result) {
        try {
          rewards = await recordMatch(result, players, { replayPath, log: this.log.join('\n'), aborted });
        } catch (e) {
          void logError('room', 'error', `maç kaydı başarısız: ${(e as Error).message}`, (e as Error).stack, { matchId: this.matchId });
        }
      }
      // Dereceli/ derecesiz maçtan ayrılanlara ceza
      if (this.kind === 'ranked' || this.kind === 'unranked') {
        for (const p of players) if (p.leftEarly && p.userId) {
          try { const pen = await applyLeavePenalty(p.userId, this.matchId); this.logLine(`ceza ${p.name}: ${pen.minutes} dk sıra yasağı`); } catch { /* */ }
        }
      }
      this.resultSent = { result, rewards, replayAvailable: !!replayPath };
      this.broadcast(MsgS.Result, this.resultSent);
      for (const s of this.seats) if (s.userId && s.connected) void setPresence(s.userId, { status: this.kind === 'custom' ? 'in_lobby' : 'online', since: Date.now(), roomId: this.kind === 'custom' ? this.roomId : undefined });
      if (this.opts.tournament && result) {
        const { reportTournamentResult } = await import('../services/tournaments');
        await reportTournamentResult(this.opts.tournament.id, this.opts.tournament.matchKey, result, players).catch((e) => logError('room', 'error', `turnuva sonucu: ${(e as Error).message}`));
      }
    };
    void persist();
    sim.dispose();
    this.sim = null;
    this.recorder = null;
    metrics.matchEnded();
    void this.updateMeta();
    if (this.kind !== 'custom') this.clock.setTimeout(() => void this.disconnect(), RESULT_LINGER_SEC * 1000);
  }

  private resetToLobby(): void {
    this.stage = 'select';
    this.finished = false;
    this.resultSent = null;
    this.spectatorBuffer = [];
    this.log = [];
    for (const s of this.seats) {
      if (s.userId && !s.connected) { this.freeSeat(s); continue; }
      s.ready = s.isBot; s.locked = s.isBot; s.leftEarly = false; s.afkTicks = 0;
      delete s.simIdx;
    }
    void this.unlock();
    this.broadcastLobby();
    void this.updateMeta();
  }

  // ─────────────────────────────── Yardımcılar ───────────────────────────────
  private lobbyFor(client: Client | null): LobbyStateMsg {
    const ud = client?.userData as { seat: number; spectator: boolean } | undefined;
    const host = this.seats.find((s) => s.userId === this.hostUserId);
    return {
      stage: this.stage, kind: this.kind, teamSize: this.teamSize, arenaId: this.arenaId, code: this.code, hostIdx: host?.idx ?? -1,
      seats: this.seats.map((s): LobbySeat => ({
        idx: s.idx, team: s.team, name: s.name, userId: s.userId, characterId: s.characterId, locked: s.locked, ready: s.ready, isBot: s.isBot, botLevel: s.botLevel,
        connected: s.connected, platform: s.platform, level: s.level, rank: s.rank, cosmetics: s.cosmetics, partyId: s.partyId,
      })),
      you: ud && !ud.spectator ? ud.seat : -1,
      selectEndsAt: this.stage === 'select' ? this.selectEndsAt : 0,
      config: this.customCfg,
      spectators: this.clients.filter((c) => (c.userData as { spectator?: boolean })?.spectator).length,
      uniquePerTeam: this.uniquePerTeam(),
      region: config.region.id,
    };
  }

  private broadcastLobby(): void {
    for (const c of this.clients) c.send(MsgS.LobbyState, this.lobbyFor(c));
  }

  private async updateMeta(): Promise<void> {
    try {
      await this.setMetadata({
        code: this.code, kind: this.kind, teamSize: this.teamSize, arenaId: this.arenaId, stage: this.stage,
        players: this.seats.filter((s) => s.userId).length, region: config.region.id, host: this.seats.find((s) => s.userId === this.hostUserId)?.name ?? '',
      });
    } catch { /* oda kapanıyor olabilir */ }
  }

  private logLine(s: string): void {
    const line = `${new Date().toISOString()} ${s}`;
    if (this.log.length < 20000) this.log.push(line);
  }

  /** Yönetim paneli için canlı özet. */
  adminSummary() {
    const sim = this.sim;
    return {
      roomId: this.roomId, matchId: this.matchId, kind: this.kind, teamSize: this.teamSize, arenaId: this.arenaId, stage: this.stage, code: this.code,
      tick: sim?.tick ?? 0, score: sim?.score ?? [], round: sim?.round ?? 0, phase: sim?.phase ?? null, tickAvgMs: sim?.tickTimeMs ?? 0,
      players: this.seats.filter((s) => s.userId || s.isBot).map((s) => ({ name: s.name, userId: s.userId, team: s.team, characterId: s.characterId, isBot: s.isBot, connected: s.connected, rtt: s.rtt, violations: s.violations, hp: sim?.players[s.simIdx ?? -1]?.hp })),
      spectators: this.clients.filter((c) => (c.userData as { spectator?: boolean })?.spectator).length,
      startedAt: this.startedAtMs,
    };
  }

  /** Yönetici müdahalesi: maçı iptal et. */
  adminAbort(reason: string): void {
    this.logLine(`YÖNETİCİ İPTALİ: ${reason}`);
    this.broadcast(MsgS.Notice, { level: 'error', text: `Maç yönetici tarafından sonlandırıldı: ${reason}` });
    if (this.sim) this.finishMatch(true);
    else void this.disconnect();
  }

  override onDispose(): void {
    this.disposed = true;
    if (this.sim) { this.finishMatch(true); }
    for (const s of this.seats) if (s.userId && s.connected) void setPresence(s.userId, { status: 'online', since: Date.now() });
    metrics.roomDisposed();
  }
}

