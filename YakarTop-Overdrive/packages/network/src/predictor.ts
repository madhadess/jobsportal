/**
 * İstemci tarafı tahmin + sunucu uzlaştırması (yalnızca yerel oyuncunun hareketi).
 * Sunucu ile birebir aynı stepMovement fonksiyonu ve aynı arena fiziği kullanılır.
 * Sunucudan gelen her anlık görüntüde: yerel durum sunucunun onayladığı (ack) duruma sıfırlanır,
 * onaylanmamış girdiler yeniden oynatılır; görsel konum hatası birkaç karede yumuşatılarak kapatılır.
 */
import { buildArenaLayout, Action, BallState, Btn, DT, PFlag, BALL, ENERGY, StatusType as ST, type ArenaId, type InputFrame, type Snapshot, type SnapPlayer, type SelfState, type TeamSize, type Vec3, type MatchKind, type MatchRules, type StatusType } from '@yt/shared';
import { ArenaPhysics, initPhysics, type Collider } from '@yt/physics';
import { computeMoveMods, newMoveState, stepMovement, cloneMoveState, startAction, type MoveEvent, type MoveState } from '@yt/game-engine/sim';

/** Tahmin edilen dövüş durumu (sunucudaki combatPreMove'un hareketi etkileyen kısmının aynası). */
interface CombatState { holding: boolean; charging: boolean; catchCd: number; energy: number }
interface Pending { input: InputFrame; tick: number; pre: CombatState }

const canThrowIn = (a: Action) => a === Action.None || a === Action.Slide || a === Action.Pickup || a === Action.WallJump || a === Action.Dash || a === Action.AirDash || a === Action.Throw;

/** corrections: 2 cm–3 m arası tahmin hataları; teleports: ≥3 m (yeniden doğma, tur başı, sunucu ışınlaması). */
export interface PredictorStats { corrections: number; teleports: number; reconciles: number; lastErrorM: number; maxErrorM: number; sumErrorM: number; replayed: number }

export class Predictor {
  phys!: ArenaPhysics;
  collider!: Collider;
  ms!: MoveState;
  private pending: Pending[] = [];
  private characterId = 'rai';
  private statuses: { type: StatusType; ticks: number; mag: number }[] = [];
  private castSlot = -1;
  private alive = true;
  private cs: CombatState = { holding: false, charging: false, catchCd: 0, energy: 0 };
  private teammatesAlive = 0;
  /** Oyuncu indeksi → takım (karşılama mesajından) */
  teamOf: number[] = [];
  private locked = true;
  private lastAckTick = 0;
  private lastAckSeq = 0;
  private wallIds = new Set<number>();
  private broken = new Set<number>();
  /** Görsel yumuşatma: gösterilen konum = tahmin + hata ofseti (sönümlenir) */
  visualOffset: Vec3 = { x: 0, y: 0, z: 0 };
  stats: PredictorStats = { corrections: 0, teleports: 0, reconciles: 0, lastErrorM: 0, maxErrorM: 0, sumErrorM: 0, replayed: 0 };

  async init(arenaId: ArenaId, teamSize: TeamSize, kind: MatchKind, rules: MatchRules, start: Vec3, yaw: number): Promise<void> {
    const R = await initPhysics();
    // Sunucudaki MatchSim ile birebir aynı yerleşim parametreleri
    const parkour = kind === 'parkour';
    const layout = buildArenaLayout(parkour ? 'parkour_lab' : arenaId, teamSize, parkour ? 3 : rules.ballsPerTeamSize[teamSize]);
    this.phys = new ArenaPhysics(R, layout, { barrier: rules.barrier && kind !== 'ffa' && !parkour });
    this.collider = this.phys.createPlayerCollider(0, start);
    this.ms = newMoveState(start, yaw);
    this.phys.refreshQueries();
  }

  dispose(): void { try { this.phys?.world.free(); } catch { /* */ } }

  /** Yerel girdi için bir tick ileri tahmin et. Olaylar (zıplama, atılma...) yalnızca ilk tahminde döner. */
  predict(input: InputFrame, estServerTick: number, events?: MoveEvent[]): void {
    const tick = this.lastAckTick + (input.seq - this.lastAckSeq);
    this.pending.push({ input, tick: Math.max(tick, Math.floor(estServerTick)), pre: { ...this.cs } });
    if (this.pending.length > 180) this.pending.shift();
    this.step(input, this.pending[this.pending.length - 1]!.tick, events);
  }

