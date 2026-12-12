import type {
  BallState, CharacterDef, Element, InputFrame, PlayerInfo, PlayerMatchStats, StatusType, ThrowKind, ThrowMod, Vec3, ZoneTick, AbilityDef, EffectSpec,
} from '@yt/shared';
import type { Collider, RigidBody } from '@yt/physics';
import type { MoveState } from './movement';

export interface SimStatus { type: StatusType; ticks: number; mag: number; src: number }

export interface Empower { mod: ThrowMod; charges: number; ticks: number; slot: number }

export interface PendingHit { ball: number; dueTick: number; hitTick: number; attacker: number; dir: Vec3; pos: Vec3 }

export interface PendingEffect { due: number; effect: EffectSpec; ability: AbilityDef; aim: Vec3; dir: Vec3 }

export interface SimPlayer {
  idx: number;
  info: PlayerInfo;
  char: CharacterDef;
  team: number;
  ms: MoveState;
  collider: Collider;
  hp: number;
  energy: number;
  ult: number;
  alive: boolean;
  heldBall: number;
  holdT: number;
  chargeT: number;
  charging: boolean;
  catchCd: number;
  catchStamp: number;      // gecikme telafisi için yakalama başlangıç tick'i
  cds: [number, number, number, number];
  castSlot: number;
  castAim: Vec3;
  castDir: Vec3;
  castFired: boolean;
  pendingEffects: PendingEffect[];
  statuses: SimStatus[];
  shield: number;
  shieldT: number;
  empower: Empower | null;
  passEmpower: Empower | null;  // pas ile gelen güçlendirme (alınca empower'a dönüşür)
  counterT: number;            // mükemmel yakalama sonrası karşı atış penceresi
  counterStanceT: number;
  counterMod: ThrowMod | null;
  staticCharge: number;
  dashEndThrow: ThrowMod | null;
  dashContact: { damage: number; knockback: number; status?: { type: StatusType; ticks: number; magnitude?: number }; hit: Set<number> } | null;
  input: InputFrame;
  inputQueue: InputFrame[];
  /** Girdi kuyruğu boş kaldığı ardışık tick sayısı ve bu tick işlenecek girdi adımı (0 = kısa açlıkta beklet) */
  starve: number;
  stepsThisTick: number;
  lastSeq: number;
  lastInputTick: number;
  history: Vec3[];
  lastDamagers: { idx: number; tick: number }[];
  lastPasser: { idx: number; tick: number } | null;
  stats: PlayerMatchStats;
  afkT: number;
  /** AFK nedeniyle yedek bota devredildi mi (maç sonu cezası için) */
  wentAfk: boolean;
  pendingHits: PendingHit[];
  rttTicks: number;
  respawnT: number;
  dodgedBalls: Set<number>;
  roundDamage: number;
  checkpoint: number;
  parkourStart: number;
  parkourTargets: number;
}

export interface SimBall {
  id: number;
  body: RigidBody;
  collider: Collider;
  state: BallState;
  holder: number;
  owner: number;
  team: number;
  kind: ThrowKind;
  el: Element;
  mod: ThrowMod | null;
  damage: number;
  power: number;
  liveT: number;
  liveBounces: number;
  wallBounces: number;
  temp: boolean;
  size: number;
  pierceLeft: number;
  hitSet: Set<number>;
  passTarget: number;
  passEmpower: Empower | null;
  prevPos: Vec3;
  pos: Vec3;
  vel: Vec3;
  curve: number;
  spin: number;
  gravityMul: number;
  homingT: number;
  originPos: Vec3;
  deadT: number;
  respawnT: number;
  spawnPoint: Vec3;
  frozen: boolean;
  fieldFlags: number;
  ignoreTeamT: number;
  catchableAt: number;
  stealCooldown: number;
}

export interface SimZone {
  id: number;
  ability: AbilityDef;
  owner: number;
  team: number;
  pos: Vec3;
  radius: number;
  ticks: number;
  total: number;
  armTicks: number;
  armed: boolean;
  follow: boolean;
  vel: Vec3;
  tick: ZoneTick;
  dpsAcc: Map<number, number>;
  armedHit: Set<number>;
}

export interface SimWall { id: number; owner: number; team: number; pos: Vec3; yaw: number; w: number; h: number; t: number; hp: number; maxHp: number; ticks: number }
export interface SimClone { id: number; owner: number; team: number; pos: Vec3; yaw: number; vel: Vec3; ticks: number; total: number; mode: 'runner' | 'stationary' }
