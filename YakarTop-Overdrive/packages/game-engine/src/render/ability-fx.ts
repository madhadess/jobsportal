import * as THREE from 'three';
import { ABILITY_MAP, Element, ELEMENT_COLORS, StatusType, type SimEvent, type SnapClone, type SnapPlayer, type SnapWall, type SnapZone, type AbilityDef, type EffectSpec } from '@yt/shared';
import { createGroundZoneMaterial, createFieldMaterial, createToonMaterial, createOutlineMaterial } from '@yt/shaders';
import { Shape, type VFX } from './vfx';
import type { CharacterView } from './character';

/** Elemente göre parçacık dili (şekil, yerçekimi, ikincil davranış). */
interface ElementStyle { shape: Shape; gravity: number; smoke?: string; drag: number; spin: number }
const EL: Record<Element, ElementStyle> = {
  [Element.None]: { shape: Shape.Soft, gravity: 0, drag: 2, spin: 2 },
  [Element.Lightning]: { shape: Shape.Spark, gravity: 0, drag: 5, spin: 20 },
  [Element.Fire]: { shape: Shape.Soft, gravity: -3, smoke: '#3a2a26', drag: 2.2, spin: 3 },
  [Element.Ice]: { shape: Shape.Snow, gravity: 2, drag: 2.5, spin: 4 },
  [Element.Shadow]: { shape: Shape.Soft, gravity: -0.5, smoke: '#1a0d2e', drag: 2.5, spin: 2 },
  [Element.Light]: { shape: Shape.Star, gravity: -0.6, drag: 2, spin: 3 },
  [Element.Gravity]: { shape: Shape.Ring, gravity: 0, drag: 1, spin: 1 },
  [Element.Wind]: { shape: Shape.Spark, gravity: -0.4, drag: 1.6, spin: 8 },
  [Element.Time]: { shape: Shape.Ring, gravity: 0, drag: 2, spin: 2 },
  [Element.Tech]: { shape: Shape.Pixel, gravity: 0, drag: 3, spin: 0 },
  [Element.Spirit]: { shape: Shape.Soft, gravity: -1.5, drag: 2, spin: 2 },
  [Element.Blood]: { shape: Shape.Spark, gravity: 6, smoke: '#2a0008', drag: 1.5, spin: 6 },
  [Element.Water]: { shape: Shape.Soft, gravity: 7, drag: 1, spin: 2 },
};

export interface AbilityFxHost {
  vfx: VFX;
  scene: THREE.Scene;
  character(idx: number): CharacterView | undefined;
  player(idx: number): SnapPlayer | undefined;
  groundAt(x: number, z: number, y: number): number;
  shake(amount: number, fovKick?: number): void;
  isEnemy(team: number): boolean;
  /** Klon/hologram için karakter kopyası (asenkron yükleme) */
  spawnCharacterCopy(characterId: string): Promise<CharacterView>;
}

const v3 = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);

class ZoneView {
  readonly decal: THREE.Mesh;
  readonly dome: THREE.Mesh | null;
  readonly ab: AbilityDef | undefined;
  emitAcc = 0;
  constructor(z: SnapZone, enemy: boolean) {
    this.ab = ABILITY_MAP[z.ab]?.ability;
    const col = new THREE.Color(this.ab?.vfx.color ?? '#ffffff');
    const g = new THREE.PlaneGeometry(2, 2); g.rotateX(-Math.PI / 2);
    const mat = createGroundZoneMaterial(col);
    if (enemy) (mat.uniforms.uFill!.value as number) = 0.24;
    this.decal = new THREE.Mesh(g, mat);
    this.decal.renderOrder = 3;
    const domeStyles = ['divine_arena', 'absolute_zero', 'stasis', 'overclock_grid', 'static_field', 'gravity_pull', 'black_core', 'eclipse', 'cyclone', 'tempest', 'tsunami', 'chrono_break', 'fire_field', 'riptide', 'meridian'];
    if (this.ab && domeStyles.includes(this.ab.vfx.style)) {
      const fm = createFieldMaterial(col, this.ab.element === Element.Tech || this.ab.element === Element.Light ? 1 : 0.4);
      this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), fm);
      this.dome.renderOrder = 7;
    } else this.dome = null;
  }
}

