import type { Element, StatusSpec } from './types';

/** Bir atışa uygulanan değiştiriciler (yetenekler ve pasifler tarafından kullanılır). */
export interface ThrowMod {
  speedMul?: number;
  damageMul?: number;
  flatDamage?: number;          // sabit hasar (verilirse temel hasarı ezer)
  curve?: number;               // ek Magnus dönüşü (rad/s)
  homing?: number;              // derece/sn dönüş hızı
  homingDelayTicks?: number;
  homingTicks?: number;
  pierce?: number;              // delip geçebileceği hedef sayısı
  status?: StatusSpec;          // isabette uygulanır
  explodeRadius?: number;
  explodeDamage?: number;
  extraBounces?: number;        // yerden sekip canlı kalma
  perfectOnly?: boolean;        // yalnızca mükemmel yakalamayla yakalanabilir
  gravityMul?: number;
  sizeMul?: number;
  knockbackMul?: number;
  chain?: { count: number; range: number; damage: number };
  energySteal?: number;
  healOnHit?: number;
  element?: Element;
  instantCharge?: boolean;
  closeRangeBonus?: { range: number; mul: number };
}

export type EffectTarget = 'self' | 'aim' | 'ally_aim';

export type BallFieldMode = 'pull' | 'push' | 'slow' | 'freeze' | 'redirect' | 'boost_allies' | 'deflect_up';

export interface ZoneTick {
  enemyDps?: number;
  allyHps?: number;
  enemyStatus?: StatusSpec;     // içerideyken sürekli yenilenir
  allyStatus?: StatusSpec;
  onArmEnemyStatus?: StatusSpec; // aktifleştiği anda içeridekilere bir kez
  onArmDamage?: number;
  ballField?: { mode: BallFieldMode; strength: number };
  playerForce?: { mode: 'push_out' | 'pull_in' | 'along'; strength: number };
  allyDamageMul?: number;       // içerideki müttefiklerin aldığı hasar çarpanı
}

export type EffectSpec = EffectCore & { delay?: number };

export type EffectCore =
  | { type: 'dash'; distance: number; ticks: number; dir?: 'move' | 'aim' | 'back'; iframes?: boolean; contactDamage?: number; contactKnockback?: number; contactStatus?: StatusSpec; endThrow?: ThrowMod }
  | { type: 'blink'; distance: number; dir?: 'move' | 'aim' | 'back' }
  | { type: 'rewind'; seconds: number }
  | { type: 'leap'; vy: number; forward?: number; floatTicks?: number }
  | { type: 'instant_throw'; mod: ThrowMod; requiresBall: boolean }
  | { type: 'empower'; mod: ThrowMod; charges: number; ticks: number }
  | { type: 'multi_throw'; count: number; spreadDeg: number; mod: ThrowMod; speed: number; pitchDeg?: number; fromAir?: boolean }
  | { type: 'zone'; radius: number; ticks: number; at: EffectTarget; range?: number; armTicks?: number; follow?: boolean; velocity?: number; tick: ZoneTick }
  | { type: 'wall'; width: number; height: number; thickness: number; ticks: number; hp: number; range: number }
  | { type: 'aoe'; radius: number; at: EffectTarget; range?: number; damage: number; knockback: number; status?: StatusSpec; ballEffect?: 'push' | 'launch' | 'deflect'; crossBarrier?: boolean; groundOnly?: boolean }
  | { type: 'heal'; amount: number; radius: number; selfAmount?: number }
  | { type: 'shield'; target: 'self' | 'ally_aim' | 'self_and_nearest' | 'allies'; hits: number; ticks: number; radius?: number }
  | { type: 'status_self'; status: StatusSpec }
  | { type: 'pull_ball'; radius: number }
  | { type: 'clone'; ticks: number; mode: 'runner' | 'stationary'; range?: number }
  | { type: 'counter_stance'; ticks: number; returnMod: ThrowMod }
  | { type: 'mark_target'; range: number; coneDeg: number; status: StatusSpec }
  | { type: 'pass_empower'; mod: ThrowMod; ticks: number }
  | { type: 'hp_cost'; amount: number };

export type AiUse = 'offense' | 'escape' | 'zone' | 'support' | 'defense' | 'ball' | 'mobility';
export type AiCondition = 'enemy_cluster' | 'ally_low' | 'threatened' | 'holding_ball' | 'no_ball' | 'enemy_in_range' | 'ball_nearby' | 'always' | 'self_low' | 'ally_threatened';

export interface AbilityDef {
  id: string;
  name: string;
  slot: 0 | 1 | 2 | 3; // Q, E, F, R(ultimate)
  description: string;
  cooldownSec: number;
  energyCost: number;
  hpCost?: number;
  castTicks: number;            // hazırlık (okunabilir telegraf)
  recoveryTicks: number;
  activeTicks: number;          // etkinin aktif kalma süresi (bilgi amaçlı / zone, buff vb.)
  interruptible: boolean;       // hasar/sersemleme hazırlığı iptal eder mi
  moveMulWhileCasting: number;
  requiresBall?: boolean;
  requiresNoBall?: boolean;
  requiresGround?: boolean;
  damage: number;               // gösterim için temel hasar
  radius: number;               // gösterim için etki alanı
  range: number;
  collision: string;            // çarpışma kuralları (insan-okunur)
  counters: string;             // karşı hamleler
  effects: EffectSpec[];
  element: Element;
  vfx: { style: string; color: string; color2: string; scale?: number };
  sfx: { cast: string; fire: string };
  camera: { shake: number; fovKick: number; slowmo?: boolean };
  anim: 'cast_point' | 'cast_slam' | 'cast_spin' | 'cast_raise' | 'cast_dash' | 'cast_throw' | 'cast_guard' | 'cast_kneel';
  ai: { use: AiUse; when: AiCondition; minRange?: number; maxRange?: number };
}

export interface PassiveDef {
  id: string;
  name: string;
  description: string;
  /** Motorun tanıdığı genel pasif parametreleri. Yeni karakter eklemek motoru değiştirmeyi gerektirmez. */
  params: PassiveParams;
}

export interface PassiveParams {
  chargeRateMul?: number;
  fullChargeStatus?: StatusSpec;
  speedMulOnIce?: number;
  bonusDamageVsSlowed?: number;
  rollIFrameMul?: number;
  stealthAfterDodgeTicks?: number;
  passSpeedMul?: number;
  passHeal?: number;
  knockbackResist?: number;
  hitstunMul?: number;
  dashDistanceMul?: number;
  extraAirJumps?: number;
  airThrowSpeedMul?: number;
  perfectWindowMul?: number;
  counterDamageMul?: number;
  markOnHit?: StatusSpec;
  stillChargeMul?: number;
  stillGravityMul?: number;
  lowHpDamageBonus?: number;
  damageTakenMul?: number;
  autoCurve?: number;
  wetOnHit?: StatusSpec;
  staticCharge?: { ticksToFull: number; mod: { speedMul: number; status: StatusSpec } };
}
