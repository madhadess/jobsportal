import type { Vec3 } from './math';
import type { InputFrame, PlayerInfo, SimEvent, TeamSize, MatchKind, MatchResult, StatusType, Phase, BotLevel, LoadoutCosmetics } from './types';
import type { MatchRules } from './rules';
import type { ArenaId } from './arenas';

/** Sunucu -> istemci mesaj tipleri */
export const MsgS = {
  Welcome: 'w',
  Snapshot: 's',
  Roster: 'r',
  Pong: 'po',
  Result: 'res',
  Chat: 'ch',
  Notice: 'n',
  LobbyState: 'ls',
  Emote: 'em',
  Kicked: 'kk',
} as const;

/** İstemci -> sunucu mesaj tipleri */
export const MsgC = {
  Input: 'i',
  Ping: 'pi',
  Ready: 'rd',
  PickCharacter: 'pc',
  Chat: 'ch',
  Emote: 'em',
  SwitchTeam: 'st',
  StartMatch: 'sm',
  AddBot: 'ab',
  RemoveBot: 'rb',
  Configure: 'cfg',
  Kick: 'kk',
  Rematch: 'rm',
} as const;

export interface WelcomeMsg {
  protocol: number;
  you: number;              // oyuncu indeksi (-1 = seyirci)
  matchId: string;
  arenaId: ArenaId;
  teamSize: TeamSize;
  kind: MatchKind;
  rules: MatchRules;
  tickRate: number;
  snapshotRate: number;
  serverTick: number;
  seed: number;
  spectator: boolean;
  region: string;
  players: PlayerInfo[];
  spectatorDelayTicks: number;
}

/** Sunucunun yalnızca ilgili istemciye gönderdiği, kendi oyuncusunun tam hareket durumu (uzlaştırma için). */
export type SelfState = [coyote: number, jumpBuf: number, wallT: number, wnx: number, wnz: number, wallLock: number, knockT: number, groundMover: number, prevButtons: number, sprinting: number, onIce: number, airT: number, inputQueue: number,
  /** Yüksek hassasiyetli konum/hız (×10000) — anlık görüntüdeki 1 cm nicemleme uzlaştırmada hata üretmesin */
  px: number, py: number, pz: number, vx: number, vy: number, vz: number, catchCd: number, charging: number, energy: number];
/** Anlık görüntü mesajı: [kodlanmış anlık görüntü, kendi durumu veya 0] */
export type SnapshotMsg = [unknown[], SelfState | 0];

export interface SnapStatus { type: StatusType; ticks: number; mag: number }

export interface SnapPlayer {
  idx: number;
  pos: Vec3; vel: Vec3; yaw: number; pitch: number;
  hp: number; energy: number; ult: number;
  action: number; actionT: number; actionDur: number; actionDir: Vec3;
  flags: number;
  heldBall: number;
  chargeT: number;
  cds: [number, number, number, number];
  dashCd: number; rollCd: number; airJumps: number; airDash: number;
  statuses: SnapStatus[];
  shield: number;
  empower: number;          // aktif güçlendirme şarjı
  empowerAb: number;        // güçlendirmeyi veren yetenek slotu (+1), 0 yok
  ack: number;
  castSlot: number;         // -1 yok
  staticCharge: number;     // 0..100 pasif göstergesi
  counterT: number;
}

export const PFlag = {
  Grounded: 1, Alive: 2, Charging: 4, Catching: 8, IFrames: 16, Sprinting: 32, Stealth: 64, CounterReady: 128,
  WallSlide: 256, Floating: 512, CounterStance: 1024, Afk: 2048, Disconnected: 4096, OnIce: 8192, Parry: 16384,
  /** Sunucu bu oyuncunun konumunu izleyiciden gizledi (görünmezlik; duvar hilesine karşı). */
  Hidden: 32768,
} as const;

export interface SnapBall {
  id: number; pos: Vec3; vel: Vec3; state: number; owner: number; team: number; el: number; kind: number; size: number; temp: boolean; spin: number; perfectOnly: boolean;
}
export interface SnapZone { id: number; ab: string; pos: Vec3; r: number; ticks: number; total: number; team: number; armed: boolean }
export interface SnapWall { id: number; pos: Vec3; yaw: number; w: number; h: number; t: number; hp: number; maxHp: number; team: number }
export interface SnapClone { id: number; owner: number; pos: Vec3; yaw: number; mode: number; t: number }
export interface SnapBreakable { id: number; hp: number }

export interface Snapshot {
  tick: number;
  phase: Phase;
  phaseTicks: number;
  round: number;
  score: number[];
  suddenDeath: boolean;
  zone: { halfX: number; minZ: number; maxZ: number; active: boolean };
  players: SnapPlayer[];
  balls: SnapBall[];
  zones: SnapZone[];
  walls: SnapWall[];
  clones: SnapClone[];
  broken: number[];         // kırılmış nesne id'leri
  events: SimEvent[];
}