class WallView {
  readonly group = new THREE.Group();
  readonly body: THREE.Mesh;
  readonly field: THREE.Mesh;
  constructor(team: number) {
    void team;
    this.body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createToonMaterial({ color: '#bfe6ff', kind: 'env', shade: '#7aa0e8', emissive: '#5ab8ff', emissiveIntensity: 0.35, transparent: true, opacity: 0.82, surface: { type: 4, color2: '#9fd0ff', lineColor: '#ffffff', scale: 1.4, lineGlow: 0.9 } }));
    this.body.castShadow = true;
    const outline = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), createOutlineMaterial({ color: '#1a2a48', width: 2 }));
    this.field = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.06, 1.2), createFieldMaterial('#9fdcff', 1));
    this.group.add(this.body, outline, this.field);
  }
}

class CloneView {
  view: CharacterView | null = null;
  loading = false;
}

/**
 * Yetenek görselleri: döküm (hazırlık/ateş) efektleri, alanlar, buz duvarları, klonlar, kalkanlar, güçlendirme auraları.
 * Her yetenek tanımındaki element + efekt türü + vfx renkleri ile veri güdümlü üretilir.
 */
export class AbilityFx {
  private zones = new Map<number, ZoneView>();
  private walls = new Map<number, WallView>();
  private clones = new Map<number, CloneView>();
  private shields = new Map<number, THREE.Mesh>();
  private auraAcc = new Map<number, number>();
  private group = new THREE.Group();
  private time = 0;

  constructor(private host: AbilityFxHost) { host.scene.add(this.group); }

