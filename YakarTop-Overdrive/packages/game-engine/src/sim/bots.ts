/**
 * Yapay zekâ botları. Botlar yalnızca gerçek bir oyuncunun görebileceği bilgiyle karar verir:
 *  - Görüş hattı (raycast) + görüş açısı + kısa mesafe "duyma"; gizlenmiş rakipler yakında değilse görünmez.
 *  - Algı, zorluk seviyesine göre gecikmeli bir tampondan okunur (tepki süresi).
 *  - Nişan hatası, hedef öngörü kalitesi ve yakalama zamanlama hatası zorlukla değişir.
 * Botlar insan oyuncularla aynı InputFrame'i üretir; sunucu onları aynı kurallarla doğrular.
 */
import {
  Action, BallState, BALL, Btn, PHYS, StatusType, Rng, dist3, distXZ, dot3, forwardFromYaw, len3, norm3, pointInBox, sub3, wrapAngle,
  type BotLevel, type InputFrame, type Vec3, type AbilityDef,
} from '@yt/shared';
import type { MatchSim } from './match';
import type { SimPlayer } from './state';
import { canCast } from './abilities';
import { chestPoint, handPoint } from './combat';

interface BotParams { reaction: number; aimErr: number; lead: number; catchSkill: number; perfect: number; timingSigma: number; dodge: number; ability: number; team: number; feint: number; chargePref: number; cloneDetect: number; thinkEvery: number }

const PARAMS: Record<BotLevel, BotParams> = {
  easy: { reaction: 27, aimErr: 0.11, lead: 0.2, catchSkill: 0.18, perfect: 0.05, timingSigma: 6, dodge: 0.15, ability: 0.25, team: 0.15, feint: 0.0, chargePref: 0.2, cloneDetect: 0, thinkEvery: 12 },
  normal: { reaction: 18, aimErr: 0.065, lead: 0.55, catchSkill: 0.4, perfect: 0.15, timingSigma: 4, dodge: 0.35, ability: 0.55, team: 0.4, feint: 0.08, chargePref: 0.45, cloneDetect: 0.1, thinkEvery: 8 },
  hard: { reaction: 12, aimErr: 0.04, lead: 0.8, catchSkill: 0.58, perfect: 0.3, timingSigma: 2.5, dodge: 0.55, ability: 0.8, team: 0.65, feint: 0.15, chargePref: 0.6, cloneDetect: 0.3, thinkEvery: 6 },
  pro: { reaction: 9, aimErr: 0.025, lead: 0.92, catchSkill: 0.7, perfect: 0.45, timingSigma: 1.6, dodge: 0.7, ability: 0.95, team: 0.85, feint: 0.22, chargePref: 0.7, cloneDetect: 0.5, thinkEvery: 4 },
};

interface SeenEnemy { idx: number; pos: Vec3; vel: Vec3; hp: number; holding: boolean; charging: boolean; chargeT: number; yaw: number; isClone: boolean; cloneId?: number; tick: number }
interface SeenBall { id: number; pos: Vec3; vel: Vec3; state: BallState; team: number; owner: number }
interface Perception { tick: number; enemies: SeenEnemy[]; balls: SeenBall[] }

const LIVE_G = PHYS.ballGravity * 0.42;

export class BotBrain {
  readonly sim: MatchSim;
  readonly p: SimPlayer;
  readonly level: BotLevel;
  readonly prm: BotParams;
  readonly dummy: boolean;
  readonly standIn: boolean;
  private rng: Rng;
  private buffer: Perception[] = [];
  private memory = new Map<number, SeenEnemy>();
  private seq = 0;
  private held = 0;            // basılı tutulan butonlar
  private pulse = 0;           // tek tick basılan butonlar
  private moveTarget: Vec3 | null = null;
  private strafe = 1;
  private strafeT = 0;
  private aimTarget: number = -1;
  private chargeUntil = 0;
  private feintPlanned = false;
  private catchAt = -1;
  private readEpisodes = new Set<number>();
  private handledBalls = new Set<number>();
  /** Görülen serbest topların hatırlanan konumları (algı gecikmeli). */
  private ballMem = new Map<number, { ball: SeenBall; tick: number }>();
  private scanUntil = 0;
  private nextScan = 0;
  private scanPt: Vec3 = { x: 0, y: 0, z: 0 };
  private nextThink = 0;
  private yaw = 0;
  private pitch = 0;
  private dodgeDir: Vec3 | null = null;
  private dodgeUntil = 0;
  private lastAbilityTry = 0;
  private chasingBall = false;

