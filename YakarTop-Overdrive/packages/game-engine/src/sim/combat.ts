/**
 * Savaş sistemi: atış, şarj, falso, pas, yakalama/mükemmel yakalama, top çalma, isabet, hasar, eleme.
 * Tümü sunucuda yetkili olarak çalışır; istemciler yalnızca sonuçları (anlık görüntü + olaylar) görür.
 */
import {
  Action, BALL, BallState, Btn, COUNTER_DAMAGE_MUL, COUNTER_SPEED_MUL, COUNTER_WINDOW_TICKS, DAMAGE, DT, ENERGY, Element, PHYS, StatusType,
  ThrowKind, ULT, add3, clamp01, cross3, dirFromYawPitch, dist3, distXZ, dot3, forwardFromYaw, len3, lerp, norm3, pointInBox, pointSegDistSq, scale3, sub3,
  type ThrowMod, type Vec3,
} from '@yt/shared';
import { startAction, isIFrame } from './movement';
import type { MatchSim } from './match';
import type { SimBall, SimPlayer } from './state';
import { tryCast } from './abilities';

const LIVE_GRAVITY = 0.42;
const PASS_GRAVITY = 0.6;
const ABILITY_BTNS = [Btn.Ab1, Btn.Ab2, Btn.Ab3, Btn.Ult];

export const rightFromYaw = (yaw: number): Vec3 => ({ x: -Math.cos(yaw), y: 0, z: Math.sin(yaw) });
export const chestPoint = (p: SimPlayer): Vec3 => {
  const f = forwardFromYaw(p.ms.yaw);
  return { x: p.ms.pos.x + f.x * 0.3, y: p.ms.pos.y + 1.2, z: p.ms.pos.z + f.z * 0.3 };
};
export const handPoint = (p: SimPlayer): Vec3 => {
  const f = forwardFromYaw(p.ms.yaw), r = rightFromYaw(p.ms.yaw);
  const side = p.char.anim.handed === 'R' ? 1 : -1;
  const h = BALL.holdOffset;
  return { x: p.ms.pos.x + f.x * h.z + r.x * h.x * side, y: p.ms.pos.y + h.y, z: p.ms.pos.z + f.z * h.z + r.z * h.x * side };
};

export function ballOnSide(sim: MatchSim, team: number, pos: Vec3): boolean {
  if (sim.ffa || sim.parkourMode) return true;
  return team === 0 ? pos.z <= BALL.neutralReach : pos.z >= -BALL.neutralReach;
}

// ─────────────────────────── Top yaşam döngüsü ───────────────────────────

export function spawnBall(sim: MatchSim, sp: Vec3, temp = false): SimBall {
  const id = sim.newId();
  const { body, collider } = sim.phys.createBall(id, sp);
  const b: SimBall = {
    id, body, collider, state: BallState.Loose, holder: -1, owner: -1, team: -1, kind: ThrowKind.Normal, el: Element.None, mod: null, damage: 0, power: 0,
    liveT: 0, liveBounces: 0, wallBounces: 0, temp, size: 1, pierceLeft: 0, hitSet: new Set(), passTarget: -1, passEmpower: null,
    prevPos: { ...sp }, pos: { ...sp }, vel: { x: 0, y: 0, z: 0 }, curve: 0, spin: 0, gravityMul: 1, homingT: 0, originPos: { ...sp },
    deadT: 0, respawnT: 0, spawnPoint: { ...sp }, frozen: false, fieldFlags: 0, ignoreTeamT: 0, catchableAt: 0, stealCooldown: 0,
  };
  sim.balls.push(b);
  return b;
}

export function resetBallToSpawn(sim: MatchSim, b: SimBall): void {
  if (b.holder >= 0) { const h = sim.players[b.holder]; if (h) h.heldBall = -1; }
  b.state = BallState.Loose; b.holder = -1; b.owner = -1; b.team = -1; b.mod = null; b.liveT = 0; b.deadT = 0; b.respawnT = 0; b.frozen = false;
  b.curve = 0; b.spin = 0; b.size = 1; b.hitSet.clear(); b.passTarget = -1; b.passEmpower = null; b.fieldFlags = 0; b.el = Element.None;
  b.body.setEnabled(true);
  b.collider.setRadius(PHYS.ballRadius);
  b.body.setTranslation(b.spawnPoint, true);
  b.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  b.body.setGravityScale(1, true);
  b.pos = { ...b.spawnPoint }; b.prevPos = { ...b.spawnPoint }; b.vel = { x: 0, y: 0, z: 0 };
}

function removeTempBall(sim: MatchSim, b: SimBall): void {
  sim.phys.removeBall(b.body, b.collider);
  const i = sim.balls.indexOf(b);
  if (i >= 0) sim.balls.splice(i, 1);
}

export function setBallVel(b: SimBall, v: Vec3): void {
  b.vel = { ...v };
  b.body.setLinvel(v, true);
}

function setState(b: SimBall, s: BallState): void {
  b.state = s;
  if (s !== BallState.Live && s !== BallState.Pass) {
    b.body.setGravityScale(1, true); b.curve = 0; b.passTarget = -1;
  }
  if (s === BallState.Dead) b.deadT = 0;
}

export function giveBall(sim: MatchSim, p: SimPlayer, b: SimBall): void {
  b.state = BallState.Held; b.holder = p.idx; b.team = p.team; b.owner = p.idx;
  b.mod = null; b.size = 1; b.collider.setRadius(PHYS.ballRadius); b.hitSet.clear(); b.curve = 0; b.spin = 0; b.frozen = false; b.fieldFlags = 0; b.el = Element.None;
  b.body.setEnabled(false);
  b.stealCooldown = 30;
  p.heldBall = b.id;
  p.holdT = 0;
  if (b.passEmpower) { p.empower = { ...b.passEmpower }; b.passEmpower = null; }
}

export function dropHeldBall(sim: MatchSim, p: SimPlayer, dead: boolean): void {
  if (p.heldBall < 0) return;
  const b = sim.balls.find((x) => x.id === p.heldBall);
  p.heldBall = -1; p.charging = false; p.chargeT = 0;
  if (!b) return;
  const hp = handPoint(p);
  b.holder = -1;
  b.body.setEnabled(true);
  b.body.setTranslation(hp, true);
  setBallVel(b, { x: p.ms.vel.x * 0.5 + (sim.rng.next() - 0.5) * 2, y: 2.5, z: p.ms.vel.z * 0.5 + (sim.rng.next() - 0.5) * 2 });
  b.pos = hp; b.prevPos = { ...hp };
  setState(b, dead ? BallState.Dead : BallState.Loose);
}

export function updateHeldBalls(sim: MatchSim): void {
  for (const b of sim.balls) {
    if (b.state !== BallState.Held) continue;
    const h = sim.players[b.holder];
    if (!h || !h.alive || h.heldBall !== b.id) { b.holder = -1; b.body.setEnabled(true); setState(b, BallState.Loose); continue; }
    const hp = handPoint(h);
    b.prevPos = b.pos; b.pos = hp; b.vel = { ...h.ms.vel };
    b.body.setTranslation(hp, false);
    if (b.stealCooldown > 0) b.stealCooldown--;
  }
}

