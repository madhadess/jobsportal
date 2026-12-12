/**
 * Veri odaklı yetenek yürütücüsü. Karakter dosyalarındaki EffectSpec ilkelleri burada genel olarak çalıştırılır;
 * yeni bir karakter eklemek için yalnızca veri tanımlamak yeterlidir.
 * Tüm doğrulamalar (bekleme süresi, enerji, durum, faz) sunucu tarafında yapılır.
 */
import {
  Action, BallState, DT, ENERGY, PHYS, StatusType, ThrowKind, ULT, dirFromYawPitch, dist3, distXZ, dot3, forwardFromYaw, len3, norm3, sub3,
  type AbilityDef, type EffectSpec, type Vec3,
} from '@yt/shared';
import { PLAYER_CENTER_OFFSET } from '@yt/physics';
import { startAction } from './movement';
import type { MatchSim } from './match';
import type { SimPlayer, SimZone } from './state';
import { applyDamage, chestPoint, doPass, doThrow, giveBall, healPlayer, pickPassTarget, setBallVel, ballOnSide } from './combat';

const castableFrom = (a: Action) => a === Action.None || a === Action.Slide || a === Action.Pickup || a === Action.WallJump || a === Action.Throw || a === Action.Pass;

export type CastFail = 'cooldown' | 'energy' | 'ult' | 'silenced' | 'busy' | 'ball' | 'noball' | 'ground' | 'dead' | null;

/** Yetenek kullanım doğrulaması (sunucu tarafı). */
export function canCast(sim: MatchSim, p: SimPlayer, slot: 0 | 1 | 2 | 3): CastFail {
  const ab = p.char.abilities[slot];
  if (!ab || !p.alive) return 'dead';
  if (!sim.rules.allowAbilities) return 'silenced';
  if (sim.hasStatus(p, StatusType.Silence) || sim.hasStatus(p, StatusType.Stun)) return 'silenced';
  if (p.cds[slot]! > 0) return 'cooldown';
  if (slot === 3 ? p.ult < ULT.max : p.energy < ab.energyCost) return slot === 3 ? 'ult' : 'energy';
  if (ab.hpCost && p.hp <= ab.hpCost + 1) return 'energy';
  if (!castableFrom(p.ms.action)) return 'busy';
  if (ab.requiresBall && p.heldBall < 0) return 'ball';
  if (ab.requiresNoBall && p.heldBall >= 0) return 'noball';
  if (ab.requiresGround && !p.ms.grounded) return 'ground';
  return null;
}

/** Nişan noktası: göz hizasından nişan ışını; menzil içinde yere değdiği nokta veya menzil sonundaki zemin. */
export function aimPoint(sim: MatchSim, p: SimPlayer, range: number): Vec3 {
  const eye = { x: p.ms.pos.x, y: p.ms.pos.y + 1.6, z: p.ms.pos.z };
  const d = dirFromYawPitch(p.ms.yaw, p.ms.pitch);
  const hitDist = sim.phys.rayDist(eye, d, range);
  let pt = { x: eye.x + d.x * hitDist, y: eye.y + d.y * hitDist, z: eye.z + d.z * hitDist };
  const gy = sim.phys.groundHeight(pt.x, pt.z, pt.y + 0.5);
  pt = { x: pt.x, y: gy ?? 0, z: pt.z };
  // Alan sınırları içinde tut
  pt.x = Math.max(-sim.layout.halfX + 0.5, Math.min(sim.layout.halfX - 0.5, pt.x));
  pt.z = Math.max(-sim.layout.depth + 0.5, Math.min(sim.layout.depth - 0.5, pt.z));
  return pt;
}