  constructor(sim: MatchSim, p: SimPlayer, level: BotLevel, dummy = false, standIn = false) {
    this.sim = sim; this.p = p; this.level = level; this.prm = PARAMS[level]; this.dummy = dummy; this.standIn = standIn;
    this.rng = new Rng(sim.cfg.seed * 31 + p.idx * 977 + 7);
    this.yaw = p.ms.yaw;
  }

  onRoundStart(): void {
    this.buffer = []; this.memory.clear(); this.handledBalls.clear(); this.readEpisodes.clear(); this.ballMem.clear(); this.scanUntil = 0; this.nextScan = 0; this.held = 0; this.pulse = 0; this.catchAt = -1; this.chargeUntil = 0; this.moveTarget = null;
    this.yaw = this.p.ms.yaw;
  }

  /** Her tick sonunda: bu tick'te gerçekten görülebilenleri kaydet. */
  observe(): void {
    const sim = this.sim, p = this.p;
    if (!p.alive) return;
    const eye = { x: p.ms.pos.x, y: p.ms.pos.y + 1.6, z: p.ms.pos.z };
    const fwd = forwardFromYaw(p.ms.yaw);
    const cosFov = Math.cos((75 * Math.PI) / 180);
    const enemies: SeenEnemy[] = [];
    const visible = (pt: Vec3, hearR: number) => {
      const d = sub3(pt, eye);
      const dist = len3(d);
      if (dist < hearR) return true;
      const inFov = (d.x * fwd.x + d.z * fwd.z) / (Math.hypot(d.x, d.z) || 1) > cosFov;
      return inFov && sim.phys.lineOfSight(eye, pt);
    };
    // Performans: görüş testlerini 2 tick'te bir yap
    const doLos = (sim.tick + p.idx) % 2 === 0;
    for (const e of sim.players) {
      if (!e.alive || e.team === p.team) continue;
      const stealth = sim.hasStatus(e, StatusType.Stealth);
      const cp = chestPoint(e);
      const close = dist3(cp, eye) < (stealth ? 4 : 7);
      if (stealth && !close) continue;
      if (close || (doLos && visible(cp, 7))) {
        enemies.push({ idx: e.idx, pos: { ...e.ms.pos }, vel: { ...e.ms.vel }, hp: e.hp, holding: e.heldBall >= 0, charging: e.charging, chargeT: e.chargeT, yaw: e.ms.yaw, isClone: false, tick: sim.tick });
      } else if (!doLos) {
        const m = this.memory.get(e.idx);
        if (m && sim.tick - m.tick <= 2) enemies.push({ ...m, pos: { ...e.ms.pos }, vel: { ...e.ms.vel }, tick: sim.tick });
      }
    }
    for (const c of sim.clones) {
      if (c.team === p.team) continue;
      const cp = { x: c.pos.x, y: c.pos.y + 1.2, z: c.pos.z };
      if (dist3(cp, eye) < 7 || visible(cp, 7)) {
        const owner = sim.players[c.owner];
        if (this.rng.next() < this.prm.cloneDetect * 0.02) continue; // nadiren ayırt eder
        enemies.push({ idx: c.owner, pos: { ...c.pos }, vel: { ...c.vel }, hp: owner?.hp ?? 100, holding: false, charging: false, chargeT: 0, yaw: c.yaw, isClone: true, cloneId: c.id, tick: sim.tick });
      }
    }
    const balls: SeenBall[] = [];
    for (const b of sim.balls) {
      if (b.respawnT > 0 || b.state === BallState.Held) continue;
      const fast = len3(b.vel) > 14;
      const hear = fast ? 13 : 4;
      if (dist3(b.pos, eye) < hear || ((doLos || fast) && visible(b.pos, hear))) {
        balls.push({ id: b.id, pos: { ...b.pos }, vel: { ...b.vel }, state: b.state, team: b.team, owner: b.owner });
      }
    }
    for (const e of enemies) if (!e.isClone) this.memory.set(e.idx, e);
    this.buffer.push({ tick: sim.tick, enemies, balls });
    if (this.buffer.length > 40) this.buffer.shift();
  }