// ─────────────────────────── Atış ───────────────────────────

function mergeMod(a: ThrowMod | null, b: ThrowMod | null | undefined): ThrowMod | null {
  if (!b) return a;
  if (!a) return { ...b };
  return {
    ...a, ...b,
    speedMul: (a.speedMul ?? 1) * (b.speedMul ?? 1),
    damageMul: (a.damageMul ?? 1) * (b.damageMul ?? 1),
    knockbackMul: (a.knockbackMul ?? 1) * (b.knockbackMul ?? 1),
    curve: (a.curve ?? 0) + (b.curve ?? 0),
  };
}

const KIND_DAMAGE: Record<number, number> = {
  [ThrowKind.Normal]: DAMAGE.normal, [ThrowKind.Charged]: DAMAGE.charged, [ThrowKind.Jump]: DAMAGE.jump, [ThrowKind.Bounce]: DAMAGE.bounce,
  [ThrowKind.Curve]: DAMAGE.curve, [ThrowKind.Ability]: 18, [ThrowKind.Counter]: 24, [ThrowKind.Pass]: 0,
};

export interface ThrowOpts { power?: number; mod?: ThrowMod | null; kind?: ThrowKind; dir?: Vec3; useEmpower?: boolean; ability?: string; origin?: Vec3; speed?: number; temp?: boolean }

/** Elindeki topu (veya geçici enerji küresini) fırlatır. */
export function doThrow(sim: MatchSim, p: SimPlayer, o: ThrowOpts = {}): SimBall | null {
  let b: SimBall | undefined;
  if (o.temp) b = spawnBall(sim, o.origin ?? handPoint(p), true);
  else b = sim.balls.find((x) => x.id === p.heldBall);
  if (!b) return null;
  const pp = p.char.passive.params;
  let power = clamp01(o.power ?? 0);
  let mod: ThrowMod | null = o.mod ? { ...o.mod } : null;
  let fromEmpower = -1;
  if (o.useEmpower !== false && p.empower && !o.temp) {
    mod = mergeMod(mod, p.empower.mod);
    fromEmpower = p.empower.slot;
    if (--p.empower.charges <= 0) p.empower = null;
  }
  if (mod?.instantCharge) power = 1;
  const grounded = p.ms.grounded;
  let kind = o.kind ?? (o.ability ? ThrowKind.Ability : !grounded ? ThrowKind.Jump : p.ms.pitch < -0.21 ? ThrowKind.Bounce : power > 0.15 ? ThrowKind.Charged : ThrowKind.Normal);
  if (fromEmpower >= 0 && kind !== ThrowKind.Jump && kind !== ThrowKind.Counter) kind = power > 0.15 ? ThrowKind.Charged : kind;
  // Karşı atış penceresi (mükemmel yakalamadan sonra)
  let counterMul = 1;
  if (p.counterT > 0 && !o.temp && kind !== ThrowKind.Counter) {
    counterMul = COUNTER_DAMAGE_MUL * (pp.counterDamageMul ?? 1);
    mod = mergeMod(mod, { speedMul: COUNTER_SPEED_MUL });
    kind = ThrowKind.Counter; p.counterT = 0;
  }
  // Statik yük pasifi
  if (pp.staticCharge && p.staticCharge >= 100 && !o.temp) {
    mod = mergeMod(mod, { speedMul: pp.staticCharge.mod.speedMul, status: pp.staticCharge.mod.status });
    p.staticCharge = 0;
  }
  if (power >= 0.95 && pp.fullChargeStatus && !mod?.status) mod = mergeMod(mod, { status: pp.fullChargeStatus });
  const still = Math.hypot(p.ms.vel.x, p.ms.vel.z) < 1.6;

  // Yön ve falso
  const dir = o.dir ? norm3(o.dir) : dirFromYawPitch(p.ms.yaw, p.ms.pitch);
  let speed = o.speed ?? lerp(BALL.normalSpeed, BALL.chargedMaxSpeed, power);
  speed *= p.char.stats.throwPowerMul * (mod?.speedMul ?? 1);
  if (kind === ThrowKind.Jump) speed *= BALL.jumpThrowSpeedMul * (pp.airThrowSpeedMul ?? 1);
  const right = rightFromYaw(p.ms.yaw);
  const lateral = p.input.mx * right.x + p.input.mz * right.z;
  let curve = lateral * 7 + (mod?.curve ?? 0) * Math.sign(lateral || 1);
  if (pp.autoCurve) curve += pp.autoCurve * Math.sign(lateral || (p.char.anim.handed === 'L' ? -1 : 1));
  if (Math.abs(curve) > 4 && kind === ThrowKind.Normal) kind = ThrowKind.Curve;

  // Hasar
  let damage = mod?.flatDamage ?? (kind === ThrowKind.Charged ? lerp(22, DAMAGE.charged, power) : KIND_DAMAGE[kind] ?? DAMAGE.normal);
  if (mod?.flatDamage === undefined) damage *= mod?.damageMul ?? 1;
  damage *= counterMul;
  damage *= 0.92 + 0.08 * Math.min(2, speed / DAMAGE.refSpeed);

  // Çıkış noktası (duvar içinden atışı önle)
  let origin = o.origin ?? (() => {
    const f = forwardFromYaw(p.ms.yaw);
    const side = p.char.anim.handed === 'R' ? 1 : -1;
    const r = BALL.releaseOffset;
    return { x: p.ms.pos.x + f.x * r.z + right.x * r.x * side, y: p.ms.pos.y + r.y, z: p.ms.pos.z + f.z * r.z + right.z * r.x * side };
  })();
  const chest = { x: p.ms.pos.x, y: p.ms.pos.y + 1.3, z: p.ms.pos.z };
  if (!sim.phys.lineOfSight(chest, origin)) origin = chest;

  b.holder = -1; b.owner = p.idx; b.team = p.team; b.kind = kind; b.mod = mod; b.damage = damage; b.power = power;
  b.el = mod?.element ?? Element.None; b.liveT = 0; b.liveBounces = (kind === ThrowKind.Bounce ? 1 : 0) + (mod?.extraBounces ?? 0); b.wallBounces = 0;
  b.size = mod?.sizeMul ?? 1; b.pierceLeft = mod?.pierce ?? 0; b.hitSet.clear(); b.passTarget = -1; b.curve = curve; b.spin = curve * 3;
  b.gravityMul = (mod?.gravityMul ?? LIVE_GRAVITY) * (power >= 0.95 && still && pp.stillGravityMul ? pp.stillGravityMul : 1);
  b.originPos = { ...origin }; b.homingT = 0; b.frozen = false; b.fieldFlags = 0; b.catchableAt = sim.tick;
  b.collider.setRadius(PHYS.ballRadius * b.size);
  b.body.setEnabled(true);
  b.body.setTranslation(origin, true);
  b.body.setGravityScale(b.gravityMul, true);
  b.body.setAngvel({ x: 0, y: b.spin, z: 0 }, true);
  setBallVel(b, scale3(dir, speed));
  b.pos = { ...origin }; b.prevPos = { ...origin };
  setState(b, BallState.Live);
  b.gravityMul = b.gravityMul; b.body.setGravityScale(b.gravityMul, true);
  if (!o.temp) { p.heldBall = -1; p.charging = false; p.chargeT = 0; }
  if (!o.temp) startAction(p.ms, Action.Throw, 14);
  p.stats.throws++;
  sim.emit({ t: 'throw', p: p.idx, b: b.id, k: kind, pw: Math.round(power * 100) / 100, el: b.el, ab: o.ability });
  if (power > 0.9 || kind === ThrowKind.Counter) sim.emit({ t: 'voice', p: p.idx, line: 'charged' });
  else if (sim.rng.next() < 0.25) sim.emit({ t: 'voice', p: p.idx, line: 'throw' });
  return b;
}