export function tryCast(sim: MatchSim, p: SimPlayer, slot: 0 | 1 | 2 | 3): boolean {
  if (canCast(sim, p, slot)) return false;
  const ab = p.char.abilities[slot]!;
  if (slot === 3) p.ult = 0; else p.energy -= ab.energyCost;
  p.cds[slot] = Math.round(ab.cooldownSec * 60);
  p.castSlot = slot;
  p.castFired = false;
  p.castDir = dirFromYawPitch(p.ms.yaw, p.ms.pitch);
  p.castAim = aimPoint(sim, p, ab.range || 12);
  p.charging = false;
  startAction(p.ms, Action.Cast, ab.castTicks + ab.recoveryTicks + 1, p.castDir);
  p.stats.abilitiesUsed++;
  if (slot === 3) p.stats.ultsUsed++;
  sim.emit({ t: 'cast', p: p.idx, ab: ab.id, slot, phase: 'start', pos: { ...p.castAim }, dir: { ...p.castDir } });
  sim.emit({ t: 'voice', p: p.idx, line: slot === 3 ? 'ultimate' : 'ability' });
  if (slot === 3) sim.addHighlight({ tick: sim.tick, kind: 'ultimate', player: p.idx, score: 55, label: `${p.char.name}: ${ab.name}` });
  if (ab.castTicks === 0) fireAbility(sim, p, ab);
  return true;
}

function fireAbility(sim: MatchSim, p: SimPlayer, ab: AbilityDef): void {
  p.castFired = true;
  // Hazırlık süresince nişan güncellensin (oyuncu döndükçe)
  if (ab.castTicks > 0) { p.castDir = dirFromYawPitch(p.ms.yaw, p.ms.pitch); p.castAim = aimPoint(sim, p, ab.range || 12); }
  sim.emit({ t: 'cast', p: p.idx, ab: ab.id, slot: p.castSlot, phase: 'fire', pos: { ...p.castAim }, dir: { ...p.castDir } });
  for (const e of ab.effects) {
    if (e.delay) p.pendingEffects.push({ due: sim.tick + e.delay, effect: e, ability: ab, aim: { ...p.castAim }, dir: { ...p.castDir } });
    else runEffect(sim, p, ab, e, p.castAim, p.castDir);
  }
}

export function updateAbilities(sim: MatchSim): void {
  for (const p of sim.players) {
    if (!p.alive) { p.castSlot = -1; continue; }
    if (p.ms.action === Action.Cast && p.castSlot >= 0) {
      const ab = p.char.abilities[p.castSlot]!;
      if (!p.castFired && p.ms.actionT + 1 >= ab.castTicks) fireAbility(sim, p, ab);
    } else if (p.castSlot >= 0 && p.ms.action !== Action.Dash && p.ms.action !== Action.Cast) {
      p.castSlot = -1;
    }
    for (let i = p.pendingEffects.length - 1; i >= 0; i--) {
      const pe = p.pendingEffects[i]!;
      if (sim.tick >= pe.due) { p.pendingEffects.splice(i, 1); runEffect(sim, p, pe.ability, pe.effect, pe.aim, pe.dir); }
    }
    if (p.counterStanceT > 0 && --p.counterStanceT <= 0) p.counterMod = null;
    // Yetenek hücumu: temas hasarı ve hücum sonu atış
    if (p.ms.action === Action.Dash && p.dashContact) {
      for (const e of sim.players) {
        if (!e.alive || e.team === p.team || p.dashContact.hit.has(e.idx)) continue;
        if (dist3(e.ms.pos, p.ms.pos) < 1.3) {
          p.dashContact.hit.add(e.idx);
          const dir = norm3(sub3(e.ms.pos, p.ms.pos));
          applyDamage(sim, e, p.dashContact.damage, p.idx, null, dir);
          e.ms.vel.x += dir.x * p.dashContact.knockback; e.ms.vel.z += dir.z * p.dashContact.knockback;
          if (p.dashContact.status) sim.addStatus(e, p.dashContact.status.type, p.dashContact.status.ticks, p.dashContact.status.magnitude ?? 1, p.idx);
          sim.emit({ t: 'hit', p: e.idx, by: p.idx, b: -1, dmg: Math.round(p.dashContact.damage), pos: chestPoint(e), heavy: false, el: p.char.element, k: ThrowKind.Ability });
        }
      }
    }
    if (p.dashEndThrow && p.ms.action !== Action.Dash) {
      const mod = p.dashEndThrow;
      p.dashEndThrow = null; p.dashContact = null;
      if (p.heldBall >= 0) doThrow(sim, p, { power: 0.7, mod, ability: 'dash_throw' });
    } else if (p.dashContact && p.ms.action !== Action.Dash) p.dashContact = null;
  }
}

