export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const DEFAULT_SNAPSHOT_RATE = 30;
export const PROTOCOL_VERSION = 3;

/** Girdi butonları (bitmask). */
export const Btn = {
  Jump: 1 << 0,
  Sprint: 1 << 1,
  Slide: 1 << 2,
  Dodge: 1 << 3,
  Throw: 1 << 4,
  Catch: 1 << 5,
  Ab1: 1 << 6,
  Ab2: 1 << 7,
  Ab3: 1 << 8,
  Ult: 1 << 9,
  Pass: 1 << 10,
  Dash: 1 << 11,
} as const;
export type BtnName = keyof typeof Btn;
export const ALL_BUTTONS_MASK = (1 << 12) - 1;

/** Rapier çarpışma grupları. */
export const Group = {
  WORLD: 1 << 0,
  PLAYER: 1 << 1,
  BALL: 1 << 2,
  BARRIER: 1 << 3,
  SENSOR: 1 << 4,
} as const;
export const groups = (membership: number, filter: number): number => ((membership & 0xffff) << 16) | (filter & 0xffff);

export const PHYS = {
  playerGravity: 27,
  ballGravity: 13,
  playerRadius: 0.38,
  playerHalfHeight: 0.52, // kapsülün silindir yarı yüksekliği
  playerHeight: 1.8,
  slideHeight: 1.0,
  ballRadius: 0.24,
  ballMass: 0.5,
  ballRestitution: 0.72,
  ballFriction: 0.6,
  walkSpeed: 5.6,
  sprintSpeed: 8.4,
  chargeMoveMul: 0.62,
  airControl: 0.38,
  groundAccel: 70,
  groundDecel: 55,
  iceAccelMul: 0.18,
  jumpVel: 9.6,
  wallJumpVel: 9.0,
  wallJumpPush: 7.5,
  airDashSpeed: 15,
  airDashTicks: 10,
  dashSpeed: 21,
  dashTicks: 10,
  rollSpeed: 11.5,
  rollTicks: 22,
  rollIFrameStart: 3,
  rollIFrameEnd: 16,
  slideSpeedBoost: 3.2,
  slideTicks: 36,
  slideFriction: 6,
  stepHeight: 0.42,
  maxSlopeDeg: 50,
  killY: -30,
  barrierHalfThickness: 0.15,
} as const;

export const BALL = {
  normalSpeed: 28,
  chargedMaxSpeed: 46,
  chargeTicksFull: 54, // 0.9 sn
  jumpThrowSpeedMul: 1.12,
  passSpeed: 24,
  minLiveSpeed: 6.5,
  maxWallBounces: 2,
  maxLiveTicks: 240,
  dragK: 0.0018,
  magnusK: 0.0085,
  catchRadius: 0.95,
  catchConeDeg: 80,
  catchStanceTicks: 22,
  perfectCatchTicks: 7,
  catchCooldownTicks: 30,
  parryTicks: 15,
  pickupRadius: 1.05,
  holdOffset: { x: 0.32, y: 1.22, z: 0.38 },
  releaseOffset: { x: 0.25, y: 1.5, z: 0.75 },
  neutralReach: 0.9,
  stealRange: 2.0,
} as const;

export const DAMAGE = {
  normal: 16,
  charged: 34,
  jump: 20,
  bounce: 22,
  curve: 18,
  wallBounceBonus: 0.1,
  refSpeed: 30,
  heavyThreshold: 28,
  hitstunTicks: 15,
  heavyHitstunTicks: 27,
  knockbackPerDamage: 0.28,
} as const;

export const ENERGY = {
  max: 100,
  regenPerSec: 11,
  dashCost: 18,
  rollCost: 14,
  airDashCost: 16,
  parryCost: 12,
  perfectCatchGain: 25,
  catchGain: 10,
} as const;

export const ULT = {
  max: 100,
  pass: 5,
  catch: 9,
  perfectCatch: 16,
  dodge: 7,
  hitPerDamage: 0.45,
  elimination: 12,
  assist: 6,
  passivePerSec: 0.35,
} as const;

export const COOLDOWNS = {
  dashTicks: 66,
  rollTicks: 54,
  throwRecoveryTicks: 14,
  passRecoveryTicks: 10,
  fakeRecoveryTicks: 16,
  pickupTicks: 6,
} as const;

export const COUNTER_WINDOW_TICKS = 90; // mükemmel yakalama sonrası 1.5 sn
export const COUNTER_SPEED_MUL = 1.25;
export const COUNTER_DAMAGE_MUL = 1.25;