/** Takım arkadaşına pas. */
export function doPass(sim: MatchSim, p: SimPlayer, targetIdx: number, empowerMod: ThrowMod | null = null, empowerTicks = 360): boolean {
  const b = sim.balls.find((x) => x.id === p.heldBall);
  const t = sim.players[targetIdx];
  if (!b || !t || !t.alive || t.team !== p.team || t === p) return false;
  const origin = handPoint(p);
  const speed = BALL.passSpeed * (p.char.passive.params.passSpeedMul ?? 1);
  const g = PHYS.ballGravity * PASS_GRAVITY;
  let aim = chestPoint(t);
  for (let i = 0; i < 2; i++) {
    const T = distXZ(origin, aim) / speed;
    aim = { x: t.ms.pos.x + t.ms.vel.x * T, y: t.ms.pos.y + 1.2, z: t.ms.pos.z + t.ms.vel.z * T };
  }
  const d = distXZ(origin, aim);
  const T = Math.max(0.15, d / speed);
  const dx = (aim.x - origin.x) / d, dz = (aim.z - origin.z) / d;
  const vy = (aim.y - origin.y + 0.5 * g * T * T) / T;
  b.holder = -1; b.owner = p.idx; b.team = p.team; b.kind = ThrowKind.Pass; b.mod = null; b.damage = 0; b.liveT = 0; b.passTarget = targetIdx;
  b.el = empowerMod?.element ?? Element.None; b.curve = 0; b.spin = 0; b.hitSet.clear();
  b.passEmpower = empowerMod ? { mod: empowerMod, charges: 1, ticks: empowerTicks, slot: 2 } : null;
  b.body.setEnabled(true);
  b.body.setTranslation(origin, true);
  b.body.setGravityScale(PASS_GRAVITY, true);
  setBallVel(b, { x: dx * speed, y: vy, z: dz * speed });
  b.pos = { ...origin }; b.prevPos = { ...origin };
  b.state = BallState.Pass;
  p.heldBall = -1; p.charging = false; p.chargeT = 0;
  startAction(p.ms, Action.Pass, 10);
  p.lastPasser = null;
  t.lastPasser = { idx: p.idx, tick: sim.tick };
  p.stats.passes++;
  sim.emit({ t: 'pass', p: p.idx, to: targetIdx, b: b.id });
  return true;
}

/** Nişangaha en yakın takım arkadaşı. */
export function pickPassTarget(sim: MatchSim, p: SimPlayer, hint: number): number {
  const hinted = sim.players[hint];
  if (hinted && hinted.alive && hinted.team === p.team && hinted !== p) return hint;
  const fwd = dirFromYawPitch(p.ms.yaw, 0);
  let best = -1, bestScore = -Infinity;
  for (const t of sim.players) {
    if (t === p || !t.alive || t.team !== p.team) continue;
    const d = sub3(t.ms.pos, p.ms.pos);
    const dist = len3(d);
    const score = dot3(norm3({ x: d.x, y: 0, z: d.z }), fwd) * 2 - dist * 0.03;
    if (score > bestScore) { bestScore = score; best = t.idx; }
  }
  return best;
}

const canThrowIn = (a: Action) => a === Action.None || a === Action.Slide || a === Action.Pickup || a === Action.WallJump || a === Action.Dash || a === Action.AirDash || a === Action.Throw;

/** Hareketten önce çalışan savaş girdisi işleme. */
export function combatPreMove(sim: MatchSim, p: SimPlayer): void {
  const inp = p.input;
  const prev = p.ms.prevButtons;
  const pressed = inp.buttons & ~prev;
  const released = prev & ~inp.buttons;
  const stunned = sim.hasStatus(p, StatusType.Stun) || p.ms.action === Action.Stunned || p.ms.action === Action.Hitstun;
  const a = p.ms.action;

  if (p.heldBall >= 0) {
    const throwReady = canThrowIn(a) && !(a === Action.Throw && p.ms.actionT < 8);
    if ((inp.buttons & Btn.Throw) !== 0 && throwReady && !stunned) {
      if (!p.charging) { p.charging = true; p.chargeT = 0; }
      else {
        let rate = p.char.stats.chargeRateMul * (p.char.passive.params.chargeRateMul ?? 1);
        if (Math.hypot(p.ms.vel.x, p.ms.vel.z) < 1.6 && p.char.passive.params.stillChargeMul) rate *= p.char.passive.params.stillChargeMul;
        p.chargeT = Math.min(BALL.chargeTicksFull + 30, p.chargeT + rate);
      }
    }
    if ((released & Btn.Throw) !== 0 && p.charging && !stunned) {
      const tapT = 8;
      const power = p.chargeT < tapT ? 0 : clamp01((p.chargeT - tapT) / (BALL.chargeTicksFull - tapT));
      doThrow(sim, p, { power });
    } else if ((pressed & Btn.Catch) !== 0 && !stunned) {
      if (p.charging) {
        // Sahte atış
        p.charging = false; p.chargeT = 0;
        startAction(p.ms, Action.Fake, 16);
        sim.emit({ t: 'feint', p: p.idx });
      } else if (p.energy >= ENERGY.parryCost && canThrowIn(a)) {
        p.energy -= ENERGY.parryCost;
        startAction(p.ms, Action.Parry, BALL.parryTicks);
      }
    } else if ((pressed & Btn.Pass) !== 0 && !stunned && canThrowIn(a)) {
      const tgt = pickPassTarget(sim, p, inp.target);
      if (tgt >= 0) doPass(sim, p, tgt);
    }
  } else {
    p.charging = false; p.chargeT = 0;
    if ((pressed & Btn.Catch) !== 0 && !stunned && p.catchCd <= 0 && !sim.hasStatus(p, StatusType.Disarmed) &&
      (a === Action.None || a === Action.Slide || a === Action.Pickup || a === Action.WallJump || a === Action.Throw || a === Action.Pass)) {
      startAction(p.ms, Action.CatchStance, BALL.catchStanceTicks);
      // Gecikme telafisi: istemcinin bastığı tahmini tick (sınırlı)
      const stamp = Math.max(sim.tick - p.rttTicks - 2, Math.min(sim.tick, inp.tick || sim.tick));
      p.catchStamp = stamp;
    }
  }
  // Yakalama duruşu bittiyse bekleme
  if (a === Action.CatchStance && p.ms.actionT + 1 >= BALL.catchStanceTicks) p.catchCd = BALL.catchCooldownTicks;
  // Top çalma: duruş sırasında yakındaki rakipten
  if (p.ms.action === Action.CatchStance && p.heldBall < 0 && p.ms.actionT < 10) trySteal(sim, p);

  // Yetenekler
  if (!stunned) for (let s = 0; s < 4; s++) if ((pressed & ABILITY_BTNS[s]!) !== 0) tryCast(sim, p, s as 0 | 1 | 2 | 3);
}