function effectDir(p: SimPlayer, which: 'move' | 'aim' | 'back' | undefined, aimDir: Vec3): Vec3 {
  if (which === 'move') {
    const l = Math.hypot(p.input.mx, p.input.mz);
    if (l > 0.2) return { x: p.input.mx / l, y: 0, z: p.input.mz / l };
  }
  const f = forwardFromYaw(p.ms.yaw);
  if (which === 'back') return { x: -f.x, y: 0, z: -f.z };
  const l = Math.hypot(aimDir.x, aimDir.z) || 1;
  return { x: aimDir.x / l, y: 0, z: aimDir.z / l };
}

function teleport(sim: MatchSim, p: SimPlayer, delta: Vec3): void {
  const from = { ...p.ms.pos };
  // Duvar/bariyer içinden geçmeyi önlemek için KCC ile süpür
  p.collider.setTranslation({ x: p.ms.pos.x, y: p.ms.pos.y + PLAYER_CENTER_OFFSET + 0.05, z: p.ms.pos.z });
  sim.phys.kcc.computeColliderMovement(p.collider, delta, undefined, sim.phys.playerFilter);
  const mv = sim.phys.kcc.computedMovement();
  p.ms.pos = { x: p.ms.pos.x + mv.x, y: p.ms.pos.y + mv.y + 0.05, z: p.ms.pos.z + mv.z };
  p.collider.setTranslation({ x: p.ms.pos.x, y: p.ms.pos.y + PLAYER_CENTER_OFFSET, z: p.ms.pos.z });
  sim.emit({ t: 'blink', p: p.idx, from, to: { ...p.ms.pos } });
}

function allies(sim: MatchSim, p: SimPlayer): SimPlayer[] { return sim.players.filter((o) => o.alive && o.team === p.team); }
function enemies(sim: MatchSim, p: SimPlayer): SimPlayer[] { return sim.players.filter((o) => o.alive && o.team !== p.team); }