// ─────────────── Kompakt kodlama (msgpack üzerinden tamsayı dizileri) ───────────────
const Q = 100;
const qv = (v: Vec3): number[] => [Math.round(v.x * Q), Math.round(v.y * Q), Math.round(v.z * Q)];
const dv = (a: number[], i: number): Vec3 => ({ x: a[i]! / Q, y: a[i + 1]! / Q, z: a[i + 2]! / Q });
const qa = (r: number) => Math.round(r * 1000);
const da = (v: number) => v / 1000;

export function encodeSnapshot(s: Snapshot): unknown[] {
  return [
    s.tick, s.phase, s.phaseTicks, s.round, s.score, 0, s.suddenDeath ? 1 : 0,
    [Math.round(s.zone.halfX * Q), Math.round(s.zone.minZ * Q), Math.round(s.zone.maxZ * Q), s.zone.active ? 1 : 0],
    s.players.map((p) => [
      p.idx, ...qv(p.pos), ...qv(p.vel), qa(p.yaw), qa(p.pitch), Math.round(p.hp * 10), Math.round(p.energy * 10), Math.round(p.ult * 10),
      p.action, p.actionT, p.actionDur, ...qv(p.actionDir), p.flags, p.heldBall, p.chargeT, ...p.cds, p.dashCd, p.rollCd, p.airJumps, p.airDash,
      p.statuses.flatMap((st) => [st.type, st.ticks, Math.round(st.mag * 100)]), p.shield, p.empower, p.empowerAb, p.ack, p.castSlot, Math.round(p.staticCharge), p.counterT,
    ]),
    s.balls.map((b) => [b.id, ...qv(b.pos), ...qv(b.vel), b.state, b.owner, b.team, b.el, b.kind, Math.round(b.size * 100), b.temp ? 1 : 0, Math.round(b.spin * 10), b.perfectOnly ? 1 : 0]),
    s.zones.map((z) => [z.id, z.ab, ...qv(z.pos), Math.round(z.r * Q), z.ticks, z.total, z.team, z.armed ? 1 : 0]),
    s.walls.map((w) => [w.id, ...qv(w.pos), qa(w.yaw), Math.round(w.w * Q), Math.round(w.h * Q), Math.round(w.t * Q), Math.round(w.hp), w.maxHp, w.team]),
    s.clones.map((c) => [c.id, c.owner, ...qv(c.pos), qa(c.yaw), c.mode, c.t]),
    s.broken,
    s.events,
  ];
}

export function decodeSnapshot(a: unknown[]): Snapshot {
  const z = a[7] as number[];
  return {
    tick: a[0] as number, phase: a[1] as Phase, phaseTicks: a[2] as number, round: a[3] as number,
    score: a[4] as number[], suddenDeath: a[6] === 1,
    zone: { halfX: z[0]! / Q, minZ: z[1]! / Q, maxZ: z[2]! / Q, active: z[3] === 1 },
    players: (a[8] as number[][]).map((r) => {
      const st = r[29] as unknown as number[];
      const statuses: SnapStatus[] = [];
      for (let i = 0; i + 2 < st.length; i += 3) statuses.push({ type: st[i] as StatusType, ticks: st[i + 1]!, mag: st[i + 2]! / 100 });
      return {
        idx: r[0]!, pos: dv(r, 1), vel: dv(r, 4), yaw: da(r[7]!), pitch: da(r[8]!), hp: r[9]! / 10, energy: r[10]! / 10, ult: r[11]! / 10,
        action: r[12]!, actionT: r[13]!, actionDur: r[14]!, actionDir: dv(r, 15), flags: r[18]!, heldBall: r[19]!, chargeT: r[20]!,
        cds: [r[21]!, r[22]!, r[23]!, r[24]!], dashCd: r[25]!, rollCd: r[26]!, airJumps: r[27]!, airDash: r[28]!,
        statuses, shield: r[30]!, empower: r[31]!, empowerAb: r[32]!, ack: r[33]!, castSlot: r[34]!, staticCharge: r[35]!, counterT: r[36]!,
      } as SnapPlayer;
    }),
    balls: (a[9] as number[][]).map((r) => ({ id: r[0]!, pos: dv(r, 1), vel: dv(r, 4), state: r[7]!, owner: r[8]!, team: r[9]!, el: r[10]!, kind: r[11]!, size: r[12]! / 100, temp: r[13] === 1, spin: r[14]! / 10, perfectOnly: r[15] === 1 })),
    zones: (a[10] as unknown[][]).map((r) => ({ id: r[0] as number, ab: r[1] as string, pos: dv(r as number[], 2), r: (r[5] as number) / Q, ticks: r[6] as number, total: r[7] as number, team: r[8] as number, armed: r[9] === 1 })),
    walls: (a[11] as number[][]).map((r) => ({ id: r[0]!, pos: dv(r, 1), yaw: da(r[4]!), w: r[5]! / Q, h: r[6]! / Q, t: r[7]! / Q, hp: r[8]!, maxHp: r[9]!, team: r[10]! })),
    clones: (a[12] as number[][]).map((r) => ({ id: r[0]!, owner: r[1]!, pos: dv(r, 2), yaw: da(r[5]!), mode: r[6]!, t: r[7]! })),
    broken: a[13] as number[],
    events: a[14] as SimEvent[],
  };
}