  /** Sunucudaki combatPreMove'un hareketi etkileyen eylem başlatmaları (girdi + yerel bilgiyle tahmin edilebilenler). */
  private predictCombat(input: InputFrame): void {
    const ms = this.ms, cs = this.cs;
    if (this.locked || !this.alive) { cs.charging = false; return; }
    const pressed = input.buttons & ~ms.prevButtons;
    const released = ms.prevButtons & ~input.buttons;
    const a = ms.action;
    const stunned = this.statuses.some((s) => s.type === ST.Stun) || a === Action.Stunned || a === Action.Hitstun;
    if (cs.holding) {
      const throwReady = canThrowIn(a) && !(a === Action.Throw && ms.actionT < 8);
      if ((input.buttons & Btn.Throw) !== 0 && throwReady && !stunned) cs.charging = true;
      if ((released & Btn.Throw) !== 0 && cs.charging && !stunned) {
        startAction(ms, Action.Throw, 14); cs.holding = false; cs.charging = false;
      } else if ((pressed & Btn.Catch) !== 0 && !stunned) {
        if (cs.charging) { cs.charging = false; startAction(ms, Action.Fake, 16); }
        else if (cs.energy >= ENERGY.parryCost && canThrowIn(a)) { cs.energy -= ENERGY.parryCost; startAction(ms, Action.Parry, BALL.parryTicks); }
      } else if ((pressed & Btn.Pass) !== 0 && !stunned && canThrowIn(a) && this.teammatesAlive > 0) {
        startAction(ms, Action.Pass, 10); cs.holding = false; cs.charging = false;
      }
    } else {
      cs.charging = false;
      if ((pressed & Btn.Catch) !== 0 && !stunned && cs.catchCd <= 0 && !this.statuses.some((s) => s.type === ST.Disarmed) &&
        (a === Action.None || a === Action.Slide || a === Action.Pickup || a === Action.WallJump || a === Action.Throw || a === Action.Pass)) {
        startAction(ms, Action.CatchStance, BALL.catchStanceTicks);
      }
    }
    if (a === Action.CatchStance && ms.actionT + 1 >= BALL.catchStanceTicks) cs.catchCd = BALL.catchCooldownTicks;
  }

  private step(input: InputFrame, tick: number, events?: MoveEvent[]): void {
    this.phys.updateMovers(tick * DT);
    this.phys.refreshQueries();
    this.predictCombat(input);
    const mods = computeMoveMods({ statuses: this.statuses, characterId: this.characterId, charging: this.cs.charging, action: this.ms.action, castSlot: this.castSlot, alive: this.alive }, this.locked);
    stepMovement(this.ms, input, this.phys, this.collider, tick, mods, events);
    if (this.cs.catchCd > 0) this.cs.catchCd--;
  }

