import RAPIER_NS from '@dimforge/rapier3d-compat';
import {
  Group, groups, PHYS, BALL, moverPosition, type ArenaLayout, type ArenaBox, type Mover, type Vec3,
} from '@yt/shared';

export type Rapier = typeof RAPIER_NS;
export type World = RAPIER_NS.World;
export type Collider = RAPIER_NS.Collider;
export type RigidBody = RAPIER_NS.RigidBody;
export type KCC = RAPIER_NS.KinematicCharacterController;

let rapierPromise: Promise<Rapier> | null = null;
/** Rapier WASM modülünü bir kez başlatır (Node ve tarayıcıda çalışır). */
export function initPhysics(): Promise<Rapier> {
  if (!rapierPromise) rapierPromise = RAPIER_NS.init().then(() => RAPIER_NS);
  return rapierPromise;
}
export function rapierSync(): Rapier { return RAPIER_NS; }

export type ColliderKind = 'world' | 'mover' | 'barrier' | 'wall' | 'breakable' | 'ball' | 'player';
export interface ColliderInfo { kind: ColliderKind; id: number; tag?: string }

const quatFromEuler = (x: number, y: number, z: number) => {
  // XYZ sırası (three.js varsayılanı ile aynı)
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return { x: s1 * c2 * c3 + c1 * s2 * s3, y: c1 * s2 * c3 - s1 * c2 * s3, z: c1 * c2 * s3 + s1 * s2 * c3, w: c1 * c2 * c3 - s1 * s2 * s3 };
};

export interface MoverRuntime { mover: Mover; collider: Collider; pos: Vec3; delta: Vec3 }

/**
 * Arena fizik dünyası. Sunucu (tam simülasyon) ve istemci (yalnızca hareket tahmini) aynı sınıfı kullanır,
 * böylece istemci tahmini ile sunucu sonucu aynı çarpışma geometrisine dayanır.
 */
export class ArenaPhysics {
  readonly R: Rapier;
  readonly world: World;
  readonly layout: ArenaLayout;
  readonly info = new Map<number, ColliderInfo>();
  readonly movers: MoverRuntime[] = [];
  readonly moverByHandle = new Map<number, MoverRuntime>();
  readonly breakables = new Map<number, Collider>();
  readonly walls = new Map<number, Collider>();
  readonly kcc: KCC;
  barrier: Collider | null = null;

  constructor(R: Rapier, layout: ArenaLayout, opts: { barrier: boolean; gravity?: number }) {
    this.R = R;
    this.layout = layout;
    this.world = new R.World({ x: 0, y: -(opts.gravity ?? 13), z: 0 });
    this.world.timestep = 1 / 60;
    for (const b of layout.boxes) this.addStaticBox(b);
    for (const m of layout.movers) {
      const col = this.addBoxCollider(m.box, 'mover', m.id);
      const rt: MoverRuntime = { mover: m, collider: col, pos: { ...m.box.c }, delta: { x: 0, y: 0, z: 0 } };
      this.movers.push(rt);
      this.moverByHandle.set(col.handle, rt);
    }
    if (opts.barrier) {
      const desc = R.ColliderDesc.cuboid(layout.halfX + 2, 30, PHYS.barrierHalfThickness)
        .setTranslation(0, 25, 0)
        .setCollisionGroups(groups(Group.BARRIER, Group.PLAYER));
      this.barrier = this.world.createCollider(desc);
      this.info.set(this.barrier.handle, { kind: 'barrier', id: 0 });
    }
    this.kcc = this.world.createCharacterController(0.02);
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.enableAutostep(PHYS.stepHeight, 0.15, false);
    this.kcc.enableSnapToGround(0.3);
    this.kcc.setMaxSlopeClimbAngle((PHYS.maxSlopeDeg * Math.PI) / 180);
    this.kcc.setMinSlopeSlideAngle((55 * Math.PI) / 180);
    this.kcc.setSlideEnabled(true);
    this.kcc.setApplyImpulsesToDynamicBodies(false);
    this.updateMovers(0);
    this.world.step(); // geniş faz yapısını kur (sorgular için gerekli)
  }

  /** Statik/kinematik değişikliklerden sonra sorgu yapılarını tazeler (istemci dünyasında dinamik gövde yoktur). */
  refreshQueries(): void { this.world.step(); }

  private addBoxCollider(b: ArenaBox, kind: ColliderKind, id: number): Collider {
    const R = this.R;
    const q = quatFromEuler(b.rotX ?? 0, b.rotY ?? 0, b.rotZ ?? 0);
    const desc = R.ColliderDesc.cuboid(b.h.x, b.h.y, b.h.z)
      .setTranslation(b.c.x, b.c.y, b.c.z)
      .setRotation(q)
      .setFriction(b.tag === 'ice' ? 0.05 : 0.7)
      .setRestitution(0.4)
      .setCollisionGroups(groups(Group.WORLD, Group.PLAYER | Group.BALL));
    const col = this.world.createCollider(desc);
    this.info.set(col.handle, { kind, id, tag: b.tag });
    return col;
  }

