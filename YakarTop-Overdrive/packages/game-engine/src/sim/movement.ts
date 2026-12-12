/**
 * Paylaşılan hareket simülasyonu. Sunucu (yetkili) ve istemci (tahmin + uzlaştırma) birebir aynı fonksiyonu çalıştırır.
 * Saf veri (MoveState) + girdi + fizik bağlamı => yeni MoveState. Rastgelelik veya duvar saati kullanılmaz.
 */
import { Action, Btn, DT, PHYS, StatusType, getCharacter, pointInBox, type InputFrame, type Vec3 } from '@yt/shared';
import type { ArenaPhysics, Collider } from '@yt/physics';
import { PLAYER_CENTER_OFFSET } from '@yt/physics';

export interface MoveState {
  pos: Vec3; vel: Vec3; yaw: number; pitch: number; grounded: boolean;
  action: Action; actionT: number; actionDur: number; actionDir: Vec3;
  dashCd: number; rollCd: number; airJumps: number; airDash: number;
  coyote: number; jumpBuf: number; wallT: number; wallN: Vec3; wallLock: number; knockT: number;
  groundMover: number; prevButtons: number; sprinting: boolean; onIce: boolean; airT: number;
}

export interface MoveMods {
  speedMul: number;
  rooted: boolean;
  stunned: boolean;
  extraAirJumps: number;
  dashMul: number;
  gravityMul: number;
  iceSpeedMul: number;
  actionMoveMul: number;
  locked: boolean;      // faz izin vermiyor (giriş, geri sayım, maç sonu)
}

export type MoveEvent = 'jump' | 'doublejump' | 'walljump' | 'dash' | 'roll' | 'slide' | 'airdash' | 'land' | 'jumppad' | 'steam' | 'fell';

export const newMoveState = (pos: Vec3, yaw: number): MoveState => ({
  pos: { ...pos }, vel: { x: 0, y: 0, z: 0 }, yaw, pitch: 0, grounded: true,
  action: Action.None, actionT: 0, actionDur: 0, actionDir: { x: 0, y: 0, z: 1 },
  dashCd: 0, rollCd: 0, airJumps: 0, airDash: 0, coyote: 0, jumpBuf: 0, wallT: 0, wallN: { x: 0, y: 0, z: 0 }, wallLock: 0, knockT: 0,
  groundMover: -1, prevButtons: 0, sprinting: false, onIce: false, airT: 0,
});

export const cloneMoveState = (m: MoveState): MoveState => ({
  ...m, pos: { ...m.pos }, vel: { ...m.vel }, actionDir: { ...m.actionDir }, wallN: { ...m.wallN },
});

/** Bir eylem sırasında hareket hızı çarpanı (tahmin için istemci de aynı tabloyu kullanır). */
export function actionMoveMul(action: Action, castSlot: number, characterId: string): number {
  switch (action) {
    case Action.Throw: return 0.55;
    case Action.Pass: return 0.7;
    case Action.Fake: return 0.6;
    case Action.CatchStance: return 0.55;
    case Action.Parry: return 0.4;
    case Action.Pickup: return 1; // yalnızca görsel; istemci tahmini sunucuyla uyumlu kalsın
    case Action.Hitstun: return 0.25;
    case Action.Cast: {
      if (castSlot < 0) return 0.45;
      return getCharacter(characterId).abilities[castSlot]?.moveMulWhileCasting ?? 0.45;
    }
    case Action.Stunned: case Action.Eliminated: case Action.Caught: case Action.Victory: case Action.Intro: return 0;
    default: return 1;
  }
}

export interface ModSource {
  statuses: { type: StatusType; ticks: number; mag: number }[];
  characterId: string;
  charging: boolean;
  action: Action;
  castSlot: number;
  alive: boolean;
}