function runEffect(sim: MatchSim, p: SimPlayer, ab: AbilityDef, e: EffectSpec, aim: Vec3, aimDir: Vec3): void {
  if (!p.alive) return;
  switch (e.type) {
    case 'dash': {
      const d = effectDir(p, e.dir, aimDir);
      const ch = p.char;
      const dashMul = ch.stats.dashMul * (ch.passive.params.dashDistanceMul ?? 1);
      const speed = e.distance / (e.ticks * DT);
      const scale = speed / (PHYS.dashSpeed * dashMul);
      startAction(p.ms, Action.Dash, e.ticks, { x: d.x * scale, y: 0, z: d.z * scale });
      p.castSlot = ab.slot;
      if (e.contactDamage) p.dashContact = { damage: e.contactDamage, knockback: e.contactKnockback ?? 6, status: e.contactStatus, hit: new Set() };
      if (e.endThrow) p.dashEndThrow = e.endThrow;
      sim.emit({ t: 'move', p: p.idx, m: 'dash' });
      break;
    }
    case 'blink': {
      const d = effectDir(p, e.dir, aimDir);
      teleport(sim, p, { x: d.x * e.distance, y: 0.0, z: d.z * e.distance });
      break;
    }
    case 'rewind': {
      const back = Math.round(e.seconds * 60);
      const target = p.history[Math.max(0, p.history.length - 1 - back)];
      if (target) {
        const from = { ...p.ms.pos };
        p.ms.pos = { ...target }; p.ms.vel = { x: 0, y: 0, z: 0 };
        p.collider.setTranslation({ x: target.x, y: target.y + PLAYER_CENTER_OFFSET, z: target.z });
        sim.emit({ t: 'blink', p: p.idx, from, to: { ...target } });
      }
      break;
    }
    case 'leap': {
      const f = forwardFromYaw(p.ms.yaw);
      p.ms.vel.y = e.vy; p.ms.grounded = false; p.ms.groundMover = -1;
      if (e.forward) { p.ms.vel.x += f.x * e.forward; p.ms.vel.z += f.z * e.forward; }
      if (e.floatTicks) sim.addStatus(p, StatusType.Float, e.floatTicks, 1, p.idx);
      sim.emit({ t: 'move', p: p.idx, m: 'jump' });
      break;
    }
    case 'instant_throw': {
      if (p.heldBall < 0) break;
      p.ms.action = Action.None;
      doThrow(sim, p, { power: 0.6, mod: e.mod, kind: ThrowKind.Ability, ability: ab.id, dir: dirFromYawPitch(p.ms.yaw, p.ms.pitch) });
      break;
    }
    case 'empower': {
      p.empower = { mod: e.mod, charges: e.charges, ticks: e.ticks, slot: ab.slot };
      break;
    }
    case 'multi_throw': {
      const baseYaw = p.ms.yaw;
      const pitch = p.ms.pitch + ((e.pitchDeg ?? 0) * Math.PI) / 180;
      for (let i = 0; i < e.count; i++) {
        const off = e.count === 1 ? 0 : ((-0.5 + i / (e.count - 1)) * e.spreadDeg * Math.PI) / 180;
        const dir = dirFromYawPitch(baseYaw + off, pitch);
        const origin = { x: p.ms.pos.x + dir.x * 0.8, y: p.ms.pos.y + 1.5, z: p.ms.pos.z + dir.z * 0.8 };
        doThrow(sim, p, { temp: true, origin, dir, speed: e.speed, mod: { ...e.mod, gravityMul: e.mod.gravityMul ?? 0.3 }, kind: ThrowKind.Ability, ability: ab.id, useEmpower: false });
      }
      startAction(p.ms, Action.Throw, 14);
      break;
    }
    case 'zone': {
      const pos = e.at === 'self' ? { ...p.ms.pos } : { ...aim };
      const f = forwardFromYaw(p.ms.yaw);
      const z: SimZone = {
        id: sim.newId(), ability: ab, owner: p.idx, team: p.team, pos, radius: e.radius, ticks: e.ticks, total: e.ticks,
        armTicks: e.armTicks ?? 0, armed: (e.armTicks ?? 0) === 0, follow: !!e.follow, vel: e.velocity ? { x: f.x * e.velocity, y: 0, z: f.z * e.velocity } : { x: 0, y: 0, z: 0 },
        tick: e.tick, dpsAcc: new Map(), armedHit: new Set(),
      };
      sim.zones.push(z);
      sim.emit({ t: 'zone', id: z.id, ab: ab.id, pos, r: e.radius, team: p.team, on: true });
      if (z.armed) armZone(sim, z);
      break;
    }
    case 'wall': {
      const id = sim.newId();
      const yaw = p.ms.yaw;
      const f = forwardFromYaw(yaw);
      const dist = Math.min(e.range, Math.max(2.5, distXZ(p.ms.pos, aim)));
      let pos = { x: p.ms.pos.x + f.x * dist, y: 0, z: p.ms.pos.z + f.z * dist };
      if (!sim.ffa && sim.rules.barrier) pos.z = p.team === 0 ? Math.min(pos.z, -0.6) : Math.max(pos.z, 0.6);
      pos.y = sim.phys.groundHeight(pos.x, pos.z, p.ms.pos.y + 3) ?? 0;
      sim.walls.push({ id, owner: p.idx, team: p.team, pos, yaw, w: e.width, h: e.height, t: e.thickness, hp: e.hp, maxHp: e.hp, ticks: e.ticks });
      sim.phys.addWall(id, pos, yaw, e.width, e.height, e.thickness);
      break;
    }
    case 'aoe': {
      const c = e.at === 'self' ? p.ms.pos : aim;
      for (const o of enemies(sim, p)) {
        const d = distXZ(o.ms.pos, c);
        if (d > e.radius || Math.abs(o.ms.pos.y - c.y) > 3) continue;
        if (e.groundOnly && !o.ms.grounded) continue;
        if (!e.crossBarrier && !sim.ffa && Math.sign(o.ms.pos.z) !== Math.sign(c.z) && Math.abs(o.ms.pos.z) > 0.5) continue;
        const dir = norm3({ x: o.ms.pos.x - c.x, y: 0, z: o.ms.pos.z - c.z });
        if (e.damage > 0) {
          const dealt = applyDamage(sim, o, e.damage, p.idx, null, dir);
          sim.emit({ t: 'hit', p: o.idx, by: p.idx, b: -1, dmg: Math.round(dealt), pos: chestPoint(o), heavy: false, el: ab.element, k: ThrowKind.Ability });
        }
        const kbRes = 1 - (o.char.passive.params.knockbackResist ?? 0);
        o.ms.vel.x += dir.x * e.knockback * kbRes; o.ms.vel.z += dir.z * e.knockback * kbRes; o.ms.knockT = 10;
        if (e.status) sim.addStatus(o, e.status.type, e.status.ticks, e.status.magnitude ?? 1, p.idx);
      }
      if (e.ballEffect) {
        for (const b of sim.balls) {
          if (b.state === BallState.Held || b.respawnT > 0) continue;
          const d = dist3(b.pos, c);
          if (d > e.radius + 0.5) continue;
          const away = norm3({ x: b.pos.x - c.x, y: 0, z: b.pos.z - c.z });
          const enemyBall = b.team !== p.team && (b.state === BallState.Live || b.state === BallState.Pass);
          if (e.ballEffect === 'push') { setBallVel(b, { x: away.x * 16, y: 5, z: away.z * 16 }); if (enemyBall) b.state = BallState.Dead; }
          else if (e.ballEffect === 'launch') { setBallVel(b, { x: b.vel.x * 0.3, y: 11, z: b.vel.z * 0.3 }); if (enemyBall) b.state = BallState.Dead; }
          else if (e.ballEffect === 'deflect' && enemyBall) { setBallVel(b, { x: -b.vel.x * 0.5, y: 6, z: -b.vel.z * 0.5 }); b.state = BallState.Dead; sim.emit({ t: 'parry', p: p.idx, b: b.id, pos: { ...b.pos } }); }
        }
      }
      break;
    }
    case 'heal': {
      for (const o of allies(sim, p)) {
        if (o === p) { if (e.selfAmount) healPlayer(sim, o, e.selfAmount); continue; }
        if (dist3(o.ms.pos, p.ms.pos) <= e.radius) healPlayer(sim, o, e.amount);
      }
      break;
    }
    case 'shield': {
      const give = (o: SimPlayer) => { o.shield = Math.max(o.shield, e.hits); o.shieldT = e.ticks; sim.emit({ t: 'status', p: o.idx, s: StatusType.Shield, on: true }); };
      if (e.target === 'self') give(p);
      else if (e.target === 'ally_aim') {
        let best: SimPlayer | null = null, bestDot = Math.cos((28 * Math.PI) / 180);
        for (const o of allies(sim, p)) {
          if (o === p) continue;
          const to = sub3(chestPoint(o), { x: p.ms.pos.x, y: p.ms.pos.y + 1.5, z: p.ms.pos.z });
          if (len3(to) > (ab.range || 22)) continue;
          const dd = dot3(norm3(to), aimDir);
          if (dd > bestDot) { bestDot = dd; best = o; }
        }
        give(best ?? p);
      } else if (e.target === 'self_and_nearest') {
        give(p);
        const near = allies(sim, p).filter((o) => o !== p && dist3(o.ms.pos, p.ms.pos) <= (e.radius ?? 6)).sort((a, b) => dist3(a.ms.pos, p.ms.pos) - dist3(b.ms.pos, p.ms.pos))[0];
        if (near) give(near);
      } else {
        for (const o of allies(sim, p)) if (dist3(o.ms.pos, p.ms.pos) <= (e.radius ?? 8)) give(o);
      }
      break;
    }
    case 'status_self': {
      sim.addStatus(p, e.status.type, e.status.ticks, e.status.magnitude ?? 1, p.idx);
      break;
    }
    case 'pull_ball': {
      let best = null as (typeof sim.balls)[number] | null, bestD = e.radius;
      for (const b of sim.balls) {
        if (b.temp || b.respawnT > 0) continue;
        if (b.state !== BallState.Loose && b.state !== BallState.Dead) continue;
        if (!ballOnSide(sim, p.team, b.pos)) continue;
        const d = dist3(b.pos, p.ms.pos);
        if (d < bestD) { bestD = d; best = b; }
      }
      if (best) {
        best.state = BallState.Pass; best.passTarget = p.idx; best.owner = p.idx; best.team = p.team; best.liveT = 0; best.kind = ThrowKind.Pass;
        const to = norm3(sub3(chestPoint(p), best.pos));
        best.body.setGravityScale(0.15, true);
        setBallVel(best, { x: to.x * 22, y: to.y * 22 + 1.5, z: to.z * 22 });
        if (bestD < 1.6) giveBall(sim, p, best);
      }
      break;
    }
    case 'clone': {
      const yaw = p.ms.yaw;
      let pos = { ...p.ms.pos };
      let vel = { x: 0, y: 0, z: 0 };
      if (e.mode === 'runner') {
        const d = effectDir(p, 'move', aimDir);
        vel = { x: d.x * 6.5, y: 0, z: d.z * 6.5 };
      } else {
        pos = { ...aim };
      }
      sim.clones.push({ id: sim.newId(), owner: p.idx, team: p.team, pos, yaw: e.mode === 'runner' ? Math.atan2(vel.x, vel.z) : yaw, vel, ticks: e.ticks, total: e.ticks, mode: e.mode });
      if (e.mode === 'runner') sim.addStatus(p, StatusType.Stealth, 45, 1, p.idx);
      break;
    }
    case 'counter_stance': {
      p.counterStanceT = e.ticks;
      p.counterMod = e.returnMod;
      startAction(p.ms, Action.Cast, e.ticks + ab.recoveryTicks, p.castDir);
      p.castSlot = ab.slot; p.castFired = true;
      break;
    }
    case 'mark_target': {
      const eye = { x: p.ms.pos.x, y: p.ms.pos.y + 1.5, z: p.ms.pos.z };
      let best: SimPlayer | null = null, bestDot = Math.cos((e.coneDeg * Math.PI) / 180);
      for (const o of enemies(sim, p)) {
        const to = sub3(chestPoint(o), eye);
        if (len3(to) > e.range) continue;
        const dd = dot3(norm3(to), aimDir);
        if (dd > bestDot && sim.phys.lineOfSight(eye, chestPoint(o))) { bestDot = dd; best = o; }
      }
      if (best) sim.addStatus(best, e.status.type, e.status.ticks, e.status.magnitude ?? 0.2, p.idx);
      break;
    }
    case 'pass_empower': {
      if (p.heldBall < 0) break;
      const tgt = pickPassTarget(sim, p, p.input.target);
      p.ms.action = Action.None;
      if (tgt >= 0) doPass(sim, p, tgt, e.mod, e.ticks);
      else p.empower = { mod: { ...e.mod, speedMul: 1 + ((e.mod.speedMul ?? 1) - 1) / 2, damageMul: 1 + ((e.mod.damageMul ?? 1) - 1) / 2 }, charges: 1, ticks: e.ticks, slot: ab.slot };
      break;
    }
    case 'hp_cost': {
      p.hp = Math.max(1, p.hp - e.amount);
      break;
    }
  }
}