  private perceived(): Perception | null {
    const want = this.sim.tick - this.prm.reaction;
    for (let i = this.buffer.length - 1; i >= 0; i--) if (this.buffer[i]!.tick <= want) return this.buffer[i]!;
    return this.buffer[0] ?? null;
  }

  private press(btn: number): void { this.pulse |= btn; }

  think(): InputFrame {
    const sim = this.sim, p = this.p;
    this.seq++;
    let mx = 0, mz = 0;
    this.pulse = 0;
    const per = this.perceived();
    if (!p.alive || !per) return this.frame(0, 0);
    if (this.dummy) return this.thinkDummy();

    const myPos = p.ms.pos;
    const chest = chestPoint(p);
    // ── Tehdit analizi: gelen canlı rakip topları ──
    let threat: { ball: SeenBall; tti: number; miss: number } | null = null;
    const lag = sim.tick - per.tick;
    for (const b of per.balls) {
      if (b.state !== BallState.Live || b.team === p.team) continue;
      const bp = { x: b.pos.x + b.vel.x * lag / 60, y: b.pos.y + b.vel.y * lag / 60, z: b.pos.z + b.vel.z * lag / 60 };
      const r = sub3(chest, bp);
      const v2 = dot3(b.vel, b.vel);
      if (v2 < 1) continue;
      const tti = dot3(r, b.vel) / v2;
      if (tti <= 0 || tti > 1.1) continue;
      const cp = { x: bp.x + b.vel.x * tti, y: bp.y + b.vel.y * tti, z: bp.z + b.vel.z * tti };
      const miss = dist3(cp, chest);
      if (miss < 1.6 && (!threat || tti < threat.tti)) threat = { ball: b, tti, miss };
    }
    if (threat && !this.handledBalls.has(threat.ball.id)) {
      this.handledBalls.add(threat.ball.id);
      this.respondToThreat(threat.tti, threat.ball);
    }
    // ── Hazırlığı okuma: bana nişan alıp şarj eden rakibi (gecikmeli algıyla) izle ve bırakış anını tahmin et ──
    if (!threat && this.catchAt < 0 && p.heldBall < 0 && p.catchCd <= 0) {
      for (const e of per.enemies) {
        if (!e.charging || e.isClone || this.readEpisodes.has(e.idx * 100000 + e.tick - e.chargeT)) continue;
        const d = distXZ(e.pos, myPos);
        if (d > 18 || e.chargeT < 14) continue;
        const toMe = Math.atan2(myPos.x - e.pos.x, myPos.z - e.pos.z);
        if (Math.abs(wrapAngle(toMe - e.yaw)) > 0.3) continue;
        this.readEpisodes.add(e.idx * 100000 + e.tick - e.chargeT);
        if (this.rng.next() > this.prm.catchSkill * 0.7) continue;
        const nowCharge = e.chargeT + (sim.tick - per.tick);
        const release = Math.max(2, BALL.chargeTicksFull - nowCharge + Math.round(this.rng.range(-6, 10)));
        const flight = Math.round((d / BALL.chargedMaxSpeed) * 60);
        const err = Math.round(this.rng.gauss() * this.prm.timingSigma * 2);
        this.catchAt = sim.tick + Math.max(0, release + flight - 8 + err);
        break;
      }
    }
    if (this.catchAt >= 0 && sim.tick >= this.catchAt) { this.press(Btn.Catch); this.catchAt = -1; }

    // ── Hedef seçimi ──
    const enemies = per.enemies;
    const targetEnemy = this.pickTarget(enemies);

    // ── Yetenek kullanımı ──
    if (sim.tick - this.lastAbilityTry > 20) { this.lastAbilityTry = sim.tick; this.tryAbilities(enemies, !!threat, targetEnemy); }

    // ── Hareket ve atış ──
    const holding = p.heldBall >= 0;
    if (holding) {
      this.chasingBall = false;
      if (targetEnemy) {
        const aimPt = this.predictTarget(targetEnemy);
        this.aimAt(aimPt);
        // Konumlanma: orta çizgiye yakın ama çok değil, yana strafe
        const desiredZ = this.sim.ffa ? myPos.z : (p.team === 0 ? -1 : 1) * Math.max(3, Math.min(9, distXZ(myPos, targetEnemy.pos) * 0.4));
        this.moveTarget = { x: myPos.x + this.strafe * 2, y: 0, z: this.sim.ffa ? myPos.z : desiredZ };
        if (this.chargeUntil === 0) {
          const dist = distXZ(myPos, targetEnemy.pos);
          const want = this.rng.next() < this.prm.chargePref ? Math.min(55, 12 + dist * 2.2 + this.rng.range(0, 15)) : this.rng.range(0, 6);
          this.chargeUntil = sim.tick + Math.round(want) + 2;
          this.feintPlanned = this.rng.next() < this.prm.feint;
        }
        if (sim.tick < this.chargeUntil) {
          this.held |= Btn.Throw;
          if (this.feintPlanned && sim.tick === this.chargeUntil - 6 && p.charging) { this.press(Btn.Catch); this.held &= ~Btn.Throw; this.chargeUntil = sim.tick + 25; this.feintPlanned = false; }
        } else {
          this.held &= ~Btn.Throw; // bırak => atış
          this.chargeUntil = 0;
        }
        // Takım oyunu: daha iyi konumdaki takım arkadaşına pas
        if (sim.cfg.teamSize > 1 && this.rng.next() < this.prm.team * 0.01) this.tryPass(enemies);
      } else {
        this.held &= ~Btn.Throw; this.chargeUntil = 0;
        if (sim.cfg.teamSize > 1 && this.rng.next() < this.prm.team * 0.05) this.tryPass(enemies);
        // Bilinen son konuma doğru ilerle
        const mem = [...this.memory.values()].sort((a, b) => b.tick - a.tick)[0];
        this.moveTarget = mem ? { x: mem.pos.x * 0.6, y: 0, z: sim.ffa ? mem.pos.z * 0.5 : (p.team === 0 ? -2.5 : 2.5) } : { x: 0, y: 0, z: p.team === 0 ? -3 : 3 };
        if (mem) this.aimAt({ x: mem.pos.x, y: mem.pos.y + 1.2, z: mem.pos.z });
        if (p.holdT > 420) { this.held |= Btn.Throw; this.chargeUntil = sim.tick + 3; }
      }
    } else {
      this.held &= ~Btn.Throw; this.chargeUntil = 0;
      // En yakın serbest top (kendi tarafında)
      let best: SeenBall | null = null, bestD = 1e9;
      // Algılanan topları belleğe yaz; yakındayken görünmeyen hatırlanan topları unut
      for (const b of per.balls) this.ballMem.set(b.id, { ball: b, tick: per.tick });
      for (const [id, m] of this.ballMem) {
        if (per.balls.some((b) => b.id === id)) continue;
        if (sim.tick - m.tick > 480 || distXZ(m.ball.pos, myPos) < 2.5 || m.ball.state !== BallState.Loose) this.ballMem.delete(id);
      }
      const known = [...per.balls.filter((b) => b.state === BallState.Loose)];
      for (const [id, m] of this.ballMem) if (!known.some((b) => b.id === id)) known.push(m.ball);
      for (const b of known) {
        if (b.state !== BallState.Loose) continue;
        if (!sim.ffa && (p.team === 0 ? b.pos.z > BALL.neutralReach : b.pos.z < -BALL.neutralReach)) continue;
        // Takım arkadaşı daha yakınsa bırak
        const d = distXZ(b.pos, myPos);
        const mateCloser = sim.players.some((o) => o !== p && o.alive && o.team === p.team && o.heldBall < 0 && distXZ(o.ms.pos, b.pos) < d - 2);
        const score = d + (mateCloser ? 8 * this.prm.team : 0);
        if (score < bestD) { bestD = score; best = b; }
      }
      this.chasingBall = !!best;
      if (best) {
        this.moveTarget = { ...best.pos };
        if (bestD > 6) this.held |= Btn.Sprint; else this.held &= ~Btn.Sprint;
        if (targetEnemy) this.aimAt(this.predictTarget(targetEnemy)); else this.aimAt({ x: best.pos.x, y: best.pos.y, z: best.pos.z });
      } else {
        this.held &= ~Btn.Sprint;
        // Taktik nokta: siper veya merkez; tehdit altındaysa yana kaç
        const tp = this.tacticalPoint(enemies);
        this.moveTarget = tp;
        // Top ara: arada bir kendi yarı sahasına göz gezdir (görüş alanı dışında kalan topları bulmak için)
        if (sim.tick >= this.nextScan && !threat) {
          this.scanUntil = sim.tick + 30 + this.rng.int(0, 25);
          this.nextScan = this.scanUntil + 45 + this.rng.int(0, 60);
          const L = sim.layout;
          const sz = sim.ffa ? this.rng.range(-L.depth, L.depth) : (p.team === 0 ? -1 : 1) * this.rng.range(1, L.depth - 1);
          this.scanPt = { x: this.rng.range(-L.halfX + 1, L.halfX - 1), y: 0.5, z: sz };
        }
        if (sim.tick < this.scanUntil) this.aimAt(this.scanPt);
        else if (targetEnemy) this.aimAt({ x: targetEnemy.pos.x, y: targetEnemy.pos.y + 1.2, z: targetEnemy.pos.z });
      }
    }

    // Strafe zamanlayıcı
    if (--this.strafeT <= 0) { this.strafe = this.rng.next() < 0.5 ? -1 : 1; this.strafeT = 30 + this.rng.int(0, 60); }

    // Hareket vektörü
    if (this.dodgeDir && sim.tick < this.dodgeUntil) { mx = this.dodgeDir.x; mz = this.dodgeDir.z; }
    else if (this.moveTarget) {
      const d = { x: this.moveTarget.x - myPos.x, y: 0, z: this.moveTarget.z - myPos.z };
      const l = Math.hypot(d.x, d.z);
      if (l > 0.4) { mx = d.x / l; mz = d.z / l; }
      // Orta çizgiyi geçmeye çalışma
      if (!sim.ffa && sim.rules.barrier) {
        const nz = myPos.z + mz * 0.6;
        const lim = this.chasingBall ? 0.2 : 0.7;
        if ((p.team === 0 && nz > -lim) || (p.team === 1 && nz < lim)) mz = this.chasingBall ? 0 : p.team === 0 ? -0.3 : 0.3;
      }
      // Engel kaçınma
      [mx, mz] = this.avoid(mx, mz);
    }
    // Alan dışındaysa merkeze dön
    if (sim.outsideZone(myPos)) { const l = Math.hypot(myPos.x, myPos.z * 0.3) || 1; mx = -myPos.x / l; mz = -Math.sign(myPos.z) * 0.8; }
    return this.frame(mx, mz);
  }