function trySteal(sim: MatchSim, p: SimPlayer): void {
  const f = forwardFromYaw(p.ms.yaw);
  for (const e of sim.players) {
    if (!e.alive || e.team === p.team || e.heldBall < 0) continue;
    const d = sub3(e.ms.pos, p.ms.pos);
    const dist = Math.hypot(d.x, d.z);
    if (dist > BALL.stealRange || Math.abs(d.y) > 1.4) continue;
    if ((d.x * f.x + d.z * f.z) / (dist || 1) < 0.4) continue;
    const b = sim.balls.find((x) => x.id === e.heldBall);
    if (!b || b.stealCooldown > 0) continue;
    if (e.ms.action === Action.Throw || e.ms.action === Action.Parry) continue;
    e.heldBall = -1; e.charging = false; e.chargeT = 0;
    giveBall(sim, p, b);
    sim.addStatus(e, StatusType.Disarmed, 36, 1, p.idx);
    p.stats.steals++;
    p.ult = Math.min(ULT.max, p.ult + 8);
    p.ms.action = Action.Pickup; p.ms.actionT = 0; p.ms.actionDur = 8;
    sim.emit({ t: 'steal', p: p.idx, from: e.idx, b: b.id });
    return;
  }
}

// ─────────────────────────── Fizik olayları (sekme, çarpışma) ───────────────────────────

export function handleBallEvents(sim: MatchSim): void {
  for (const b of sim.balls) {
    if (b.state === BallState.Held || b.respawnT > 0) continue;
    const t = b.body.translation(), v = b.body.linvel();
    b.pos = { x: t.x, y: t.y, z: t.z }; b.vel = { x: v.x, y: v.y, z: v.z };
  }
  const byCollider = (h: number) => sim.phys.info.get(h);
  sim.eventQueue.drainCollisionEvents((h1, h2, started) => {
    if (!started) return;
    const i1 = byCollider(h1), i2 = byCollider(h2);
    if (!i1 || !i2) return;
    if (i1.kind === 'ball' && i2.kind === 'ball') {
      const a = sim.balls.find((x) => x.id === i1.id), c = sim.balls.find((x) => x.id === i2.id);
      if (a && c && a.state === BallState.Live && c.state === BallState.Live && a.team !== c.team) {
        setState(a, BallState.Dead); setState(c, BallState.Dead);
        sim.emit({ t: 'clash', a: a.id, b: c.id, pos: { x: (a.pos.x + c.pos.x) / 2, y: (a.pos.y + c.pos.y) / 2, z: (a.pos.z + c.pos.z) / 2 } });
      }
      return;
    }
    const ballInfo = i1.kind === 'ball' ? i1 : i2.kind === 'ball' ? i2 : null;
    const other = ballInfo === i1 ? i2 : i1;
    const otherHandle = ballInfo === i1 ? h2 : h1;
    if (!ballInfo) return;
    const b = sim.balls.find((x) => x.id === ballInfo.id);
    if (!b) return;
    // Temas normali
    let ny = 0;
    const c1 = sim.phys.world.getCollider(h1), c2 = sim.phys.world.getCollider(h2);
    if (c1 && c2) sim.phys.world.contactPair(c1, c2, (m) => { const n = m.normal(); ny = Math.abs(n.y); });
    const otherCol = sim.phys.world.getCollider(otherHandle);
    if (ny === 0 && otherCol) {
      // yedek sınıflandırma: topun çarpıştığı yüzeyin yönü
      const ct = otherCol.translation();
      ny = b.pos.y > ct.y + 0.2 && Math.abs(b.vel.y) > 0.5 ? 1 : 0;
    }
    const floor = ny > 0.6;
    const spd = len3(b.vel);
    const wasLive = b.state === BallState.Live;
    if (other.kind === 'wall') {
      const w = sim.walls.find((x) => x.id === other.id);
      if (w && wasLive && w.team !== b.team) { w.hp -= b.damage; }
    }
    if (other.kind === 'breakable') {
      const hp = sim.breakableHp.get(other.id) ?? 0;
      if (hp > 0 && (wasLive || b.state === BallState.Pass)) {
        const nhp = hp - (b.damage || 10);
        sim.breakableHp.set(other.id, nhp);
        if (nhp <= 0) {
          sim.phys.setBreakableEnabled(other.id, false);
          sim.broken.push(other.id);
          sim.emit({ t: 'wall_break', id: other.id, pos: { ...b.pos } });
          const thrower = sim.players[b.owner];
          if (sim.parkourMode && thrower) {
            thrower.parkourTargets++;
            const total = sim.layout.targets?.length ?? 0;
            sim.emit({ t: 'target', p: thrower.idx, id: other.id, left: total - thrower.parkourTargets });
            if (thrower.parkourTargets >= total) sim.emit({ t: 'parkour_done', p: thrower.idx, ticks: sim.tick - thrower.parkourStart });
          }
        }
      }
    }
    if (wasLive) {
      if (floor) {
        if (b.mod?.explodeRadius) explode(sim, b, b.pos, -1);
        if (b.liveBounces > 0) b.liveBounces--;
        else setState(b, b.temp ? BallState.Dead : BallState.Loose);
      } else {
        b.wallBounces++;
        if (b.wallBounces > BALL.maxWallBounces) setState(b, BallState.Dead);
      }
    } else if (b.state === BallState.Dead && floor) {
      setState(b, BallState.Loose);
    } else if (b.state === BallState.Pass && floor) {
      setState(b, BallState.Loose);
    }
    if (spd > 3.5) sim.emit({ t: 'bounce', b: b.id, pos: { ...b.pos }, spd: Math.round(spd), wall: !floor, live: b.state === BallState.Live });
  });
}

// ─────────────────────────── Top–oyuncu etkileşimleri ───────────────────────────

const CAPSULE_R = 0.4;
function capsuleTop(p: SimPlayer): number {
  if (p.ms.action === Action.Slide) return 0.75;
  if (p.ms.action === Action.Roll) return 0.85;
  return 1.5;
}

function catchWindow(p: SimPlayer, sim: MatchSim): { active: boolean; perfect: boolean } {
  if (p.ms.action !== Action.CatchStance) return { active: false, perfect: false };
  const since = sim.tick - Math.min(p.catchStamp, sim.tick - p.ms.actionT);
  const perfTicks = BALL.perfectCatchTicks * (p.char.passive.params.perfectWindowMul ?? 1);
  return { active: true, perfect: since <= perfTicks };
}

function frontal(p: SimPlayer, pt: Vec3, coneDeg: number): boolean {
  const f = forwardFromYaw(p.ms.yaw);
  const dx = pt.x - p.ms.pos.x, dz = pt.z - p.ms.pos.z;
  const l = Math.hypot(dx, dz);
  if (l < 0.35) return true;
  return (dx * f.x + dz * f.z) / l >= Math.cos((coneDeg * Math.PI) / 180);
}