  /** Sunucu anlık görüntüsüyle uzlaştır. */
  reconcile(snap: Snapshot, me: SnapPlayer, self: SelfState | 0, locked: boolean): void {
    this.characterId = this.characterId || 'rai';
    this.statuses = me.statuses;
    this.castSlot = me.castSlot;
    this.alive = (me.flags & PFlag.Alive) !== 0;
    this.locked = locked;
    this.teammatesAlive = snap.players.filter((o) => this.teamOf[o.idx] === this.teamOf[me.idx] && o.idx !== me.idx && (o.flags & PFlag.Alive) !== 0).length;
    this.syncWorld(snap);
    // Sunucu durumu → MoveState
    const before = { ...this.ms.pos };
    const ms = this.ms;
    ms.pos = { ...me.pos }; ms.vel = { ...me.vel }; ms.yaw = me.yaw; ms.pitch = me.pitch;
    ms.grounded = (me.flags & PFlag.Grounded) !== 0;
    ms.action = me.action as Action; ms.actionT = me.actionT; ms.actionDur = me.actionDur; ms.actionDir = { ...me.actionDir };
    ms.dashCd = me.dashCd; ms.rollCd = me.rollCd; ms.airJumps = me.airJumps; ms.airDash = me.airDash;
    this.cs = { holding: me.heldBall >= 0, charging: (me.flags & PFlag.Charging) !== 0, catchCd: 0, energy: me.energy };
    if (self) {
      const [coyote, jumpBuf, wallT, wnx, wnz, wallLock, knockT, groundMover, prevButtons, sprinting, onIce, airT, , px, py, pz, vx, vy, vz, catchCd, charging, energy] = self;
      ms.coyote = coyote; ms.jumpBuf = jumpBuf; ms.wallT = wallT; ms.wallN = { x: wnx / 1000, y: 0, z: wnz / 1000 }; ms.wallLock = wallLock; ms.knockT = knockT;
      ms.groundMover = groundMover; ms.prevButtons = prevButtons; ms.sprinting = sprinting === 1; ms.onIce = onIce === 1; ms.airT = airT;
      if (px !== undefined) {
        ms.pos = { x: px / 10000, y: py! / 10000, z: pz! / 10000 }; ms.vel = { x: vx! / 10000, y: vy! / 10000, z: vz! / 10000 };
        this.cs.catchCd = catchCd!; this.cs.charging = charging === 1; this.cs.energy = energy! / 100;
      }
    }
    this.collider.setTranslation({ x: ms.pos.x, y: ms.pos.y + 0.9, z: ms.pos.z });
    // Onaylanan girdileri at, kalanları yeniden oynat
    this.lastAckSeq = me.ack;
    this.lastAckTick = snap.tick;
    this.pending = this.pending.filter((p) => p.input.seq > me.ack);
    let t = snap.tick;
    for (const p of this.pending) { t++; p.tick = t; p.pre = { ...this.cs }; this.step(p.input, t); }
    this.stats.replayed = this.pending.length;
    const err = Math.hypot(this.ms.pos.x - before.x, this.ms.pos.y - before.y, this.ms.pos.z - before.z);
    this.stats.lastErrorM = err;
    this.stats.reconciles++;
    if (err > 0.02) {
      if (err < 3) {
        this.stats.corrections++;
        this.stats.sumErrorM += err;
        this.stats.maxErrorM = Math.max(this.stats.maxErrorM, err);
        // Küçük hatalar: görsel ofsete ekle (yumuşak düzeltme)
        this.visualOffset.x += before.x - this.ms.pos.x; this.visualOffset.y += before.y - this.ms.pos.y; this.visualOffset.z += before.z - this.ms.pos.z;
      } else { this.stats.teleports++; this.visualOffset = { x: 0, y: 0, z: 0 }; } // ışınlanma/yeniden doğma: anında
    }
  }

  setCharacter(id: string): void { this.characterId = id; }

  /** Kare başına çağrılır: görsel ofseti sönümle. */
  decayVisual(dtSec: number): void {
    const k = Math.exp(-dtSec * 14);
    this.visualOffset.x *= k; this.visualOffset.y *= k; this.visualOffset.z *= k;
  }

  get renderPos(): Vec3 { return { x: this.ms.pos.x + this.visualOffset.x, y: this.ms.pos.y + this.visualOffset.y, z: this.ms.pos.z + this.visualOffset.z }; }
  get pendingCount(): number { return this.pending.length; }
  snapshotState(): MoveState { return cloneMoveState(this.ms); }

  private syncWorld(snap: Snapshot): void {
    const ids = new Set(snap.walls.map((w) => w.id));
    for (const w of snap.walls) if (!this.wallIds.has(w.id)) { this.phys.addWall(w.id, w.pos, w.yaw, w.w, w.h, w.t); this.wallIds.add(w.id); }
    for (const id of [...this.wallIds]) if (!ids.has(id)) { this.phys.removeWall(id); this.wallIds.delete(id); }
    for (const id of snap.broken) if (!this.broken.has(id)) { this.phys.setBreakableEnabled(id, false); this.broken.add(id); }
    for (const id of [...this.broken]) if (!snap.broken.includes(id)) { this.phys.setBreakableEnabled(id, true); this.broken.delete(id); }
  }
}

void BallState;