  private frame(mx: number, mz: number): InputFrame {
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    // Nişanın yumuşak dönüşü (insan benzeri)
    const p = this.p;
    const buttons = (this.held | this.pulse) & 0xfff;
    return { seq: this.seq, tick: this.sim.tick, mx, mz, yaw: wrapAngle(this.yaw), pitch: this.pitch, buttons, target: this.passTarget(p) };
  }

  private passTarget(p: SimPlayer): number { void p; return -1; }

  private thinkDummy(): InputFrame {
    const t = this.sim.tick + this.p.idx * 40;
    const phase = Math.floor(t / 90) % 4;
    const mx = phase === 0 ? 0.5 : phase === 2 ? -0.5 : 0;
    this.yaw = this.p.team === 0 ? 0 : Math.PI;
    if (this.rng.next() < 0.004) this.press(Btn.Catch);
    return this.frame(mx, 0);
  }

  private respondToThreat(tti: number, ball: SeenBall): void {
    const sim = this.sim, p = this.p;
    // tti zaten algı gecikmesi kadar ileri taşınmış konumdan hesaplanır (şimdiye göre)
    const ticksToImpact = Math.round(tti * 60);
    if (ticksToImpact <= 1) return;
    const roll = this.rng.next();
    const canCatch = p.heldBall < 0 && p.catchCd <= 0 && !sim.hasStatus(p, StatusType.Disarmed);
    const perfectOnly = sim.balls.find((b) => b.id === ball.id)?.mod?.perfectOnly ?? false;
    // Karşı duruş yeteneği varsa (REN) önce dene
    const counterSlot = p.char.abilities.findIndex((a) => a.effects.some((e) => e.type === 'counter_stance'));
    if (counterSlot >= 0 && canCast(sim, p, counterSlot as 0 | 1 | 2 | 3) === null && ticksToImpact < 40 && this.rng.next() < this.prm.ability) {
      this.press([Btn.Ab1, Btn.Ab2, Btn.Ab3, Btn.Ult][counterSlot]!); return;
    }
    if (canCast(sim, p, 0) === null || canCast(sim, p, 1) === null || canCast(sim, p, 2) === null) {
      // Savunma/kaçış yeteneği
      for (let s = 0; s < 3; s++) {
        const ab = p.char.abilities[s]!;
        if ((ab.ai.use === 'escape' || ab.ai.use === 'defense') && ab.ai.when === 'threatened' && canCast(sim, p, s as 0 | 1 | 2) === null && this.rng.next() < this.prm.ability * 0.6) {
          this.press([Btn.Ab1, Btn.Ab2, Btn.Ab3][s]!); return;
        }
      }
    }
    const catchProb = this.prm.catchSkill * (perfectOnly ? 0.4 : 1);
    if (canCatch && roll < catchProb) {
      // Mükemmel pencereyi hedefle veya normal pencereye bas
      const perfect = this.rng.next() < this.prm.perfect;
      const ideal = perfect ? 3 : 10;
      const err = Math.round(this.rng.gauss() * this.prm.timingSigma);
      const pressIn = Math.max(0, ticksToImpact - ideal + err);
      this.catchAt = sim.tick + pressIn;
      return;
    }
    if (p.heldBall >= 0 && roll < catchProb * 0.6 && p.energy > 15) { this.catchAt = sim.tick + Math.max(0, ticksToImpact - 6); return; } // savuştur
    if (this.rng.next() < this.prm.dodge) {
      const v = norm3({ x: ball.vel.x, y: 0, z: ball.vel.z });
      const side = this.rng.next() < 0.5 ? 1 : -1;
      this.dodgeDir = { x: -v.z * side, y: 0, z: v.x * side };
      this.dodgeUntil = sim.tick + 14;
      if (ticksToImpact < 22 && p.ms.rollCd <= 0) this.press(Btn.Dodge);
      else if (p.ms.dashCd <= 0 && this.rng.next() < 0.5) this.press(Btn.Dash);
      else if (this.rng.next() < 0.3) this.press(Btn.Jump);
    }
  }

