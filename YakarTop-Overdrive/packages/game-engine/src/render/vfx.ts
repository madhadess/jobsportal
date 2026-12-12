import * as THREE from 'three';
import { createParticleMaterial, createShockwaveMaterial, createBeamMaterial } from '@yt/shaders';

export const enum Shape { Soft = 0, Star = 1, Ring = 2, Spark = 3, Snow = 4, Pixel = 5 }

export interface BurstOptions {
  count: number;
  color: THREE.ColorRepresentation;
  color2?: THREE.ColorRepresentation;
  speed?: number;
  speedVar?: number;
  size?: number;
  sizeEnd?: number;
  life?: number;
  lifeVar?: number;
  shape?: Shape;
  gravity?: number;
  drag?: number;
  /** Yön verilirse koni içinde, yoksa küresel */
  dir?: THREE.Vector3;
  cone?: number;
  /** Yatay disk (y hızı küçük) */
  flat?: boolean;
  /** Başlangıç konum dağılımı yarıçapı */
  radius?: number;
  alpha?: number;
  /** normal (alfa) karışım — duman */
  smoke?: boolean;
  spin?: number;
  /** Parçacıklar bir noktaya doğru çekilir (şarj) */
  implode?: boolean;
}

class ParticleLayer {
  readonly points: THREE.Points;
  private n = 0;
  readonly cap: number;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private c0: Float32Array; private c1: Float32Array;
  private size: Float32Array; private s0: Float32Array; private s1: Float32Array; private life: Float32Array; private maxLife: Float32Array;
  private shape: Float32Array; private rot: Float32Array; private rotV: Float32Array; private grav: Float32Array; private drag: Float32Array; private a0: Float32Array;
  private geo: THREE.BufferGeometry;
  constructor(cap: number, blending: THREE.Blending) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3); this.vel = new Float32Array(cap * 3); this.col = new Float32Array(cap * 4);
    this.c0 = new Float32Array(cap * 3); this.c1 = new Float32Array(cap * 3); this.a0 = new Float32Array(cap);
    this.size = new Float32Array(cap); this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap);
    this.life = new Float32Array(cap); this.maxLife = new Float32Array(cap); this.shape = new Float32Array(cap);
    this.rot = new Float32Array(cap); this.rotV = new Float32Array(cap); this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.geo = new THREE.BufferGeometry();
    const dyn = (a: Float32Array, k: number) => { const b = new THREE.BufferAttribute(a, k); b.setUsage(THREE.DynamicDrawUsage); return b; };
    this.geo.setAttribute('position', dyn(this.pos, 3));
    this.geo.setAttribute('aColor', dyn(this.col, 4));
    this.geo.setAttribute('aSize', dyn(this.size, 1));
    this.geo.setAttribute('aShape', dyn(this.shape, 1));
    this.geo.setAttribute('aRot', dyn(this.rot, 1));
    this.geo.setDrawRange(0, 0);
    this.points = new THREE.Points(this.geo, createParticleMaterial(blending));
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }
  spawn(p: THREE.Vector3, v: THREE.Vector3, c0: THREE.Color, c1: THREE.Color, alpha: number, s0: number, s1: number, life: number, shape: number, grav: number, drag: number, spin: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.c0[i * 3] = c0.r; this.c0[i * 3 + 1] = c0.g; this.c0[i * 3 + 2] = c0.b;
    this.c1[i * 3] = c1.r; this.c1[i * 3 + 1] = c1.g; this.c1[i * 3 + 2] = c1.b;
    this.a0[i] = alpha; this.s0[i] = s0; this.s1[i] = s1; this.life[i] = 0; this.maxLife[i] = life; this.shape[i] = shape;
    this.grav[i] = grav; this.drag[i] = drag; this.rot[i] = Math.random() * 6.28; this.rotV[i] = (Math.random() - 0.5) * spin;
  }
  update(dt: number): void {
    let i = 0;
    while (i < this.n) {
      this.life[i]! += dt;
      if (this.life[i]! >= this.maxLife[i]!) { this.kill(i); continue; }
      const t = this.life[i]! / this.maxLife[i]!;
      const dr = Math.max(0, 1 - this.drag[i]! * dt);
      this.vel[i * 3]! *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1]! * dr - this.grav[i]! * dt; this.vel[i * 3 + 2]! *= dr;
      this.pos[i * 3]! += this.vel[i * 3]! * dt; this.pos[i * 3 + 1]! += this.vel[i * 3 + 1]! * dt; this.pos[i * 3 + 2]! += this.vel[i * 3 + 2]! * dt;
      this.rot[i]! += this.rotV[i]! * dt;
      this.size[i] = this.s0[i]! + (this.s1[i]! - this.s0[i]!) * t;
      this.col[i * 4] = this.c0[i * 3]! + (this.c1[i * 3]! - this.c0[i * 3]!) * t;
      this.col[i * 4 + 1] = this.c0[i * 3 + 1]! + (this.c1[i * 3 + 1]! - this.c0[i * 3 + 1]!) * t;
      this.col[i * 4 + 2] = this.c0[i * 3 + 2]! + (this.c1[i * 3 + 2]! - this.c0[i * 3 + 2]!) * t;
      // hızlı belirme, yumuşak sönme
      this.col[i * 4 + 3] = this.a0[i]! * Math.min(1, t * 12) * (1 - t * t);
      i++;
    }
    this.geo.setDrawRange(0, this.n);
    for (const k of ['position', 'aColor', 'aSize', 'aShape', 'aRot']) (this.geo.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }
  private kill(i: number): void {
    const j = --this.n;
    if (i === j) return;
    const cp = (a: Float32Array, k: number) => { for (let q = 0; q < k; q++) a[i * k + q] = a[j * k + q]!; };
    cp(this.pos, 3); cp(this.vel, 3); cp(this.col, 4); cp(this.c0, 3); cp(this.c1, 3);
    for (const a of [this.size, this.s0, this.s1, this.life, this.maxLife, this.shape, this.rot, this.rotV, this.grav, this.drag, this.a0]) a[i] = a[j]!;
  }
  clear(): void { this.n = 0; this.geo.setDrawRange(0, 0); }
  get count(): number { return this.n; }
  setScale(px: number): void { ((this.points.material as THREE.ShaderMaterial).uniforms.uScale!.value as number) = px; (this.points.material as THREE.ShaderMaterial).uniforms.uScale!.value = px; }
}