  onEvent(e: SimEvent): void {
    const H = this.host, fx = H.vfx;
    if (e.t === 'cast') {
      const ab = ABILITY_MAP[e.ab]?.ability;
      if (!ab) return;
      const c1 = ab.vfx.color, c2 = ab.vfx.color2;
      const st = EL[ab.element] ?? EL[Element.None];
      const pos = v3(e.pos);
      const cv = H.character(e.p);
      const chest = cv?.chestBone ? cv.chestBone.getWorldPosition(new THREE.Vector3()) : pos.clone().add(new THREE.Vector3(0, 1.2, 0));
      const ult = ab.slot === 3;
      if (e.phase === 'start') {
        fx.burst(chest, { count: ult ? 70 : 26, color: c1, color2: c2, speed: ult ? 4 : 2.6, size: 0.12, life: 0.45, shape: st.shape, implode: true, drag: 0 });
        if (ult) {
          fx.ring(new THREE.Vector3(pos.x, H.groundAt(pos.x, pos.z, pos.y) + 0.05, pos.z), c1, 3.5, 0.9, true, 0.06);
          fx.flashLight(chest, c1, 5, 0.6);
          cv?.flash(c1, 0.35);
        }
        return;
      }
      if (e.phase === 'cancel') { fx.burst(chest, { count: 10, color: '#888899', speed: 2, size: 0.08, life: 0.3 }); return; }
      // ateş
      const dir = v3(e.dir);
      if (ab.camera.shake > 0) H.shake(ab.camera.shake * 0.6, ab.camera.fovKick);
      fx.flashLight(chest, c1, ult ? 9 : 4, ult ? 0.5 : 0.25);
      for (const eff of ab.effects) this.fireEffect(eff, ab, e.p, pos, chest, dir, st);
      if (ult) {
        fx.ring(chest, c2, 4, 0.5, false, 0.08);
        fx.burst(chest, { count: 90, color: c1, color2: c2, speed: 9, size: 0.18, life: 0.7, shape: st.shape, gravity: st.gravity, drag: st.drag });
      }
      return;
    }
    if (e.t === 'blink') {
      const from = v3(e.from).add(new THREE.Vector3(0, 1, 0)), to = v3(e.to).add(new THREE.Vector3(0, 1, 0));
      const p = H.player(e.p);
      const cv = H.character(e.p);
      const [c1, c2] = cv ? [cv.def.palette.emissive, cv.def.palette.accent] : ['#8a3dff', '#ff3dd8'];
      fx.burst(from, { count: 30, color: c1, color2: c2, speed: 3, size: 0.2, life: 0.5, smoke: false, shape: Shape.Soft });
      fx.burst(from, { count: 14, color: '#1a0d2e', speed: 1.2, size: 0.5, sizeEnd: 0.9, life: 0.7, smoke: true, alpha: 0.7 });
      fx.burst(to, { count: 30, color: c1, color2: c2, speed: 3.5, size: 0.2, life: 0.45, implode: true, drag: 0 });
      fx.beam(from, to, c1, 0.18, 0.35);
      void p;
      return;
    }
    if (e.t === 'chain') {
      const [c1] = ELEMENT_COLORS[e.el] ?? ELEMENT_COLORS[Element.Lightning];
      fx.beam(v3(e.from), v3(e.to), c1, 0.3, 0.6);
      fx.burst(v3(e.to), { count: 20, color: c1, color2: '#ffffff', speed: 5, size: 0.1, life: 0.3, shape: Shape.Spark, drag: 5 });
      return;
    }
    if (e.t === 'explode') {
      const [c1, c2] = ELEMENT_COLORS[e.el] ?? ELEMENT_COLORS[Element.Fire];
      const st = EL[e.el] ?? EL[Element.None];
      const p = v3(e.pos);
      fx.ring(new THREE.Vector3(p.x, H.groundAt(p.x, p.z, p.y) + 0.06, p.z), c1, e.r, 0.5, true);
      fx.ring(p, c2, e.r * 0.8, 0.35, false);
      fx.burst(p, { count: 60, color: c1, color2: c2, speed: e.r * 3, size: 0.2, life: 0.6, shape: st.shape, gravity: st.gravity, drag: st.drag });
      if (st.smoke) fx.burst(p, { count: 16, color: st.smoke, speed: e.r, size: 0.8, sizeEnd: 1.8, life: 1.1, smoke: true, alpha: 0.6, gravity: -1 });
      fx.flashLight(p, c1, 10, 0.35, e.r * 3);
      H.shake(0.35);
      return;
    }
    if (e.t === 'zone' && !e.on) {
      const ab = ABILITY_MAP[e.ab]?.ability;
      if (ab) fx.burst(v3(e.pos).add(new THREE.Vector3(0, 0.3, 0)), { count: 24, color: ab.vfx.color, color2: ab.vfx.color2, speed: 2, size: 0.12, life: 0.5, flat: true, radius: e.r * 0.5 });
      return;
    }
    if (e.t === 'heal') {
      const cv = H.character(e.p);
      if (cv) fx.burst(cv.root.position.clone().add(new THREE.Vector3(0, 0.8, 0)), { count: 18, color: '#7dffb0', color2: '#fff7a8', speed: 1.5, size: 0.14, life: 0.9, gravity: -2.5, radius: 0.4, shape: Shape.Star });
      return;
    }
    if (e.t === 'status' && e.on) {
      const cv = H.character(e.p);
      if (!cv) return;
      const p = cv.root.position.clone();
      if (e.s === StatusType.Stun) fx.burst(p.clone().add(new THREE.Vector3(0, 1.9, 0)), { count: 12, color: '#fff36b', speed: 1.2, size: 0.18, life: 0.8, shape: Shape.Star, flat: true });
      else if (e.s === StatusType.Root) fx.burst(p.clone().add(new THREE.Vector3(0, 0.2, 0)), { count: 24, color: '#bfefff', color2: '#ffffff', speed: 2, size: 0.16, life: 0.6, shape: Shape.Snow, flat: true });
      else if (e.s === StatusType.Marked) fx.ring(p.clone().add(new THREE.Vector3(0, 0.05, 0)), '#ff4040', 1.2, 0.5, true);
      else if (e.s === StatusType.Rampage) { fx.burst(p.clone().add(new THREE.Vector3(0, 1, 0)), { count: 40, color: '#ff2340', color2: '#300008', speed: 4, size: 0.18, life: 0.6, shape: Shape.Spark }); H.shake(0.25); }
      else if (e.s === StatusType.Haste) fx.burst(p.clone().add(new THREE.Vector3(0, 0.6, 0)), { count: 16, color: '#8dffc8', speed: 3, size: 0.1, life: 0.4, shape: Shape.Spark, flat: true });
      else if (e.s === StatusType.Silence) fx.ring(p.clone().add(new THREE.Vector3(0, 1.6, 0)), '#b06bff', 0.8, 0.5, false);
    }
  }