/** Durum etkilerinden hareket değiştiricilerini hesaplar (sunucu ve istemci ortak). */
export function computeMoveMods(src: ModSource, locked: boolean): MoveMods {
  const ch = getCharacter(src.characterId);
  let speedMul = ch.stats.speedMul;
  let rooted = false, stunned = false, gravityMul = 1;
  let slow = 0, haste = 0;
  for (const s of src.statuses) {
    switch (s.type) {
      case StatusType.Slow: slow = Math.max(slow, s.mag); break;
      case StatusType.Wet: slow = Math.max(slow, s.mag); break;
      case StatusType.Haste: haste = Math.max(haste, s.mag); break;
      case StatusType.Root: rooted = true; break;
      case StatusType.Stun: stunned = true; break;
      case StatusType.Float: gravityMul = Math.min(gravityMul, 0.28); break;
    }
  }
  speedMul *= (1 - Math.min(0.8, slow)) * (1 + haste);
  if (src.charging) speedMul *= PHYS.chargeMoveMul;
  const p = ch.passive.params;
  return {
    speedMul,
    rooted,
    stunned,
    extraAirJumps: p.extraAirJumps ?? 0,
    dashMul: ch.stats.dashMul * (p.dashDistanceMul ?? 1),
    gravityMul,
    iceSpeedMul: p.speedMulOnIce ?? 1,
    actionMoveMul: actionMoveMul(src.action, src.castSlot, src.characterId),
    locked: locked || !src.alive,
  };
}

const isMovementAction = (a: Action) => a === Action.Dash || a === Action.Roll || a === Action.AirDash || a === Action.Slide || a === Action.WallJump;

/** Eylem bittiğinde temizlik. */
function endAction(ms: MoveState): void {
  ms.action = Action.None; ms.actionT = 0; ms.actionDur = 0;
}

export function startAction(ms: MoveState, a: Action, dur: number, dir?: Vec3): void {
  ms.action = a; ms.actionT = 0; ms.actionDur = dur;
  if (dir) ms.actionDir = { ...dir };
}

/** Eylemler hareket kilitliyorsa yeni hareket eylemi başlatılamaz. */
function canStartMove(ms: MoveState, mods: MoveMods): boolean {
  if (mods.locked || mods.stunned) return false;
  switch (ms.action) {
    case Action.None: case Action.Slide: case Action.Throw: case Action.Pass: case Action.CatchStance: case Action.Fake: case Action.Pickup: case Action.WallJump: return true;
    default: return false;
  }
}

function horizontalDir(input: InputFrame, ms: MoveState): Vec3 {
  const l = Math.hypot(input.mx, input.mz);
  if (l > 0.15) return { x: input.mx / l, y: 0, z: input.mz / l };
  return { x: Math.sin(ms.yaw), y: 0, z: Math.cos(ms.yaw) };
}

/**
 * Tek tick hareket adımı. `ctx.phys.updateMovers(t)` ve `refreshQueries()` çağıran tarafından önceden yapılmalıdır.
 */