function inZone(z: SimZone, pos: Vec3): boolean {
  return distXZ(z.pos, pos) <= z.radius && pos.y > z.pos.y - 2 && pos.y < z.pos.y + 7;
}

function armZone(sim: MatchSim, z: SimZone): void {
  z.armed = true;
  const owner = sim.players[z.owner];
  for (const o of sim.players) {
    if (!o.alive || o.team === z.team || !inZone(z, o.ms.pos)) continue;
    if (z.tick.onArmDamage) {
      const dealt = applyDamage(sim, o, z.tick.onArmDamage, z.owner, null, norm3(sub3(o.ms.pos, z.pos)));
      sim.emit({ t: 'hit', p: o.idx, by: z.owner, b: -1, dmg: Math.round(dealt), pos: chestPoint(o), heavy: false, el: z.ability.element, k: ThrowKind.Ability });
    }
    if (z.tick.onArmEnemyStatus) sim.addStatus(o, z.tick.onArmEnemyStatus.type, z.tick.onArmEnemyStatus.ticks, z.tick.onArmEnemyStatus.magnitude ?? 1, z.owner);
  }
  void owner;
}

export function updateZones(sim: MatchSim): void {
  for (let i = sim.zones.length - 1; i >= 0; i--) {
    const z = sim.zones[i]!;
    z.ticks--;
    const owner = sim.players[z.owner];
    if (z.follow && owner?.alive) z.pos = { ...owner.ms.pos };
    if (z.vel.x || z.vel.z) { z.pos.x += z.vel.x * DT; z.pos.z += z.vel.z * DT; }
    if (!z.armed) { if (z.total - z.ticks >= z.armTicks) armZone(sim, z); }
    if (z.armed) {
      for (const o of sim.players) {
        if (!o.alive || !inZone(z, o.ms.pos)) continue;
        const enemy = o.team !== z.team;
        const t = z.tick;
        if (enemy) {
          if (t.enemyStatus) sim.addStatus(o, t.enemyStatus.type, t.enemyStatus.ticks, t.enemyStatus.magnitude ?? 1, z.owner);
          if (t.enemyDps) {
            const acc = (z.dpsAcc.get(o.idx) ?? 0) + t.enemyDps * DT;
            if (acc >= 1) { applyDamage(sim, o, Math.floor(acc), z.owner, null, { x: 0, y: 0, z: 0 }, true); z.dpsAcc.set(o.idx, acc - Math.floor(acc)); }
            else z.dpsAcc.set(o.idx, acc);
          }
          if (t.playerForce) {
            const away = norm3({ x: o.ms.pos.x - z.pos.x, y: 0, z: o.ms.pos.z - z.pos.z });
            const res = 1 - (o.char.passive.params.knockbackResist ?? 0);
            let fx = 0, fz = 0;
            if (t.playerForce.mode === 'push_out') { fx = away.x; fz = away.z; }
            else if (t.playerForce.mode === 'pull_in') { fx = -away.x; fz = -away.z; }
            else { const l = Math.hypot(z.vel.x, z.vel.z) || 1; fx = z.vel.x / l; fz = z.vel.z / l; }
            o.ms.vel.x += fx * t.playerForce.strength * DT * 6 * res; o.ms.vel.z += fz * t.playerForce.strength * DT * 6 * res;
            o.ms.knockT = Math.max(o.ms.knockT, 4);
            if (t.playerForce.mode === 'along' && !z.armedHit.has(o.idx)) {
              z.armedHit.add(o.idx);
              const dealt = applyDamage(sim, o, z.ability.damage || 0, z.owner, null, { x: fx, y: 0, z: fz });
              if (dealt > 0) sim.emit({ t: 'hit', p: o.idx, by: z.owner, b: -1, dmg: Math.round(dealt), pos: chestPoint(o), heavy: true, el: z.ability.element, k: ThrowKind.Ability });
            }
          }
        } else {
          if (t.allyStatus) sim.addStatus(o, t.allyStatus.type, t.allyStatus.ticks, t.allyStatus.magnitude ?? 1, z.owner);
          if (t.allyHps) {
            const acc = (z.dpsAcc.get(o.idx) ?? 0) + t.allyHps * DT;
            if (acc >= 1) { healPlayer(sim, o, Math.floor(acc)); z.dpsAcc.set(o.idx, acc - Math.floor(acc)); } else z.dpsAcc.set(o.idx, acc);
          }
        }
      }
      // Top alanları
      const bf = z.tick.ballField;
      if (bf) {
        for (const b of sim.balls) {
          if (b.state === BallState.Held || b.respawnT > 0 || !inZone(z, b.pos)) continue;
          const enemyBall = b.team !== z.team && b.team >= 0;
          const live = b.state === BallState.Live || b.state === BallState.Pass;
          const toC = { x: z.pos.x - b.pos.x, y: z.pos.y + 1.2 - b.pos.y, z: z.pos.z - b.pos.z };
          switch (bf.mode) {
            case 'pull':
              if (enemyBall && live) {
                const d = len3(toC);
                const n = norm3(toC);
                setBallVel(b, { x: b.vel.x * 0.85 + n.x * bf.strength * DT * 4, y: b.vel.y * 0.85 + n.y * bf.strength * DT * 4, z: b.vel.z * 0.85 + n.z * bf.strength * DT * 4 });
                if (d < 1.2) { b.state = BallState.Dead; setBallVel(b, { x: 0, y: 0, z: 0 }); }
              } else if (!enemyBall && live && !(b.fieldFlags & 1)) {
                b.fieldFlags |= 1; setBallVel(b, { x: b.vel.x * 1.3, y: b.vel.y * 1.3, z: b.vel.z * 1.3 });
              }
              break;
            case 'push': {
              const l = Math.hypot(z.vel.x, z.vel.z);
              const dir = l > 0 ? { x: z.vel.x / l, z: z.vel.z / l } : norm3({ x: -toC.x, y: 0, z: -toC.z });
              if (b.state === BallState.Loose || b.state === BallState.Dead || enemyBall) setBallVel(b, { x: dir.x * bf.strength * 0.6, y: Math.max(b.vel.y, 2), z: dir.z * bf.strength * 0.6 });
              if (enemyBall && live) b.state = BallState.Dead;
              break;
            }
            case 'slow':
              if (live || b.state === BallState.Dead) {
                const k = 1 - bf.strength * 0.18;
                setBallVel(b, { x: b.vel.x * k, y: b.vel.y * k + 13 * 0.35 * DT, z: b.vel.z * k });
              }
              break;
            case 'freeze':
              if (enemyBall && live) {
                b.state = BallState.Dead; b.frozen = true;
                b.body.setGravityScale(0, true);
                setBallVel(b, { x: 0, y: 0, z: 0 });
              } else if (b.frozen) setBallVel(b, { x: 0, y: 0, z: 0 });
              break;
            case 'redirect':
              if (enemyBall && live && !(b.fieldFlags & 2)) {
                b.fieldFlags |= 2;
                const ang = (Math.PI / 2.6) * (b.pos.x > z.pos.x ? 1 : -1);
                const c = Math.cos(ang), s = Math.sin(ang);
                setBallVel(b, { x: b.vel.x * c - b.vel.z * s, y: b.vel.y, z: b.vel.x * s + b.vel.z * c });
                b.curve = 0;
              }
              break;
            case 'deflect_up':
              if (enemyBall && live) { setBallVel(b, { x: b.vel.x * 0.4, y: bf.strength, z: b.vel.z * 0.4 }); b.state = BallState.Dead; }
              break;
            case 'boost_allies':
              if (!enemyBall && live && !(b.fieldFlags & 1)) { b.fieldFlags |= 1; setBallVel(b, { x: b.vel.x * 1.3, y: b.vel.y * 1.3, z: b.vel.z * 1.3 }); }
              break;
          }
        }
      }
    }
    if (z.ticks <= 0) {
      if (z.tick.ballField?.mode === 'freeze') for (const b of sim.balls) if (b.frozen) { b.frozen = false; b.body.setGravityScale(1, true); }
      sim.zones.splice(i, 1);
      sim.emit({ t: 'zone', id: z.id, ab: z.ability.id, pos: z.pos, r: z.radius, team: z.team, on: false });
    }
  }
}