  private fireEffect(eff: EffectSpec, ab: AbilityDef, pIdx: number, pos: THREE.Vector3, chest: THREE.Vector3, dir: THREE.Vector3, st: ElementStyle): void {
    const H = this.host, fx = H.vfx, c1 = ab.vfx.color, c2 = ab.vfx.color2;
    const gy = H.groundAt(pos.x, pos.z, pos.y) + 0.05;
    switch (eff.type) {
      case 'dash': case 'leap':
        fx.ring(new THREE.Vector3(pos.x, gy, pos.z), c1, 1.6, 0.35);
        fx.burst(new THREE.Vector3(pos.x, pos.y + 0.5, pos.z), { count: 30, color: c1, color2: c2, speed: 4, size: 0.14, life: 0.45, shape: st.shape, flat: eff.type === 'dash', dir: eff.type === 'leap' ? new THREE.Vector3(0, 1, 0) : dir.clone().negate(), cone: 0.7, drag: st.drag });
        break;
      case 'instant_throw': case 'multi_throw':
        fx.burst(chest.clone().addScaledVector(dir, 0.6), { count: 26, color: c1, color2: c2, speed: 8, size: 0.12, life: 0.3, shape: st.shape, dir, cone: 0.35, drag: 4 });
        fx.ring(chest.clone().addScaledVector(dir, 0.9), c1, 0.9, 0.25, false, 0.15);
        break;
      case 'aoe': {
        const at = eff.at === 'self' ? new THREE.Vector3(pos.x, gy, pos.z) : new THREE.Vector3(pos.x + dir.x * (eff.range ?? 6), gy, pos.z + dir.z * (eff.range ?? 6));
        const gat = new THREE.Vector3(at.x, H.groundAt(at.x, at.z, pos.y + 2) + 0.05, at.z);
        fx.ring(gat, c1, eff.radius, 0.55);
        fx.ring(gat, c2, eff.radius * 0.6, 0.4);
        fx.burst(gat.clone().add(new THREE.Vector3(0, 0.3, 0)), { count: 70, color: c1, color2: c2, speed: eff.radius * 2.6, size: 0.2, life: 0.6, flat: true, shape: st.shape, drag: st.drag });
        if (st.smoke) fx.burst(gat, { count: 14, color: st.smoke, speed: eff.radius, size: 0.8, sizeEnd: 1.6, life: 1, smoke: true, alpha: 0.55, flat: true });
        fx.flashLight(gat.clone().add(new THREE.Vector3(0, 1, 0)), c1, 8, 0.35, eff.radius * 3);
        H.shake(0.3 + eff.radius * 0.03);
        break;
      }
      case 'heal':
        fx.ring(new THREE.Vector3(pos.x, gy, pos.z), c1, eff.radius, 0.7);
        fx.burst(new THREE.Vector3(pos.x, pos.y + 0.3, pos.z), { count: 40, color: c1, color2: c2, speed: 1.5, size: 0.15, life: 1.1, gravity: -2.5, radius: eff.radius * 0.5, shape: Shape.Star, flat: true });
        break;
      case 'shield':
        fx.burst(chest, { count: 24, color: c1, color2: c2, speed: 2.4, size: 0.14, life: 0.5, shape: Shape.Star });
        break;
      case 'status_self': case 'counter_stance': case 'pass_empower': case 'empower':
        fx.burst(chest, { count: 30, color: c1, color2: c2, speed: 3, size: 0.14, life: 0.5, shape: st.shape, drag: st.drag });
        fx.ring(new THREE.Vector3(pos.x, gy, pos.z), c1, 1.4, 0.4);
        break;
      case 'pull_ball':
        fx.ring(new THREE.Vector3(pos.x, gy, pos.z), c1, eff.radius, 0.6);
        fx.burst(chest, { count: 40, color: c1, color2: c2, speed: eff.radius * 1.5, size: 0.14, life: 0.5, implode: true, drag: 0, shape: Shape.Ring });
        break;
      case 'clone':
        fx.burst(new THREE.Vector3(pos.x, pos.y + 1, pos.z), { count: 18, color: '#20142e', speed: 1.5, size: 0.6, sizeEnd: 1.2, life: 0.9, smoke: true, alpha: 0.7 });
        fx.burst(new THREE.Vector3(pos.x, pos.y + 1, pos.z), { count: 20, color: c1, color2: c2, speed: 2.5, size: 0.14, life: 0.5, shape: st.shape });
        break;
      case 'rewind':
        fx.ring(chest, c1, 1.5, 0.6, false, 0.05);
        fx.ring(chest, c2, 2.2, 0.8, false, 0.04);
        fx.burst(chest, { count: 36, color: c1, color2: c2, speed: 2.5, size: 0.12, life: 0.6, shape: Shape.Ring, implode: true, drag: 0 });
        break;
      case 'mark_target':
        fx.burst(chest.clone().addScaledVector(dir, 1), { count: 30, color: c1, color2: c2, speed: 10, size: 0.08, life: 0.35, dir, cone: 0.3, shape: Shape.Spark });
        break;
      case 'hp_cost':
        fx.burst(chest, { count: 24, color: '#ff2340', color2: '#400010', speed: 3, size: 0.12, life: 0.5, shape: Shape.Spark, gravity: 6 });
        break;
      case 'wall': case 'zone': case 'blink':
        break; // anlık görüntü varlıkları / ayrı olaylar tarafından çizilir
    }
    void pIdx;
  }