export function ballPlayerInteractions(sim: MatchSim): void {
  // 1) Serbest topları alma
  for (const b of sim.balls) {
    if (b.state !== BallState.Loose || b.temp || b.respawnT > 0) continue;
    let best: SimPlayer | null = null, bestD: number = BALL.pickupRadius;
    for (const p of sim.players) {
      if (!p.alive || p.heldBall >= 0 || sim.hasStatus(p, StatusType.Disarmed)) continue;
      const a = p.ms.action;
      if (!(a === Action.None || a === Action.Slide || a === Action.WallJump || a === Action.Pass || a === Action.Throw || a === Action.CatchStance || a === Action.Dash)) continue;
      if (!ballOnSide(sim, p.team, b.pos)) continue;
      const dy = b.pos.y - p.ms.pos.y;
      if (dy < -0.4 || dy > 1.9) continue;
      const d = distXZ(b.pos, p.ms.pos);
      if (d < bestD || (Math.abs(d - bestD) < 1e-6 && best && p.idx < best.idx)) { best = p; bestD = d; }
    }
    if (best) {
      giveBall(sim, best, b);
      if (best.ms.action === Action.None) startAction(best.ms, Action.Pickup, 6);
      sim.emit({ t: 'pickup', p: best.idx, b: b.id });
    }
  }

  // 2) Canlı / pas topları: yakalama ve isabet (süpürülmüş küre testi)
  for (const b of [...sim.balls]) {
    if (b.state !== BallState.Live && b.state !== BallState.Pass && !(b.state === BallState.Dead && b.deadT > 4)) continue;
    const p0 = b.prevPos, p1 = b.pos;
    const segLen = dist3(p0, p1);
    const n = Math.max(1, Math.ceil(segLen / 0.1));
    const br = PHYS.ballRadius * b.size;
    let resolved = false;
    for (let i = 1; i <= n && !resolved; i++) {
      const pt = { x: p0.x + ((p1.x - p0.x) * i) / n, y: p0.y + ((p1.y - p0.y) * i) / n, z: p0.z + ((p1.z - p0.z) * i) / n };
      // Aynı örnekte birden fazla aday varsa en yakın olan (eşitlikte düşük indeks) kazanır
      let cand: { p: SimPlayer; type: 'catch' | 'hit' | 'counter' | 'parry' | 'grab'; d: number; perfect: boolean } | null = null;
      for (const p of sim.players) {
        if (!p.alive) continue;
        const enemy = p.team !== b.team;
        const chest = chestPoint(p);
        const dChest = dist3(pt, chest);
        if (b.state === BallState.Dead) {
          // Havada ölü topu yakalama (hafif)
          if (p.heldBall < 0 && p.ms.action === Action.CatchStance && dChest <= BALL.catchRadius + br && ballOnSide(sim, p.team, pt)) {
            if (!cand || dChest < cand.d) cand = { p, type: 'grab', d: dChest, perfect: false };
          }
          continue;
        }
        if (b.state === BallState.Pass) {
          const isTarget = p.idx === b.passTarget;
          if (isTarget && p.heldBall < 0 && dChest <= BALL.catchRadius * 1.5 + br) { if (!cand || dChest < cand.d) cand = { p, type: 'catch', d: dChest, perfect: false }; continue; }
          if (enemy && p.heldBall < 0) {
            const cw = catchWindow(p, sim);
            if (cw.active && dChest <= BALL.catchRadius * p.char.stats.catchRadiusMul + br && frontal(p, pt, BALL.catchConeDeg)) { if (!cand || dChest < cand.d) cand = { p, type: 'catch', d: dChest, perfect: cw.perfect }; }
          }
          continue;
        }
        if (!enemy && !(sim.rules.friendlyFire && p.idx !== b.owner)) continue;
        if (b.hitSet.has(p.idx)) continue;
        // Karşı duruş (her şeyi yakalar)
        if (p.counterStanceT > 0 && p.heldBall < 0 && dChest <= BALL.catchRadius * 1.25 + br) { if (!cand || dChest < cand.d) cand = { p, type: 'counter', d: dChest, perfect: true }; continue; }
        // Yakalama
        const cw = catchWindow(p, sim);
        if (cw.active && p.heldBall < 0 && dChest <= BALL.catchRadius * p.char.stats.catchRadiusMul * b.size + br && frontal(p, pt, BALL.catchConeDeg)) {
          if (!cand || dChest < cand.d) cand = { p, type: 'catch', d: dChest, perfect: cw.perfect };
          continue;
        }
        // Topla savuşturma
        if (p.ms.action === Action.Parry && dChest <= 1.0 + br && frontal(p, pt, 70)) { if (!cand || dChest < cand.d) cand = { p, type: 'parry', d: dChest, perfect: false }; continue; }
        // İsabet (kapsül)
        const a0 = { x: p.ms.pos.x, y: p.ms.pos.y + 0.3, z: p.ms.pos.z }, a1 = { x: p.ms.pos.x, y: p.ms.pos.y + capsuleTop(p), z: p.ms.pos.z };
        const { distSq } = pointSegDistSq(pt, a0, a1);
        const rr = CAPSULE_R + br;
        if (distSq <= rr * rr) {
          const d = Math.sqrt(distSq);
          if (!cand || d < cand.d || (Math.abs(d - cand.d) < 1e-6 && p.idx < cand.p.idx)) cand = { p, type: 'hit', d, perfect: false };
        }
      }
      if (!cand) {
        // Kopyalar
        if (b.state === BallState.Live) {
          for (const c of [...sim.clones]) {
            if (c.team === b.team) continue;
            if (dist3(pt, { x: c.pos.x, y: c.pos.y + 1.0, z: c.pos.z }) < 0.6 + br) {
              sim.clones.splice(sim.clones.indexOf(c), 1);
              sim.emit({ t: 'shield', p: c.owner, b: b.id, pos: pt });
              setState(b, BallState.Dead);
              setBallVel(b, { x: -b.vel.x * 0.2, y: 3, z: -b.vel.z * 0.2 });
              resolved = true; break;
            }
          }
        }
        continue;
      }
      resolved = resolveContact(sim, b, cand.p, cand.type, cand.perfect, pt);
    }
  }
}