export function updateWalls(sim: MatchSim): void {
  for (let i = sim.walls.length - 1; i >= 0; i--) {
    const w = sim.walls[i]!;
    w.ticks--;
    if (w.ticks <= 0 || w.hp <= 0) {
      sim.phys.removeWall(w.id);
      sim.walls.splice(i, 1);
      sim.emit({ t: 'wall_break', id: w.id, pos: { ...w.pos } });
    }
  }
}

export function updateClones(sim: MatchSim): void {
  for (let i = sim.clones.length - 1; i >= 0; i--) {
    const c = sim.clones[i]!;
    c.ticks--;
    if (c.mode === 'runner') {
      const nx = c.pos.x + c.vel.x * DT, nz = c.pos.z + c.vel.z * DT;
      const blocked = !sim.phys.lineOfSight({ x: c.pos.x, y: c.pos.y + 1, z: c.pos.z }, { x: nx + Math.sign(c.vel.x) * 0.4, y: c.pos.y + 1, z: nz + Math.sign(c.vel.z) * 0.4 });
      const crosses = !sim.ffa && sim.rules.barrier && Math.sign(nz) !== Math.sign(c.pos.z) && c.pos.z !== 0;
      if (!blocked && !crosses) { c.pos.x = nx; c.pos.z = nz; }
      else c.vel = { x: -c.vel.z, y: 0, z: c.vel.x };
      c.yaw = Math.atan2(c.vel.x, c.vel.z);
    }
    if (c.ticks <= 0) sim.clones.splice(i, 1);
  }
}

export { ENERGY };