  private pickTarget(enemies: SeenEnemy[]): SeenEnemy | null {
    const p = this.p;
    let best: SeenEnemy | null = null, bestS = -1e9;
    for (const e of enemies) {
      const d = distXZ(e.pos, p.ms.pos);
      let s = -d * 0.8 - e.hp * 0.15 + (e.charging ? 6 : 0) + (e.idx === this.aimTarget ? 4 : 0);
      // Takım koordinasyonu: diğer botlarla aynı hedefi seçmekten kaçın (yüksek seviye)
      if (this.prm.team > 0.5) for (const b of this.sim.bots.values()) if (b !== this && b.p.team === p.team && b.aimTarget === e.idx) s -= 3 * this.prm.team;
      // Takım arkadaşını tehdit eden rakibe öncelik
      if (e.charging) for (const m of this.sim.players) if (m !== p && m.alive && m.team === p.team && distXZ(m.ms.pos, e.pos) < d) s += 3 * this.prm.team;
      if (s > bestS) { bestS = s; best = e; }
    }
    this.aimTarget = best?.idx ?? -1;
    return best;
  }

  private predictTarget(e: SeenEnemy): Vec3 {
    const p = this.p;
    const origin = handPoint(p);
    const tgt = { x: e.pos.x, y: e.pos.y + 1.1, z: e.pos.z };
    const speed = BALL.normalSpeed * p.char.stats.throwPowerMul;
    const t = distXZ(origin, tgt) / speed;
    const lead = this.prm.lead;
    return { x: tgt.x + e.vel.x * t * lead, y: tgt.y + Math.max(-2, e.vel.y * t * lead * 0.5), z: tgt.z + e.vel.z * t * lead };
  }