/** Girdi kodlama: [seq, tick, mx*127, mz*127, yaw*1000, pitch*1000, buttons, target] */
export function encodeInput(i: InputFrame): number[] {
  return [i.seq, i.tick, Math.round(i.mx * 127), Math.round(i.mz * 127), qa(i.yaw), qa(i.pitch), i.buttons, i.target];
}

/** Sunucu tarafı doğrulamalı çözme. Geçersiz girdiler null döner. */
export function decodeInput(a: unknown): InputFrame | null {
  if (!Array.isArray(a) || a.length !== 8) return null;
  for (const v of a) if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const [seq, tick, mx, mz, yaw, pitch, buttons, target] = a as number[];
  if (seq! < 0 || seq! > 2 ** 31 || !Number.isInteger(seq)) return null;
  let fx = Math.max(-127, Math.min(127, mx!)) / 127, fz = Math.max(-127, Math.min(127, mz!)) / 127;
  const l = Math.hypot(fx, fz);
  if (l > 1) { fx /= l; fz /= l; }
  const y = yaw! / 1000;
  const p = Math.max(-1.45, Math.min(1.45, pitch! / 1000));
  if (Math.abs(y) > 1000) return null;
  return { seq: seq!, tick: tick! | 0, mx: fx, mz: fz, yaw: y, pitch: p, buttons: buttons! & 0xfff, target: Math.max(-1, Math.min(31, target! | 0)) };
}

export interface RosterMsg { players: PlayerInfo[]; spectators: number; host?: string }
export interface ResultMsg { result: MatchResult; rewards?: Record<number, { xp: number; coins: number; mmrDelta?: number; newMmr?: number; rank?: string }> }

/** Özel oda yapılandırması (oda sahibi değiştirir, sunucu doğrular). */
export interface CustomConfig {
  arenaId: ArenaId; teamSize: TeamSize; roundsToWin: number; roundTimeSec: number; startHp: number; ballCount: number;
  barrier: boolean; shrink: boolean; allowDuplicates: boolean; botLevel: BotLevel; spectators: boolean; ffa: boolean;
}

export interface LobbySeat {
  idx: number; team: number; name: string; userId?: number; characterId: string; locked: boolean; ready: boolean;
  isBot: boolean; botLevel?: BotLevel; connected: boolean; platform?: string; level?: number; rank?: string; cosmetics?: LoadoutCosmetics; partyId?: string;
}

export interface LobbyStateMsg {
  stage: 'select' | 'match' | 'ended';
  kind: MatchKind;
  teamSize: TeamSize;
  arenaId: ArenaId;
  code: string;
  hostIdx: number;
  seats: LobbySeat[];
  you: number;                 // bu istemcinin koltuk indeksi (-1 = seyirci)
  selectEndsAt: number;        // ms (epoch) — 0: zamanlayıcı yok
  config: CustomConfig | null;
  spectators: number;
  uniquePerTeam: boolean;
  region: string;
}

/** Ana bağlantı (hub) — sıra, parti, davet ve bildirimler */
export const HubS = {
  State: 'hs', Notify: 'nt', MatchFound: 'mf', Queue: 'qu', Party: 'pu', Invite: 'inv', Friends: 'fu', Error: 'err', Online: 'on',
} as const;
export const HubC = {
  Queue: 'q', CancelQueue: 'cq', PartyInvite: 'pi', PartyAccept: 'pa', PartyDecline: 'pd', PartyLeave: 'pl', PartyKick: 'pk',
  RoomInvite: 'ri', Status: 'st', Ping: 'pi2',
} as const;

export type QueueMode = 'ranked' | 'unranked' | 'ffa';
export interface QueueRequest { mode: QueueMode; teamSize: TeamSize; region?: string }
export interface QueueStatusMsg { state: 'idle' | 'searching' | 'found'; mode?: QueueMode; teamSize?: TeamSize; since?: number; estimateSec?: number; playersInQueue?: number; window?: number }
export interface PartyMember { userId: number; name: string; level: number; leader: boolean; ready: boolean }
export interface PartyMsg { id: string; members: PartyMember[]; leader: number }
export interface MatchFoundMsg { reservation: unknown; matchId: string; kind: MatchKind; teamSize: TeamSize; arenaId: ArenaId }
export interface InviteMsg { kind: 'party' | 'room'; from: { userId: number; name: string }; partyId?: string; roomId?: string; code?: string; expiresAt: number }