function resolveContact(sim: MatchSim, b: SimBall, p: SimPlayer, type: 'catch' | 'hit' | 'counter' | 'parry' | 'grab', perfect: boolean, pt: Vec3): boolean {
  const thrower = sim.players[b.owner];
  if (type === 'grab') {
    giveBall(sim, p, b);
    sim.emit({ t: 'pickup', p: p.idx, b: b.id });
    return true;
  }
  if (type === 'catch' && b.state === BallState.Pass && p.idx === b.passTarget) {
    if (b.passEmpower) { p.empower = { ...b.passEmpower }; }
    giveBall(sim, p, b);
    const passer = thrower;
    if (passer) { passer.ult = Math.min(ULT.max, passer.ult + ULT.pass); const heal = passer.char.passive.params.passHeal; if (heal) healPlayer(sim, p, heal); }
    sim.emit({ t: 'catch', p: p.idx, b: b.id, from: b.owner, perfect: false, pos: pt });
    return true;
  }
  if (type === 'catch' && b.mod?.perfectOnly && !perfect) type = 'hit';
  if (type === 'catch' || type === 'counter') {
    if (b.temp) {
      // Enerji küresi yakalanınca dağılır
      removeTempBall(sim, b);
    } else {
      giveBall(sim, p, b);
    }
    p.stats.catches++;
    if (perfect) {
      p.stats.perfectCatches++;
      p.energy = Math.min(ENERGY.max, p.energy + ENERGY.perfectCatchGain);
      p.ult = Math.min(ULT.max, p.ult + ULT.perfectCatch);
      p.counterT = COUNTER_WINDOW_TICKS;
      sim.emit({ t: 'counter_ready', p: p.idx });
      sim.emit({ t: 'voice', p: p.idx, line: 'perfect' });
    } else {
      p.energy = Math.min(ENERGY.max, p.energy + ENERGY.catchGain);
      p.ult = Math.min(ULT.max, p.ult + ULT.catch);
      if (sim.rng.next() < 0.3) sim.emit({ t: 'voice', p: p.idx, line: 'catch' });
    }
    startAction(p.ms, Action.Caught, perfect ? 8 : 12);
    sim.emit({ t: 'catch', p: p.idx, b: b.id, from: b.owner, perfect, pos: pt });
    if (!p.ms.grounded) sim.addHighlight({ tick: sim.tick, kind: 'air_catch', player: p.idx, score: perfect ? 70 : 45, label: `${p.char.name} havada yakaladı` });
    if (type === 'counter' && thrower && !b.temp) {
      // Karşı duruş: anında geri fırlat
      const mod = p.counterMod ?? { speedMul: 1.4, damageMul: 1.3 };
      p.counterStanceT = 0;
      const tgt = chestPoint(thrower);
      const dir = norm3(sub3(tgt, chestPoint(p)));
      p.ms.action = Action.None;
      doThrow(sim, p, { power: 0.8, mod, kind: ThrowKind.Counter, dir, useEmpower: false, ability: 'ren_counter_stance' });
    }
    return true;
  }
  if (type === 'parry') {
    p.stats.parries++;
    setState(b, BallState.Dead);
    setBallVel(b, { x: -b.vel.x * 0.3, y: 5, z: -b.vel.z * 0.3 });
    sim.emit({ t: 'parry', p: p.idx, b: b.id, pos: pt });
    p.ult = Math.min(ULT.max, p.ult + 5);
    return true;
  }
  // İsabet
  if (isIFrame(p.ms, p.char.passive.params.rollIFrameMul ?? 1)) {
    if (!p.dodgedBalls.has(b.id)) {
      p.dodgedBalls.add(b.id);
      p.stats.dodges++;
      p.ult = Math.min(ULT.max, p.ult + ULT.dodge);
      sim.emit({ t: 'dodge', p: p.idx, b: b.id });
      const st = p.char.passive.params.stealthAfterDodgeTicks;
      if (st) sim.addStatus(p, StatusType.Stealth, st, 1, p.idx);
    }
    return false;
  }
  if (p.shield > 0) {
    p.shield--;
    if (p.shield <= 0) p.shieldT = 0;
    b.hitSet.add(p.idx);
    setState(b, BallState.Dead);
    setBallVel(b, { x: -b.vel.x * 0.25, y: 4, z: -b.vel.z * 0.25 });
    sim.emit({ t: 'shield', p: p.idx, b: b.id, pos: pt });
    return true;
  }
  b.hitSet.add(p.idx);
  const dir = norm3({ x: b.vel.x, y: 0, z: b.vel.z });
  // Gecikme telafisi: savunan oyuncunun gecikmesi kadar (sınırlı) bekle, bu sürede damgalı yakalama gelirse yakalamaya çevir
  if (p.rttTicks > 0 && !p.info.isBot && b.state === BallState.Live && !b.temp) {
    p.pendingHits.push({ ball: b.id, dueTick: sim.tick + p.rttTicks, hitTick: sim.tick, attacker: b.owner, dir, pos: pt });
  } else {
    applyHit(sim, b, p, dir, pt);
  }
  if (b.pierceLeft > 0) { b.pierceLeft--; return false; }
  setState(b, b.temp ? BallState.Dead : BallState.Dead);
  setBallVel(b, { x: -b.vel.x * 0.22 + dir.z * 0.5, y: 4.5, z: -b.vel.z * 0.22 - dir.x * 0.5 });
  return true;
}

export function processPendingHits(sim: MatchSim): void {
  for (const p of sim.players) {
    if (!p.pendingHits.length) continue;
    for (let i = p.pendingHits.length - 1; i >= 0; i--) {
      const ph = p.pendingHits[i]!;
      const b = sim.balls.find((x) => x.id === ph.ball);
      // Damgalı yakalama: duruş isabet anını kapsıyorsa yakalama sayılır
      const stanceStart = p.catchStamp;
      const covered = p.ms.action === Action.CatchStance && stanceStart <= ph.hitTick && ph.hitTick - stanceStart <= BALL.catchStanceTicks && p.heldBall < 0;
      if (covered && b) {
        const perfect = ph.hitTick - stanceStart <= BALL.perfectCatchTicks * (p.char.passive.params.perfectWindowMul ?? 1);
        p.pendingHits.splice(i, 1);
        if (b.mod?.perfectOnly && !perfect) { applyHit(sim, b, p, ph.dir, ph.pos); continue; }
        if (b.state !== BallState.Held) {
          b.state = BallState.Live;
          resolveContact(sim, b, p, 'catch', perfect, ph.pos);
        } else {
          sim.emit({ t: 'catch', p: p.idx, b: b.id, from: ph.attacker, perfect, pos: ph.pos });
        }
        continue;
      }
      if (sim.tick >= ph.dueTick) {
        p.pendingHits.splice(i, 1);
        if (b) applyHit(sim, b, p, ph.dir, ph.pos);
      }
    }
  }
}