  private aimAt(pt: Vec3): void {
    const p = this.p;
    const o = handPoint(p);
    const dx = pt.x - o.x, dz = pt.z - o.z, dy = pt.y - o.y;
    const d = Math.hypot(dx, dz);
    const speed = BALL.normalSpeed + (BALL.chargedMaxSpeed - BALL.normalSpeed) * 0.3;
    const s2 = speed * speed;
    const disc = s2 * s2 - LIVE_G * (LIVE_G * d * d + 2 * dy * s2);
    let pitch = Math.atan2(dy, d);
    if (disc > 0) pitch = Math.atan((s2 - Math.sqrt(disc)) / (LIVE_G * d));
    const err = this.prm.aimErr;
    const targetYaw = Math.atan2(dx, dz) + this.rng.gauss() * err * 0.5;
    const targetPitch = pitch + this.rng.gauss() * err * 0.35;
    // İnsan benzeri dönüş hızı
    const maxTurn = 0.18 + (1 - err * 8) * 0.12;
    const dyaw = wrapAngle(targetYaw - this.yaw);
    this.yaw += Math.max(-maxTurn, Math.min(maxTurn, dyaw));
    this.pitch += (targetPitch - this.pitch) * 0.35;
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch));
  }

  private tryPass(enemies: SeenEnemy[]): void {
    const p = this.p;
    const mates = this.sim.players.filter((o) => o !== p && o.alive && o.team === p.team && o.heldBall < 0);
    if (!mates.length) return;
    // Rakiplere daha yakın olan arkadaşa pas
    const myD = enemies.length ? Math.min(...enemies.map((e) => distXZ(e.pos, p.ms.pos))) : 99;
    const best = mates.map((m) => ({ m, d: enemies.length ? Math.min(...enemies.map((e) => distXZ(e.pos, m.ms.pos))) : Math.abs(m.ms.pos.z) })).sort((a, b) => a.d - b.d)[0]!;
    if (best.d < myD - 3 || !enemies.length) {
      const d = sub3(best.m.ms.pos, p.ms.pos);
      this.yaw = Math.atan2(d.x, d.z);
      this.press(Btn.Pass);
      this.chargeUntil = 0;
    }
  }

  private tryAbilities(enemies: SeenEnemy[], threatened: boolean, target: SeenEnemy | null): void {
    const sim = this.sim, p = this.p;
    if (this.rng.next() > this.prm.ability) return;
    for (let s = 3; s >= 0; s--) {
      const slot = s as 0 | 1 | 2 | 3;
      if (canCast(sim, p, slot) !== null) continue;
      const ab = p.char.abilities[slot]!;
      if (this.abilityCondition(ab, enemies, threatened, target)) {
        if (target && (ab.ai.use === 'zone' || ab.ai.use === 'offense')) this.aimAt(this.predictTarget(target));
        this.press([Btn.Ab1, Btn.Ab2, Btn.Ab3, Btn.Ult][slot]!);
        return;
      }
    }
  }

  private abilityCondition(ab: AbilityDef, enemies: SeenEnemy[], threatened: boolean, target: SeenEnemy | null): boolean {
    const p = this.p, sim = this.sim;
    const inRange = (e: SeenEnemy) => distXZ(e.pos, p.ms.pos) <= (ab.ai.maxRange ?? 40) && distXZ(e.pos, p.ms.pos) >= (ab.ai.minRange ?? 0);
    switch (ab.ai.when) {
      case 'always': return true;
      case 'holding_ball': return p.heldBall >= 0 && !!target && inRange(target);
      case 'no_ball': return p.heldBall < 0;
      case 'enemy_in_range': return !!target && inRange(target) && (!ab.requiresBall || p.heldBall >= 0);
      case 'enemy_cluster': {
        const r = Math.max(ab.radius, 3) + 1;
        return enemies.some((e) => inRange(e) && enemies.filter((o) => distXZ(o.pos, e.pos) < r).length >= (sim.cfg.teamSize >= 3 ? 2 : 1));
      }
      case 'threatened': return threatened;
      case 'ally_low': return sim.players.some((o) => o.alive && o.team === p.team && o.hp < 60 && dist3(o.ms.pos, p.ms.pos) < Math.max(8, ab.radius));
      case 'self_low': return p.hp < 40;
      case 'ally_threatened': return sim.players.some((o) => o.alive && o.team === p.team && enemies.some((e) => e.charging && distXZ(e.pos, o.ms.pos) < 18));
      case 'ball_nearby': return p.heldBall < 0 && sim.balls.some((b) => b.state === BallState.Loose && dist3(b.pos, p.ms.pos) < ab.radius && dist3(b.pos, p.ms.pos) > 2.5);
    }
    return false;
  }

  private tacticalPoint(enemies: SeenEnemy[]): Vec3 {
    const p = this.p, sim = this.sim;
    const pts = sim.layout.tactical.filter((t) => t.team === p.team || sim.ffa);
    if (!pts.length) return { x: 0, y: 0, z: p.team === 0 ? -4 : 4 };
    // Takım arkadaşlarından uzak, rakiplere görece güvenli nokta; idx ile çeşitlendir
    let best = pts[0]!.pos, bestS = -1e9;
    for (const t of pts) {
      let s = -distXZ(t.pos, p.ms.pos) * 0.3;
      for (const m of sim.players) if (m !== p && m.alive && m.team === p.team) s -= Math.max(0, 6 - distXZ(m.ms.pos, t.pos)) * 1.5;
      if (t.kind === 'center') s += 2;
      if (t.kind === 'cover' && enemies.some((e) => e.holding)) s += 3;
      if (t.kind === 'high') s += this.prm.team * 2;
      s += ((p.idx * 7 + Math.round(t.pos.x)) % 5) * 0.3;
      if (s > bestS) { bestS = s; best = t.pos; }
    }
    return best;
  }

  private avoid(mx: number, mz: number): [number, number] {
    const p = this.p, sim = this.sim;
    if (Math.hypot(mx, mz) < 0.1) return [mx, mz];
    const tryDir = (a: number) => {
      const c = Math.cos(a), s = Math.sin(a);
      const dx = mx * c - mz * s, dz = mx * s + mz * c;
      const ahead = { x: p.ms.pos.x + dx * 1.4, y: p.ms.pos.y + 0.2, z: p.ms.pos.z + dz * 1.4 };
      for (const hz of sim.layout.hazards) if ((hz.type === 'lava' || hz.type === 'void') && pointInBox(ahead, hz.c, hz.h, 0.4)) return null;
      const from = { x: p.ms.pos.x, y: p.ms.pos.y + 0.6, z: p.ms.pos.z };
      const to = { x: ahead.x, y: p.ms.pos.y + 0.6, z: ahead.z };
      if (!sim.phys.lineOfSight(from, to)) return null;
      return [dx, dz] as [number, number];
    };
    if ((sim.tick + p.idx) % 3 !== 0) return [mx, mz];
    for (const a of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) { const r = tryDir(a); if (r) return r; }
    return [mx, mz];
  }
}

export { Action };