export function stepMovement(ms: MoveState, input: InputFrame, phys: ArenaPhysics, collider: Collider, tick: number, mods: MoveMods, out?: MoveEvent[]): void {
  const pressed = input.buttons & ~ms.prevButtons;
  ms.prevButtons = input.buttons;
  if (!mods.locked) { ms.yaw = input.yaw; ms.pitch = input.pitch; }
  const timeSec = tick * DT;

  // Zamanlayıcılar
  if (ms.dashCd > 0) ms.dashCd--;
  if (ms.rollCd > 0) ms.rollCd--;
  if (ms.coyote > 0) ms.coyote--;
  if (ms.jumpBuf > 0) ms.jumpBuf--;
  if (ms.wallT > 0) ms.wallT--;
  if (ms.wallLock > 0) ms.wallLock--;
  if (ms.knockT > 0) ms.knockT--;
  if (ms.action !== Action.None) {
    ms.actionT++;
    if (ms.actionDur > 0 && ms.actionT >= ms.actionDur) endAction(ms);
  }

  const wish = { x: input.mx, y: 0, z: input.mz };
  const wishLen = Math.min(1, Math.hypot(wish.x, wish.z));
  if ((pressed & Btn.Jump) !== 0) ms.jumpBuf = 6;

  // ─── Hareket eylemleri başlatma ───
  if (canStartMove(ms, mods) && !mods.rooted) {
    const dir = horizontalDir(input, ms);
    if ((pressed & Btn.Dodge) !== 0) {
      if (ms.grounded && ms.rollCd <= 0) {
        startAction(ms, Action.Roll, PHYS.rollTicks, dir); ms.rollCd = 54; out?.push('roll');
      } else if (!ms.grounded && ms.airDash < 1) {
        startAction(ms, Action.AirDash, PHYS.airDashTicks, dir); ms.airDash++; out?.push('airdash');
      }
    } else if ((pressed & Btn.Dash) !== 0 && ms.dashCd <= 0) {
      startAction(ms, Action.Dash, PHYS.dashTicks, dir); ms.dashCd = 66; out?.push('dash');
    } else if ((pressed & Btn.Slide) !== 0 && ms.grounded && ms.action === Action.None && Math.hypot(ms.vel.x, ms.vel.z) > 4.2) {
      const hv = Math.hypot(ms.vel.x, ms.vel.z);
      startAction(ms, Action.Slide, PHYS.slideTicks, { x: ms.vel.x / hv, y: 0, z: ms.vel.z / hv });
      ms.vel.x += ms.actionDir.x * PHYS.slideSpeedBoost; ms.vel.z += ms.actionDir.z * PHYS.slideSpeedBoost;
      out?.push('slide');
    }
  }

  // Zıplama (tampon + coyote + duvar + çift zıplama)
  const jumpAllowed = !mods.locked && !mods.stunned && !mods.rooted && (ms.action === Action.None || ms.action === Action.Slide || ms.action === Action.Throw || ms.action === Action.Pass || ms.action === Action.CatchStance || ms.action === Action.Fake || ms.action === Action.WallJump);
  if (jumpAllowed && ms.jumpBuf > 0) {
    if (ms.grounded || ms.coyote > 0) {
      ms.vel.y = PHYS.jumpVel; ms.grounded = false; ms.coyote = 0; ms.jumpBuf = 0; ms.groundMover = -1;
      if (ms.action === Action.Slide) endAction(ms);
      out?.push('jump');
    } else if (ms.wallT > 0) {
      ms.vel.x = ms.wallN.x * PHYS.wallJumpPush; ms.vel.z = ms.wallN.z * PHYS.wallJumpPush; ms.vel.y = PHYS.wallJumpVel;
      ms.wallT = 0; ms.wallLock = 12; ms.jumpBuf = 0;
      startAction(ms, Action.WallJump, 14, { x: ms.wallN.x, y: 0, z: ms.wallN.z });
      out?.push('walljump');
    } else if (ms.airJumps < mods.extraAirJumps) {
      ms.vel.y = PHYS.jumpVel * 0.92; ms.airJumps++; ms.jumpBuf = 0;
      out?.push('doublejump');
    }
  }

  // ─── Hız hesaplama ───
  const hazards = phys.layout.hazards;
  ms.onIce = false;
  let snow = false;
  for (const hz of hazards) {
    if (hz.type === 'ice' && pointInBox(ms.pos, hz.c, hz.h, 0.2)) ms.onIce = true;
    if (hz.type === 'snowdrift' && pointInBox(ms.pos, hz.c, hz.h, 0.2)) snow = true;
  }
  const iceFloor = phys.layout.arenaId === 'frozen_kingdom';
  const onIce = ms.onIce;
  const floorSlip = iceFloor && ms.grounded ? 0.7 : 1;
  let maxSpeed: number = (input.buttons & Btn.Sprint) !== 0 && wishLen > 0.3 ? PHYS.sprintSpeed : PHYS.walkSpeed;
  ms.sprinting = maxSpeed === PHYS.sprintSpeed;
  maxSpeed *= mods.speedMul * mods.actionMoveMul * (onIce ? mods.iceSpeedMul * 1.05 : 1) * (snow ? 0.72 : 1);
  if (mods.rooted || mods.stunned || mods.locked) maxSpeed = 0;

  const a = ms.action;
  if (a === Action.Dash) {
    const sp = PHYS.dashSpeed * mods.dashMul;
    ms.vel.x = ms.actionDir.x * sp; ms.vel.z = ms.actionDir.z * sp;
    ms.vel.y = ms.grounded ? 0 : Math.max(ms.vel.y, 0) * 0.5;
  } else if (a === Action.AirDash) {
    ms.vel.x = ms.actionDir.x * PHYS.airDashSpeed; ms.vel.z = ms.actionDir.z * PHYS.airDashSpeed;
    ms.vel.y = 1.5;
  } else if (a === Action.Roll) {
    const k = 1 - (ms.actionT / PHYS.rollTicks) * 0.55;
    ms.vel.x = ms.actionDir.x * PHYS.rollSpeed * k; ms.vel.z = ms.actionDir.z * PHYS.rollSpeed * k;
  } else if (a === Action.Slide) {
    const hv = Math.hypot(ms.vel.x, ms.vel.z);
    const nv = Math.max(0, hv - PHYS.slideFriction * DT);
    if (hv > 1e-4) {
      // hafif yönlendirme
      const steer = 0.06;
      let dx = ms.vel.x / hv, dz = ms.vel.z / hv;
      if (wishLen > 0.2) { dx += (wish.x / wishLen) * steer; dz += (wish.z / wishLen) * steer; const l = Math.hypot(dx, dz); dx /= l; dz /= l; }
      ms.vel.x = dx * nv; ms.vel.z = dz * nv;
    }
    if (nv < 2.5) endAction(ms);
  } else {
    const control = ms.grounded ? 1 : PHYS.airControl * (ms.wallLock > 0 ? 0.3 : 1);
    const knock = ms.knockT > 0 ? 0.2 : 1;
    let accel = PHYS.groundAccel * control * knock, decel = PHYS.groundDecel * control * knock;
    if (onIce && ms.grounded) { accel *= PHYS.iceAccelMul * 1.6; decel *= PHYS.iceAccelMul; }
    accel *= floorSlip; decel *= floorSlip;
    if (!ms.grounded) decel *= 0.25;
    const tx = wishLen > 0.05 ? (wish.x / Math.max(1, wishLen)) * maxSpeed : 0;
    const tz = wishLen > 0.05 ? (wish.z / Math.max(1, wishLen)) * maxSpeed : 0;
    const dvx = tx - ms.vel.x, dvz = tz - ms.vel.z;
    const dl = Math.hypot(dvx, dvz);
    if (dl > 1e-6) {
      const rate = (wishLen > 0.05 && maxSpeed > 0 ? accel : decel) * DT;
      const s = Math.min(1, rate / dl);
      ms.vel.x += dvx * s; ms.vel.z += dvz * s;
    }
  }

  // Yerçekimi ve tehlike bölgeleri (rüzgâr akımı, zıplama pedi, buhar)
  const grav = PHYS.playerGravity * mods.gravityMul;
  if (a !== Action.Dash && a !== Action.AirDash) ms.vel.y -= grav * DT;
  if (ms.vel.y < -38) ms.vel.y = -38;
  for (const hz of hazards) {
    if (hz.type === 'jumppad' && pointInBox(ms.pos, hz.c, hz.h, 0.15) && ms.vel.y <= 0.5) {
      ms.vel.y = hz.power; ms.grounded = false; ms.groundMover = -1; out?.push('jumppad');
    } else if (hz.type === 'updraft' && pointInBox(ms.pos, hz.c, hz.h, 0)) {
      ms.vel.y = Math.min(hz.power, ms.vel.y + 55 * DT); ms.grounded = false;
    } else if (hz.type === 'steam' && pointInBox(ms.pos, hz.c, hz.h, 0.1)) {
      const ph = (((timeSec / (hz.period ?? 4)) + (hz.phase ?? 0)) % 1 + 1) % 1;
      if (ph < 0.22 && ms.vel.y <= 1) { ms.vel.y = hz.power; ms.grounded = false; ms.groundMover = -1; out?.push('steam'); }
    } else if (hz.type === 'lava' && pointInBox(ms.pos, hz.c, hz.h, 0.05) && ms.vel.y <= 0.5) {
      ms.vel.y = 9; ms.grounded = false; // lavdan sıçrama (hasar sunucuda)
    }
  }

  // ─── Fizik çözümü (kinematik karakter denetleyicisi) ───
  const desired = { x: ms.vel.x * DT, y: ms.vel.y * DT, z: ms.vel.z * DT };
  if (ms.groundMover >= 0) {
    const mr = phys.movers.find((m) => m.mover.id === ms.groundMover);
    if (mr) { desired.x += mr.delta.x; desired.y += mr.delta.y; desired.z += mr.delta.z; }
  }
  if (ms.grounded && desired.y > 0 && ms.vel.y <= 0) desired.y = 0;
  collider.setTranslation({ x: ms.pos.x, y: ms.pos.y + PLAYER_CENTER_OFFSET, z: ms.pos.z });
  const kcc = phys.kcc;
  kcc.computeColliderMovement(collider, desired, undefined, phys.playerFilter);
  const mv = kcc.computedMovement();
  const wasGrounded = ms.grounded;
  const fallSpeed = -ms.vel.y;
  ms.pos.x += mv.x; ms.pos.y += mv.y; ms.pos.z += mv.z;
  ms.grounded = kcc.computedGrounded();
  ms.groundMover = -1;
  const n = kcc.numComputedCollisions();
  for (let i = 0; i < n; i++) {
    const c = kcc.computedCollision(i);
    if (!c || !c.collider) continue;
    const nrm = c.normal1;
    if (nrm.y > 0.6) {
      const m = phys.moverByHandle.get(c.collider.handle);
      if (m) ms.groundMover = m.mover.id;
    } else if (Math.abs(nrm.y) < 0.35 && !ms.grounded) {
      const info = phys.info.get(c.collider.handle);
      if (info && info.kind !== 'barrier') {
        const l = Math.hypot(nrm.x, nrm.z) || 1;
        ms.wallN = { x: nrm.x / l, y: 0, z: nrm.z / l }; ms.wallT = 8;
      }
    } else if (nrm.y < -0.6 && ms.vel.y > 0) {
      ms.vel.y = 0; // tavan
    }
  }
  // Engellenen yatay hareketi hızdan çıkar
  if (Math.abs(mv.x - desired.x) > 1e-4 && Math.sign(desired.x) !== 0 && Math.abs(mv.x) < Math.abs(desired.x) * 0.5) ms.vel.x *= 0.2;
  if (Math.abs(mv.z - desired.z) > 1e-4 && Math.sign(desired.z) !== 0 && Math.abs(mv.z) < Math.abs(desired.z) * 0.5) ms.vel.z *= 0.2;

  if (ms.grounded) {
    if (!wasGrounded && fallSpeed > 4) out?.push('land');
    if (ms.vel.y < 0) ms.vel.y = 0;
    ms.coyote = 6; ms.airJumps = 0; ms.airDash = 0; ms.airT = 0;
    if (ms.action === Action.WallJump) endAction(ms);
  } else {
    ms.airT++;
    if (wasGrounded && ms.vel.y <= 0) ms.coyote = 6;
  }
  if (ms.pos.y < phys.layout.killY) out?.push('fell');
  collider.setTranslation({ x: ms.pos.x, y: ms.pos.y + PLAYER_CENTER_OFFSET, z: ms.pos.z });
  void isMovementAction;
}

export function isIFrame(ms: MoveState, rollIMul: number): boolean {
  if (ms.action === Action.Roll) return ms.actionT >= PHYS.rollIFrameStart && ms.actionT <= PHYS.rollIFrameStart + (PHYS.rollIFrameEnd - PHYS.rollIFrameStart) * rollIMul;
  return false;
}