/** Topun isabeti: hasar, durumlar, geri itme, zincir, patlama. */
export function applyHit(sim: MatchSim, b: SimBall, p: SimPlayer, dir: Vec3, pt: Vec3): void {
  const attacker = sim.players[b.owner];
  let dmg = b.damage * (1 + b.wallBounces * DAMAGE.wallBounceBonus);
  if (attacker) {
    const ap = attacker.char.passive.params;
    if (ap.bonusDamageVsSlowed && (sim.hasStatus(p, StatusType.Slow) || sim.hasStatus(p, StatusType.Root))) dmg *= 1 + ap.bonusDamageVsSlowed;
    if (ap.lowHpDamageBonus) dmg *= 1 + ap.lowHpDamageBonus * clamp01((100 - attacker.hp) / 80);
    if (b.mod?.closeRangeBonus && dist3(b.originPos, pt) <= b.mod.closeRangeBonus.range) dmg *= b.mod.closeRangeBonus.mul;
  }
  const heavy = dmg >= DAMAGE.heavyThreshold;
  const dealt = applyDamage(sim, p, dmg, b.owner, b, dir);
  sim.emit({ t: 'hit', p: p.idx, by: b.owner, b: b.id, dmg: Math.round(dealt), pos: pt, heavy, el: b.el, k: b.kind });
  if (attacker) {
    attacker.stats.hits++;
    if (b.mod?.status) sim.addStatus(p, b.mod.status.type, b.mod.status.ticks, b.mod.status.magnitude ?? 1, attacker.idx);
    const ap = attacker.char.passive.params;
    if (ap.markOnHit) sim.addStatus(p, ap.markOnHit.type, ap.markOnHit.ticks, ap.markOnHit.magnitude ?? 0.1, attacker.idx);
    if (ap.wetOnHit) sim.addStatus(p, ap.wetOnHit.type, ap.wetOnHit.ticks, ap.wetOnHit.magnitude ?? 0.15, attacker.idx);
    if (b.mod?.healOnHit) healPlayer(sim, attacker, b.mod.healOnHit);
    if (b.mod?.energySteal) { const s = Math.min(p.energy, b.mod.energySteal); p.energy -= s; attacker.energy = Math.min(ENERGY.max, attacker.energy + s); }
    if (dist3(b.originPos, pt) > 25) sim.addHighlight({ tick: sim.tick, kind: 'long_shot', player: attacker.idx, score: 40, label: `${attacker.char.name} uzun mesafe isabet` });
    if (b.wallBounces > 0) sim.addHighlight({ tick: sim.tick, kind: 'wall_bank', player: attacker.idx, score: 50 + b.wallBounces * 15, label: `${attacker.char.name} duvardan sektirme` });
  }
  if (b.mod?.explodeRadius) explode(sim, b, pt, p.idx);
  if (b.mod?.chain && attacker) {
    const targets = sim.players.filter((o) => o.alive && o !== p && o.team !== b.team && dist3(o.ms.pos, p.ms.pos) <= b.mod!.chain!.range)
      .sort((x, y) => dist3(x.ms.pos, p.ms.pos) - dist3(y.ms.pos, p.ms.pos)).slice(0, b.mod.chain.count);
    let from = chestPoint(p);
    for (const t of targets) {
      const to = chestPoint(t);
      sim.emit({ t: 'chain', from, to, el: b.el });
      const d = applyDamage(sim, t, b.mod.chain.damage, attacker.idx, null, norm3(sub3(to, from)));
      sim.emit({ t: 'hit', p: t.idx, by: attacker.idx, b: b.id, dmg: Math.round(d), pos: to, heavy: false, el: b.el, k: ThrowKind.Ability });
      from = to;
    }
  }
}

function explode(sim: MatchSim, b: SimBall, pos: Vec3, exclude: number): void {
  if (b.fieldFlags & 8) return; // bir kez
  b.fieldFlags |= 8;
  const r = b.mod?.explodeRadius ?? 0;
  sim.emit({ t: 'explode', pos: { ...pos }, r, el: b.el, p: b.owner });
  for (const o of sim.players) {
    if (!o.alive || o.idx === exclude || o.team === b.team) continue;
    const d = dist3({ x: o.ms.pos.x, y: o.ms.pos.y + 0.9, z: o.ms.pos.z }, pos);
    if (d > r) continue;
    const dmg = (b.mod?.explodeDamage ?? 15) * (1 - 0.5 * (d / r));
    const dir = norm3(sub3(o.ms.pos, pos));
    const dealt = applyDamage(sim, o, dmg, b.owner, null, dir);
    sim.emit({ t: 'hit', p: o.idx, by: b.owner, b: b.id, dmg: Math.round(dealt), pos: chestPoint(o), heavy: false, el: b.el, k: ThrowKind.Ability });
  }
}

export function healPlayer(sim: MatchSim, p: SimPlayer, amount: number): void {
  if (!p.alive) return;
  const before = p.hp;
  p.hp = Math.min(sim.rules.startHp, p.hp + amount);
  if (p.hp > before) sim.emit({ t: 'heal', p: p.idx, amt: Math.round(p.hp - before) });
}

/** Hasar uygula (çarpanlar, sersemleme, geri itme, eleme). Uygulanan hasarı döndürür. */
export function applyDamage(sim: MatchSim, p: SimPlayer, amount: number, attackerIdx: number, b: SimBall | null, dir: Vec3, dot = false): number {
  if (!p.alive || amount <= 0) return 0;
  let mul = 1;
  mul *= 1 - sim.statusMag(p, StatusType.Armor);
  mul *= 1 + sim.statusMag(p, StatusType.Marked);
  mul *= 1 + sim.statusMag(p, StatusType.Exposed);
  mul *= p.char.passive.params.damageTakenMul ?? 1;
  for (const z of sim.zones) {
    if (z.team === p.team && z.armed && z.tick.allyDamageMul !== undefined && distXZ(z.pos, p.ms.pos) <= z.radius) mul *= z.tick.allyDamageMul;
  }
  let dmg = amount * mul;
  if (sim.suddenDeath && sim.rules.suddenDeathLethal && !dot && attackerIdx >= 0) dmg = Math.max(dmg, p.hp);
  if (sim.trainingMode && !p.info.isBot) dmg = Math.min(dmg, p.hp - 1);
  dmg = Math.max(0, Math.min(p.hp, dmg));
  p.hp -= dmg;
  p.stats.damageTaken += dmg;
  const attacker = sim.players[attackerIdx];
  if (attacker && attacker !== p) {
    attacker.stats.damage += dmg;
    attacker.roundDamage += dmg;
    attacker.ult = Math.min(ULT.max, attacker.ult + dmg * ULT.hitPerDamage);
    p.lastDamagers.push({ idx: attacker.idx, tick: sim.tick });
    if (p.lastDamagers.length > 6) p.lastDamagers.shift();
  }
  if (!dot && dmg > 0) {
    const pp = p.char.passive.params;
    const kb = dmg * DAMAGE.knockbackPerDamage * (b?.mod?.knockbackMul ?? 1) * (1 - (pp.knockbackResist ?? 0));
    p.ms.vel.x += dir.x * kb; p.ms.vel.z += dir.z * kb;
    if (p.ms.grounded) p.ms.vel.y = Math.max(p.ms.vel.y, 2.5 + kb * 0.15);
    p.ms.knockT = 12;
    const heavy = dmg >= DAMAGE.heavyThreshold;
    if (p.ms.action !== Action.Stunned) {
      // Hazırlık iptali
      if (p.ms.action === Action.Cast && p.castSlot >= 0 && !p.castFired) {
        const ab = p.char.abilities[p.castSlot]!;
        if (ab.interruptible) {
          p.cds[p.castSlot] = Math.round(ab.cooldownSec * 60 * 0.5);
          p.energy = Math.min(ENERGY.max, p.energy + ab.energyCost * 0.5);
          sim.emit({ t: 'cast', p: p.idx, ab: ab.id, slot: p.castSlot, phase: 'cancel', pos: { ...p.ms.pos }, dir: { ...p.castDir } });
          p.castSlot = -1;
          startAction(p.ms, Action.Hitstun, Math.round((heavy ? DAMAGE.heavyHitstunTicks : DAMAGE.hitstunTicks) * (pp.hitstunMul ?? 1)));
        }
      } else if (p.ms.action !== Action.Cast && p.counterStanceT <= 0) {
        startAction(p.ms, Action.Hitstun, Math.round((heavy ? DAMAGE.heavyHitstunTicks : DAMAGE.hitstunTicks) * (pp.hitstunMul ?? 1)));
      }
    }
    p.charging = false; p.chargeT = 0;
    if (heavy && p.heldBall >= 0) dropHeldBall(sim, p, false);
    if (sim.rng.next() < 0.35) sim.emit({ t: 'voice', p: p.idx, line: 'hit' });
  }
  if (p.hp <= 0.001) eliminate(sim, p, attackerIdx);
  return dmg;
}