  private addStaticBox(b: ArenaBox): void {
    const col = this.addBoxCollider(b, b.breakable ? 'breakable' : 'world', b.id);
    if (b.breakable) this.breakables.set(b.id, col);
  }

  /** Hareketli platformları verilen zamana göre konumlandırır; delta, taşıma için saklanır. */
  updateMovers(timeSec: number): void {
    for (const m of this.movers) {
      const p = moverPosition(m.mover.path, timeSec);
      m.delta = { x: p.x - m.pos.x, y: p.y - m.pos.y, z: p.z - m.pos.z };
      m.pos = p;
      m.collider.setTranslation(p);
    }
  }

  setBreakableEnabled(id: number, enabled: boolean): void {
    this.breakables.get(id)?.setEnabled(enabled);
  }

  addWall(id: number, pos: Vec3, yaw: number, w: number, h: number, t: number): void {
    const R = this.R;
    const desc = R.ColliderDesc.cuboid(w / 2, h / 2, t / 2)
      .setTranslation(pos.x, pos.y + h / 2, pos.z)
      .setRotation(quatFromEuler(0, yaw, 0))
      .setCollisionGroups(groups(Group.WORLD, Group.PLAYER | Group.BALL));
    const col = this.world.createCollider(desc);
    this.info.set(col.handle, { kind: 'wall', id });
    this.walls.set(id, col);
  }
  removeWall(id: number): void {
    const c = this.walls.get(id);
    if (c) { this.info.delete(c.handle); this.world.removeCollider(c, false); this.walls.delete(id); }
  }

  createPlayerCollider(idx: number, feet: Vec3): Collider {
    const R = this.R;
    const desc = R.ColliderDesc.capsule(PHYS.playerHalfHeight, PHYS.playerRadius)
      .setTranslation(feet.x, feet.y + PHYS.playerHalfHeight + PHYS.playerRadius, feet.z)
      .setCollisionGroups(groups(Group.PLAYER, Group.WORLD | Group.BARRIER));
    const col = this.world.createCollider(desc);
    this.info.set(col.handle, { kind: 'player', id: idx });
    return col;
  }

  createBall(id: number, pos: Vec3): { body: RigidBody; collider: Collider } {
    const R = this.R;
    const bd = R.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setCcdEnabled(true).setLinearDamping(0).setAngularDamping(0.4);
    const body = this.world.createRigidBody(bd);
    const cd = R.ColliderDesc.ball(PHYS.ballRadius)
      .setDensity(PHYS.ballMass / ((4 / 3) * Math.PI * PHYS.ballRadius ** 3))
      .setRestitution(PHYS.ballRestitution)
      .setFriction(PHYS.ballFriction)
      .setCollisionGroups(groups(Group.BALL, Group.WORLD | Group.BALL))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
    const collider = this.world.createCollider(cd, body);
    this.info.set(collider.handle, { kind: 'ball', id });
    return { body, collider };
  }

  removeBall(body: RigidBody, collider: Collider): void {
    this.info.delete(collider.handle);
    this.world.removeRigidBody(body);
  }

  /** Oyuncu hareket filtresi: dünya + bariyer (oyuncular birbirinin içinden geçebilir). */
  readonly playerFilter = groups(Group.PLAYER, Group.WORLD | Group.BARRIER);
  readonly ballFilter = groups(Group.BALL, Group.WORLD);
  readonly worldFilter = groups(Group.SENSOR, Group.WORLD);

  /** Görüş hattı kontrolü (botlar ve yetenek hedefleme için). */
  lineOfSight(a: Vec3, b: Vec3): boolean {
    const R = this.R;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return true;
    const ray = new R.Ray(a, { x: dx / len, y: dy / len, z: dz / len });
    const hit = this.world.castRay(ray, len, true, undefined, this.worldFilter);
    return !hit;
  }

  /** Aşağı doğru zemin yüksekliği (nişan noktası projeksiyonu için). */
  groundHeight(x: number, z: number, fromY = 30): number | null {
    const R = this.R;
    const ray = new R.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 80, true, undefined, this.worldFilter);
    return hit ? fromY - hit.timeOfImpact : null;
  }

  /** Işın: ilk dünya çarpışma mesafesi. */
  rayDist(o: Vec3, d: Vec3, max: number): number {
    const R = this.R;
    const hit = this.world.castRay(new R.Ray(o, d), max, true, undefined, this.worldFilter);
    return hit ? hit.timeOfImpact : max;
  }

  free(): void { this.world.free(); }
}

export const PLAYER_CENTER_OFFSET = PHYS.playerHalfHeight + PHYS.playerRadius;
export { BALL };