interface Timed { obj: THREE.Object3D; t: number; life: number; update: (k: number, dt: number) => void; done?: () => void }

/** Pooled efekt sistemi. Kalite ayarı parçacık sayısını ölçekler. */
export class VFX {
  readonly group = new THREE.Group();
  private add: ParticleLayer;
  private alpha: ParticleLayer;
  private timed: Timed[] = [];
  private lights: { light: THREE.PointLight; t: number; life: number; i0: number }[] = [];
  private ringPool: THREE.Mesh[] = [];
  private beamPool: THREE.Mesh[] = [];
  density = 1;
  camera: THREE.Camera | null = null;
  private tmpV = new THREE.Vector3();
  private tmpC0 = new THREE.Color();
  private tmpC1 = new THREE.Color();

  constructor(scene: THREE.Scene, maxParticles = 6000, maxLights = 4) {
    this.add = new ParticleLayer(maxParticles, THREE.AdditiveBlending);
    this.alpha = new ParticleLayer(Math.round(maxParticles / 3), THREE.NormalBlending);
    this.group.add(this.add.points, this.alpha.points);
    // Işık sayısı değişince shader yeniden derlenmesin diye sabit sayıda ışık tutulur
    for (let i = 0; i < maxLights; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 9, 1.6);
      l.castShadow = false;
      this.group.add(l);
      this.lights.push({ light: l, t: 1, life: 0, i0: 0 });
    }
    scene.add(this.group);
  }

  setViewportHeight(px: number): void {
    // gl_PointSize = boyut * uScale / derinlik  →  uScale = yükseklik / (2·tan(fov/2))
    const fov = (this.camera as THREE.PerspectiveCamera | null)?.fov ?? 75;
    const s = px / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.add.setScale(s); this.alpha.setScale(s);
  }

  burst(at: THREE.Vector3, o: BurstOptions): void {
    const n = Math.max(1, Math.round(o.count * this.density));
    const c0 = this.tmpC0.set(o.color), c1 = this.tmpC1.set(o.color2 ?? o.color);
    const layer = o.smoke ? this.alpha : this.add;
    const sp = o.speed ?? 4, sv = o.speedVar ?? 0.5;
    const v = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      // yön
      if (o.dir) {
        const cone = o.cone ?? 0.5;
        v.copy(o.dir).normalize();
        const r = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * cone);
        v.add(r).normalize();
      } else {
        v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
        if (v.lengthSq() < 1e-4) v.set(0, 1, 0);
        v.normalize();
        if (o.flat) { v.y *= 0.12; v.normalize(); }
      }
      const speed = sp * (1 - sv + Math.random() * sv * 2);
      p.copy(at);
      if (o.radius) p.add(this.tmpV.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(o.radius * 2));
      if (o.implode) { const off = v.clone().multiplyScalar(speed * 0.35); p.add(off); v.multiplyScalar(-speed); } else v.multiplyScalar(speed);
      const life = (o.life ?? 0.6) * (1 - (o.lifeVar ?? 0.3) + Math.random() * (o.lifeVar ?? 0.3) * 2);
      layer.spawn(p, v, c0, c1, o.alpha ?? 1, o.size ?? 0.15, o.sizeEnd ?? (o.size ?? 0.15) * 0.3, life, o.shape ?? Shape.Soft, o.gravity ?? 0, o.drag ?? 1.5, o.spin ?? 4);
    }
  }

  /** Tek parçacık (sürekli yayıcılar için) */
  emit(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.ColorRepresentation, color2: THREE.ColorRepresentation, size: number, life: number, shape: Shape = Shape.Soft, gravity = 0, smoke = false, alpha = 1): void {
    if (Math.random() > this.density) return;
    (smoke ? this.alpha : this.add).spawn(at, vel, this.tmpC0.set(color), this.tmpC1.set(color2), alpha, size, size * 0.3, life, shape, gravity, 1.2, 3);
  }

  /** Şok dalgası halkası. horizontal=false ise kameraya bakar. */
  ring(at: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, life = 0.45, horizontal = true, thick = 0.12): void {
    const m = this.ringPool.pop() ?? new THREE.Mesh(new THREE.PlaneGeometry(2, 2), createShockwaveMaterial());
    const mat = m.material as THREE.ShaderMaterial;
    (mat.uniforms.uColor!.value as THREE.Color).set(color);
    mat.uniforms.uThick!.value = thick;
    m.position.copy(at);
    m.scale.setScalar(radius);
    m.renderOrder = 8;
    if (horizontal) m.rotation.set(-Math.PI / 2, 0, 0);
    this.group.add(m);
    this.timed.push({
      obj: m, t: 0, life,
      update: (k) => {
        mat.uniforms.uProgress!.value = 1 - Math.pow(1 - k, 2.2);
        if (!horizontal && this.camera) m.quaternion.copy(this.camera.quaternion);
      },
      done: () => { m.removeFromParent(); this.ringPool.push(m); },
    });
  }

  /** Zincir şimşek / enerji ışını */
  beam(from: THREE.Vector3, to: THREE.Vector3, color: THREE.ColorRepresentation, life = 0.25, width = 0.5): void {
    const m = this.beamPool.pop() ?? new THREE.Mesh(new THREE.PlaneGeometry(1, 1), createBeamMaterial());
    const mat = m.material as THREE.ShaderMaterial;
    (mat.uniforms.uColor!.value as THREE.Color).set(color);
    mat.uniforms.uSeed!.value = Math.random() * 100;
    const mid = from.clone().add(to).multiplyScalar(0.5);
    const len = from.distanceTo(to);
    m.position.copy(mid);
    m.renderOrder = 9;
    this.group.add(m);
    const dir = to.clone().sub(from).normalize();
    this.timed.push({
      obj: m, t: 0, life,
      update: (k) => {
        mat.uniforms.uLife!.value = 1 - k;
        // eksen hizalı billboard: x ekseni ışın yönü, yüz kameraya
        const cam = this.camera;
        if (cam) {
          const toCam = cam.position.clone().sub(mid).normalize();
          const up = new THREE.Vector3().crossVectors(toCam, dir).normalize();
          const fwd = new THREE.Vector3().crossVectors(dir, up);
          m.matrix.makeBasis(dir.clone().multiplyScalar(len), up.multiplyScalar(width), fwd).setPosition(mid);
          m.matrixAutoUpdate = false;
          m.matrixWorldNeedsUpdate = true;
        }
      },
      done: () => { m.removeFromParent(); m.matrixAutoUpdate = true; this.beamPool.push(m); },
    });
  }

  /** Kısa süreli darbe ışığı */
  flashLight(at: THREE.Vector3, color: THREE.ColorRepresentation, intensity = 6, life = 0.25, dist = 8): void {
    if (!this.lights.length) return;
    let best = this.lights[0]!;
    for (const l of this.lights) if (l.t >= l.life) { best = l; break; } else if (l.life - l.t < best.life - best.t) best = l;
    best.light.position.copy(at);
    best.light.color.set(color);
    best.light.distance = dist;
    best.i0 = intensity; best.t = 0; best.life = life;
    best.light.intensity = intensity;
  }

  /** Genel zamanlanmış nesne (yetenek modelleri vb.) */
  timedObject(obj: THREE.Object3D, life: number, update: (k: number, dt: number) => void, done?: () => void): void {
    this.group.add(obj);
    this.timed.push({ obj, t: 0, life, update, done: done ?? (() => obj.removeFromParent()) });
  }

  update(dt: number): void {
    this.add.update(dt);
    this.alpha.update(dt);
    for (let i = this.timed.length - 1; i >= 0; i--) {
      const t = this.timed[i]!;
      t.t += dt;
      const k = Math.min(1, t.t / t.life);
      t.update(k, dt);
      if (t.t >= t.life) { t.done?.(); this.timed.splice(i, 1); }
    }
    for (const l of this.lights) {
      if (l.t < l.life) { l.t += dt; l.light.intensity = l.i0 * Math.max(0, 1 - l.t / l.life); }
      else l.light.intensity = 0;
    }
  }

  get particleCount(): number { return this.add.count + this.alpha.count; }

  clear(): void {
    this.add.clear(); this.alpha.clear();
    for (const t of this.timed) t.done?.();
    this.timed = [];
  }
}