function eliminate(sim: MatchSim, p: SimPlayer, killerIdx: number): void {
  p.hp = 0; p.alive = false;
  dropHeldBall(sim, p, false);
  startAction(p.ms, Action.Eliminated, 0);
  p.charging = false; p.castSlot = -1; p.counterStanceT = 0; p.statuses = []; p.shield = 0; p.pendingHits = [];
  p.stats.deaths++;
  const killer = sim.players[killerIdx];
  let assist = -1;
  if (killer && killer !== p) {
    killer.stats.eliminations++;
    killer.ult = Math.min(ULT.max, killer.ult + ULT.elimination);
    const recent = [...p.lastDamagers].reverse().find((d) => d.idx !== killer.idx && sim.tick - d.tick < 300);
    if (recent) assist = recent.idx;
    else if (killer.lastPasser && sim.tick - killer.lastPasser.tick < 180 && killer.lastPasser.idx !== killer.idx) assist = killer.lastPasser.idx;
    if (assist >= 0) { const a = sim.players[assist]!; a.stats.assists++; a.ult = Math.min(ULT.max, a.ult + ULT.assist); }
    if (sim.rng.next() < 0.6) sim.emit({ t: 'voice', p: killer.idx, line: 'elim' });
    // Öne çıkan anlar
    const recentElims = sim.highlights.filter((h) => h.player === killer.idx && h.kind === 'multi_elim' && sim.tick - h.tick < 240).length;
    const elimsByKiller = (killer as SimPlayer & { _elimTicks?: number[] });
    elimsByKiller._elimTicks = [...(elimsByKiller._elimTicks ?? []).filter((t) => sim.tick - t < 240), sim.tick];
    if (elimsByKiller._elimTicks.length >= 2 && recentElims === 0) sim.addHighlight({ tick: sim.tick, kind: 'multi_elim', player: killer.idx, score: 60 + 30 * elimsByKiller._elimTicks.length, label: `${killer.char.name} çoklu eleme (${elimsByKiller._elimTicks.length})` });
    const aliveMates = sim.players.filter((o) => o.alive && o.team === killer.team).length;
    if (aliveMates === 1 && sim.cfg.teamSize > 1) sim.addHighlight({ tick: sim.tick, kind: 'clutch', player: killer.idx, score: 80, label: `${killer.char.name} son adam!` });
  }
  sim.emit({ t: 'elim', p: p.idx, by: killerIdx, assist });
  if (sim.trainingMode && p.info.isBot) p.respawnT = 120;
}

// ─────────────────────────── Top güncelleme (sürükleme, falso, takip, durumlar) ───────────────────────────

export function updateBalls(sim: MatchSim): void {
  const L = sim.layout;
  for (const b of [...sim.balls]) {
    if (b.state === BallState.Held) continue;
    if (b.respawnT > 0) {
      if (--b.respawnT <= 0) resetBallToSpawn(sim, b);
      continue;
    }
    let v = { ...b.vel };
    const spd = len3(v);
    if (b.state === BallState.Live || b.state === BallState.Pass) {
      b.liveT++;
      if (!b.frozen && spd > 0.1) {
        // Hava sürtünmesi
        const drag = BALL.dragK * spd;
        v = { x: v.x - v.x * drag * DT * 60 * DT, y: v.y - v.y * drag * DT * 60 * DT, z: v.z - v.z * drag * DT * 60 * DT };
        // Magnus benzeri yanal kuvvet (falso)
        if (Math.abs(b.curve) > 0.05 && b.state === BallState.Live) {
          const side = norm3(cross3(v, { x: 0, y: 1, z: 0 }));
          v = add3(v, scale3(side, b.curve * DT * (0.6 + spd / 60)));
          b.curve *= 0.985;
        }
        // Hedef takibi
        const m = b.mod;
        if (m?.homing && b.state === BallState.Live && b.liveT >= (m.homingDelayTicks ?? 0) && b.liveT < (m.homingDelayTicks ?? 0) + (m.homingTicks ?? 60)) {
          const vd = norm3(v);
          let best: SimPlayer | null = null, bestDot = Math.cos((60 * Math.PI) / 180);
          for (const o of sim.players) {
            if (!o.alive || o.team === b.team || sim.hasStatus(o, StatusType.Stealth)) continue;
            const to = norm3(sub3(chestPoint(o), b.pos));
            const dd = dot3(to, vd);
            if (dd > bestDot) { bestDot = dd; best = o; }
          }
          if (best) {
            const to = norm3(sub3(chestPoint(best), b.pos));
            const maxTurn = (m.homing * Math.PI) / 180 * DT;
            const ang = Math.acos(Math.max(-1, Math.min(1, dot3(vd, to))));
            const t = ang > 1e-4 ? Math.min(1, maxTurn / ang) : 1;
            const nd = norm3({ x: vd.x + (to.x - vd.x) * t, y: vd.y + (to.y - vd.y) * t, z: vd.z + (to.z - vd.z) * t });
            v = scale3(nd, len3(v));
          }
        }
      }
      if (b.state === BallState.Live && (len3(v) < BALL.minLiveSpeed || b.liveT > BALL.maxLiveTicks)) setState(b, b.pos.y < 0.6 ? BallState.Loose : BallState.Dead);
      if (b.state === BallState.Pass && b.liveT > 150) setState(b, BallState.Loose);
      setBallVel(b, v);
    } else if (b.state === BallState.Dead) {
      b.deadT++;
      if (b.deadT > 90 || (spd < 2 && b.pos.y < 0.6)) setState(b, BallState.Loose);
    }
    if (b.temp && b.state !== BallState.Live && b.state !== BallState.Pass) { removeTempBall(sim, b); continue; }
    b.spin *= 0.99;
    // Oyun dışı / tehlike
    let out = b.pos.y < L.killY || Math.abs(b.pos.x) > L.halfX + 6 || Math.abs(b.pos.z) > L.depth + 6;
    if (!out) for (const hz of L.hazards) if ((hz.type === 'lava' || hz.type === 'void') && pointInBox(b.pos, hz.c, hz.h, 0) && b.state !== BallState.Live) out = true;
    if (b.state === BallState.Loose && sim.outsideZone(b.pos)) { b.deadT++; if (b.deadT > 180) out = true; }
    if (out) {
      if (b.temp) { removeTempBall(sim, b); continue; }
      b.respawnT = Math.round(sim.rules.ballRespawnSec * 60);
      b.state = BallState.Dead; b.body.setEnabled(false);
      b.pos = { x: b.spawnPoint.x, y: -50, z: b.spawnPoint.z };
    }
  }
}

export { lerp };