  /** Her kare: alanlar, duvarlar, klonlar, kalkanlar ve auralar */
  update(dt: number, zones: SnapZone[], walls: SnapWall[], clones: SnapClone[], players: SnapPlayer[]): void {
    this.time += dt;
    const H = this.host, fx = H.vfx;
    // ── alanlar
    const seenZ = new Set<number>();
    for (const z of zones) {
      seenZ.add(z.id);
      let zv = this.zones.get(z.id);
      if (!zv) {
        zv = new ZoneView(z, H.isEnemy(z.team));
        this.group.add(zv.decal);
        if (zv.dome) this.group.add(zv.dome);
        this.zones.set(z.id, zv);
      }
      const gy = H.groundAt(z.pos.x, z.pos.z, z.pos.y + 1) + 0.04;
      zv.decal.position.set(z.pos.x, gy, z.pos.z);
      zv.decal.scale.setScalar(z.r);
      const dm = zv.decal.material as THREE.ShaderMaterial;
      dm.uniforms.uProgress!.value = z.total > 0 ? Math.max(0, z.ticks / z.total) : 1;
      dm.uniforms.uArmed!.value = z.armed ? 1 : 0.15;
      if (zv.dome) {
        zv.dome.position.set(z.pos.x, gy, z.pos.z);
        const grow = z.armed ? 1 : 0.2;
        const cur = zv.dome.scale.x / Math.max(z.r, 0.01);
        zv.dome.scale.setScalar(z.r * (cur + (grow - cur) * Math.min(1, dt * 8)));
        (zv.dome.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = z.armed ? 0.55 : 0.2;
      }
      // ortam parçacıkları (alan büyüklüğüne orantılı)
      if (z.armed && zv.ab) {
        const st = EL[zv.ab.element] ?? EL[Element.None];
        zv.emitAcc += dt * z.r * z.r * 3;
        while (zv.emitAcc > 1) {
          zv.emitAcc -= 1;
          const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * z.r;
          const p = new THREE.Vector3(z.pos.x + Math.cos(a) * rr, gy + 0.1, z.pos.z + Math.sin(a) * rr);
          const up = zv.ab.element === Element.Gravity ? new THREE.Vector3(-Math.cos(a), 0.2, -Math.sin(a)).multiplyScalar(1.5) : new THREE.Vector3(0, 1 + Math.random(), 0);
          fx.emit(p, up, zv.ab.vfx.color, zv.ab.vfx.color2, 0.12, 0.9, st.shape, st.gravity * 0.3);
        }
      }
    }
    for (const [id, zv] of this.zones) if (!seenZ.has(id)) { zv.decal.removeFromParent(); zv.dome?.removeFromParent(); this.zones.delete(id); }
    // ── duvarlar
    const seenW = new Set<number>();
    for (const w of walls) {
      seenW.add(w.id);
      let wv = this.walls.get(w.id);
      if (!wv) {
        wv = new WallView(w.team);
        this.group.add(wv.group);
        this.walls.set(w.id, wv);
        fx.burst(new THREE.Vector3(w.pos.x, w.pos.y, w.pos.z), { count: 40, color: '#bfefff', color2: '#ffffff', speed: 4, size: 0.18, life: 0.6, shape: Shape.Snow });
        H.shake(0.2);
      }
      wv.group.position.set(w.pos.x, w.pos.y, w.pos.z);
      wv.group.rotation.y = w.yaw;
      const k = Math.min(1, wv.group.userData.grow = Math.min(1, (wv.group.userData.grow ?? 0) + dt * 6));
      wv.group.scale.set(w.w, w.h * k, w.t);
      const hpk = w.maxHp > 0 ? w.hp / w.maxHp : 1;
      (wv.field.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = 0.35 + (1 - hpk) * 0.8;
      (wv.field.material as THREE.ShaderMaterial).uniforms.uHit!.value = Math.max(0, ((wv.field.material as THREE.ShaderMaterial).uniforms.uHit!.value as number) - dt * 4);
      if (wv.group.userData.hp !== undefined && w.hp < wv.group.userData.hp) (wv.field.material as THREE.ShaderMaterial).uniforms.uHit!.value = 1;
      wv.group.userData.hp = w.hp;
    }
    for (const [id, wv] of this.walls) if (!seenW.has(id)) {
      fx.burst(wv.group.position.clone(), { count: 60, color: '#d8f4ff', color2: '#7fc8ff', speed: 6, size: 0.2, life: 0.8, shape: Shape.Snow, gravity: 8, radius: 1 });
      wv.group.removeFromParent(); this.walls.delete(id);
    }
    // ── klonlar
    const seenC = new Set<number>();
    for (const c of clones) {
      seenC.add(c.id);
      let cv = this.clones.get(c.id);
      if (!cv) { cv = new CloneView(); this.clones.set(c.id, cv); }
      const owner = H.character(c.owner);
      if (!cv.view && !cv.loading && owner) {
        cv.loading = true;
        void H.spawnCharacterCopy(owner.def.id).then((v) => {
          if (!this.clones.has(c.id)) { v.dispose(); return; }
          cv!.view = v; this.group.add(v.root);
          v.setRingVisible(false);
        });
      }
      if (cv.view) {
        const p0 = players.find((p) => p.idx === c.owner);
        const fake: SnapPlayer = { ...(p0 ?? ({} as SnapPlayer)), idx: -1, pos: c.pos, vel: c.mode === 0 ? { x: Math.sin(c.yaw) * 6, y: 0, z: Math.cos(c.yaw) * 6 } : { x: 0, y: 0, z: 0 }, yaw: c.yaw, pitch: 0, action: 0, actionT: 0, actionDur: 0, flags: 2 | 1, statuses: [], heldBall: -1 };
        cv.view.update(fake, dt, H.groundAt(c.pos.x, c.pos.z, c.pos.y));
        // hologram titremesi (sabit mod) — dikkatli oyuncular ayırt edebilir
        if (c.mode === 1) cv.view.u.uFade.value = Math.random() < 0.06 ? 0.55 : 0.92;
      }
    }
    for (const [id, cv] of this.clones) if (!seenC.has(id)) {
      if (cv.view) { fx.burst(cv.view.root.position.clone().add(new THREE.Vector3(0, 1, 0)), { count: 20, color: '#2a1840', speed: 1.4, size: 0.6, sizeEnd: 1.1, life: 0.8, smoke: true, alpha: 0.7 }); cv.view.dispose(); }
      this.clones.delete(id);
    }
    // ── kalkanlar ve güçlendirme auraları
    for (const p of players) {
      const cv = H.character(p.idx);
      if (!cv) continue;
      const shielded = p.shield > 0 || p.statuses.some((s) => s.type === StatusType.Shield);
      let sh = this.shields.get(p.idx);
      if (shielded && !sh) {
        const ab = cv.def.abilities.find((a) => a.effects.some((e) => e.type === 'shield'));
        sh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), createFieldMaterial(ab?.vfx.color ?? '#9fe8ff', 1));
        sh.renderOrder = 7;
        this.group.add(sh); this.shields.set(p.idx, sh);
      }
      if (sh) {
        sh.visible = shielded && cv.root.visible;
        sh.position.copy(cv.root.position).add(new THREE.Vector3(0, 0.95, 0));
        sh.scale.set(0.85, 1.15, 0.85);
        if (!shielded) { fx.burst(sh.position.clone(), { count: 30, color: '#d8f8ff', speed: 4, size: 0.12, life: 0.4, shape: Shape.Star }); sh.removeFromParent(); this.shields.delete(p.idx); }
      }
      // güçlendirme (empower): elin etrafında dönen parçacıklar
      if (p.empower > 0 && cv.root.visible) {
        const ab = p.empowerAb > 0 ? cv.def.abilities[p.empowerAb - 1] : undefined;
        const c1 = ab?.vfx.color ?? cv.def.palette.emissive, c2 = ab?.vfx.color2 ?? cv.def.palette.accent;
        const st = EL[ab?.element ?? cv.def.element] ?? EL[Element.None];
        let acc = (this.auraAcc.get(p.idx) ?? 0) + dt * (ab?.slot === 3 ? 70 : 30);
        const hand = cv.handWorld(new THREE.Vector3());
        while (acc > 1) {
          acc -= 1;
          const a = Math.random() * Math.PI * 2;
          const r = ab?.slot === 3 ? 0.9 : 0.35;
          const pos = ab?.slot === 3 ? cv.root.position.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.1 + Math.random() * 1.8, Math.sin(a) * r)) : hand.clone().add(new THREE.Vector3(Math.cos(a) * r, (Math.random() - 0.5) * 0.3, Math.sin(a) * r));
          fx.emit(pos, new THREE.Vector3(-Math.sin(a) * 1.5, 0.6, Math.cos(a) * 1.5), c1, c2, 0.09, 0.4, st.shape, st.gravity * 0.2);
        }
        this.auraAcc.set(p.idx, acc);
      }
    }
  }

  clear(): void {
    for (const zv of this.zones.values()) { zv.decal.removeFromParent(); zv.dome?.removeFromParent(); }
    for (const wv of this.walls.values()) wv.group.removeFromParent();
    for (const cv of this.clones.values()) cv.view?.dispose();
    for (const s of this.shields.values()) s.removeFromParent();
    this.zones.clear(); this.walls.clear(); this.clones.clear(); this.shields.clear();
  }
}
