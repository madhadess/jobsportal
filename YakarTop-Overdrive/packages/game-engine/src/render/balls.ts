import * as THREE from 'three';
import { BallState, ELEMENT_COLORS, Element, PHYS, ThrowKind, type SnapBall } from '@yt/shared';
import { createToonMaterial, createTrailMaterial, createFieldMaterial, createOutlineMaterial, createGroundZoneMaterial } from '@yt/shaders';

/**
 * OVERDRIVE topu: iki renkli paneller + birbirine kenetlenen parlak dikiş (özgün tasarım).
 * Dikiş eğrisi: x = a·cos t + b·cos 3t, y = a·sin t − b·sin 3t, z = 2√(ab)·sin 2t (normalize).
 */
function seamPoint(t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const a = 0.62, b = 0.38;
  out.set(a * Math.cos(t) + b * Math.cos(3 * t), a * Math.sin(t) - b * Math.sin(3 * t), 2 * Math.sqrt(a * b) * Math.sin(2 * t));
  return out.normalize();
}

class SeamCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private r: number) { super(); }
  override getPoint(t: number, out = new THREE.Vector3()): THREE.Vector3 { return seamPoint(t * Math.PI * 2, out).multiplyScalar(this.r); }
}

let _ballGeo: { body: THREE.BufferGeometry; seam: THREE.BufferGeometry } | null = null;
export function ballGeometry(): { body: THREE.BufferGeometry; seam: THREE.BufferGeometry } {
  if (_ballGeo) return _ballGeo;
  const body = new THREE.IcosahedronGeometry(1, 5);
  const pos = body.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const samples: THREE.Vector3[] = [];
  for (let i = 0; i < 256; i++) samples.push(seamPoint((i / 256) * Math.PI * 2));
  const v = new THREE.Vector3();
  const A = new THREE.Color('#f4f1ea'), B = new THREE.Color('#1b2140');
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    // en yakın dikiş noktasına göre taraf: dikiş noktasındaki "iç" normal ile işaret
    let best = 0, bd = 9;
    for (let k = 0; k < samples.length; k++) { const d = v.distanceToSquared(samples[k]!); if (d < bd) { bd = d; best = k; } }
    const s0 = samples[best]!, s1 = samples[(best + 1) % samples.length]!;
    const tangent = s1.clone().sub(s0);
    const side = new THREE.Vector3().crossVectors(s0, tangent).dot(v);
    const c = side >= 0 ? A : B;
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  body.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const seam = new THREE.TubeGeometry(new SeamCurve(1.005), 200, 0.06, 6, true);
  _ballGeo = { body, seam };
  return _ballGeo;
}

/** Topun görsel modeli (menüde ve maçta kullanılır). */
export function createBallModel(): { group: THREE.Group; seamMat: THREE.MeshBasicMaterial; bodyMat: THREE.Material } {
  const { body, seam } = ballGeometry();
  const bodyMat = createToonMaterial({ color: 0xffffff, kind: 'cloth', vertexColors: true, rim: 0.4 });
  const seamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd25a').multiplyScalar(2.5), toneMapped: false });
  const g = new THREE.Group();
  const bm = new THREE.Mesh(body, bodyMat); bm.castShadow = true;
  const sm = new THREE.Mesh(seam, seamMat);
  const om = new THREE.Mesh(body, createOutlineMaterial({ color: 0x0b0b14, width: 1.8 }));
  g.add(bm, sm, om);
  return { group: g, seamMat, bodyMat };
}

const TRAIL_N = 26;

class Trail {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private pts: THREE.Vector3[] = [];
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  width = 0.3;
  constructor() {
    this.geo = new THREE.BufferGeometry();
    const n = TRAIL_N;
    this.posAttr = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    const at = new Float32Array(n * 2), as = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { at[i * 2] = at[i * 2 + 1] = i / (n - 1); as[i * 2] = -1; as[i * 2 + 1] = 1; }
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aT', new THREE.BufferAttribute(at, 1));
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(as, 1));
    this.geo.setIndex(idx);
    this.mat = createTrailMaterial();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  reset(): void { this.pts.length = 0; }
  push(p: THREE.Vector3): void {
    this.pts.unshift(p.clone());
    if (this.pts.length > TRAIL_N) this.pts.length = TRAIL_N;
  }
  fadeTail(): void { if (this.pts.length > 1) this.pts.pop(); }
  update(camPos: THREE.Vector3): void {
    const n = TRAIL_N, P = this.pts;
    const arr = this.posAttr.array as Float32Array;
    if (P.length < 2) { arr.fill(0); this.posAttr.needsUpdate = true; this.mesh.visible = false; return; }
    this.mesh.visible = true;
    const dir = new THREE.Vector3(), view = new THREE.Vector3(), side = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const k = Math.min(i, P.length - 1);
      const p = P[k]!;
      const q = P[Math.min(k + 1, P.length - 1)]!, r = P[Math.max(k - 1, 0)]!;
      dir.subVectors(r, q);
      if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
      view.subVectors(camPos, p);
      side.crossVectors(dir, view).normalize().multiplyScalar(this.width * (1 - (i / n) * 0.7));
      arr[i * 6] = p.x - side.x; arr[i * 6 + 1] = p.y - side.y; arr[i * 6 + 2] = p.z - side.z;
      arr[i * 6 + 3] = p.x + side.x; arr[i * 6 + 4] = p.y + side.y; arr[i * 6 + 5] = p.z + side.z;
    }
    this.posAttr.needsUpdate = true;
  }
  dispose(): void { this.geo.dispose(); this.mat.dispose(); }
}

export const TEAM_COLORS = [new THREE.Color('#38b6ff'), new THREE.Color('#ff4d5e')];
export const FFA_COLORS = ['#38b6ff', '#ff4d5e', '#ffd23f', '#7dff8a', '#c77dff', '#ff9a3d', '#3dffe0', '#ff6bd6'].map((c) => new THREE.Color(c));

class BallView {
  readonly group = new THREE.Group();
  readonly model: ReturnType<typeof createBallModel>;
  readonly trail = new Trail();
  readonly aura: THREE.Mesh;
  readonly marker: THREE.Mesh;
  private spinAxis = new THREE.Vector3(1, 0, 0);
  private lastState = -1;
  lastPos = new THREE.Vector3();
  seen = 0;
  constructor() {
    this.model = createBallModel();
    this.group.add(this.model.group);
    this.aura = new THREE.Mesh(new THREE.SphereGeometry(1.35, 24, 16), createFieldMaterial(0xffffff, 0));
    this.aura.renderOrder = 6;
    this.group.add(this.aura);
    const mg = new THREE.PlaneGeometry(1.6, 1.6); mg.rotateX(-Math.PI / 2);
    this.marker = new THREE.Mesh(mg, createGroundZoneMaterial(0xffe9a8));
    this.marker.renderOrder = 3;
  }
}

/** Sahnedeki tüm topların görselleri, izleri ve durum efektleri. */
export class BallRenderer {
  readonly group = new THREE.Group();
  private views = new Map<number, BallView>();
  private pool: BallView[] = [];
  /** Tutulan topun konumunu karakter elinden almak için */
  handOf: (playerIdx: number, out: THREE.Vector3) => boolean = () => false;
  groundAt: (x: number, z: number, y: number) => number = () => 0;
  teamColorOf: (team: number) => THREE.Color = (t) => TEAM_COLORS[t] ?? FFA_COLORS[t % FFA_COLORS.length]!;
  /** Topun her karede güncellenmiş konumu (efektler için) */
  readonly positions = new Map<number, THREE.Vector3>();

  constructor(private scene: THREE.Scene) { scene.add(this.group); }

  private get(id: number): BallView {
    let v = this.views.get(id);
    if (!v) {
      v = this.pool.pop() ?? new BallView();
      v.trail.reset();
      this.group.add(v.group, v.trail.mesh, v.marker);
      this.views.set(id, v);
    }
    return v;
  }

  update(balls: SnapBall[], dt: number, camPos: THREE.Vector3, time: number): void {
    for (const v of this.views.values()) v.seen = 0;
    const tmp = new THREE.Vector3();
    for (const b of balls) {
      const v = this.get(b.id);
      v.seen = 1;
      const r = PHYS.ballRadius * (b.size || 1);
      v.model.group.scale.setScalar(r);
      v.aura.scale.setScalar(r);
      const pos = new THREE.Vector3(b.pos.x, b.pos.y, b.pos.z);
      if (b.state === BallState.Held && b.owner >= 0 && this.handOf(b.owner, tmp)) pos.copy(tmp);
      v.group.position.copy(pos);
      this.positions.set(b.id, pos.clone());
      // dönüş: hız yönüne dik eksen etrafında
      const vel = new THREE.Vector3(b.vel.x, b.vel.y, b.vel.z);
      const spd = vel.length();
      if (spd > 0.5) v['spinAxis'].crossVectors(new THREE.Vector3(0, 1, 0), vel).normalize();
      const spinRate = b.state === BallState.Loose ? spd / Math.max(r, 0.05) : b.state === BallState.Held ? 0 : spd / Math.max(r, 0.05) * 0.5 + Math.abs(b.spin) * 2;
      if (spinRate > 0) v.model.group.rotateOnWorldAxis(v['spinAxis'], spinRate * dt);
      // renk: canlı top atanın takım rengi, element varsa element rengi
      const [ec1] = ELEMENT_COLORS[b.el as Element] ?? ELEMENT_COLORS[Element.None];
      const teamC = this.teamColorOf(b.team);
      const live = b.state === BallState.Live, pass = b.state === BallState.Pass, dead = b.state === BallState.Dead;
      const elemC = new THREE.Color(ec1);
      const seamC = b.state === BallState.Loose ? new THREE.Color('#ffd25a') : live ? (b.el ? elemC : teamC.clone()) : pass ? teamC.clone() : dead ? new THREE.Color('#555a66') : teamC.clone();
      const charged = live && (b.kind === ThrowKind.Charged || b.kind === ThrowKind.Ability || b.kind === ThrowKind.Counter);
      v.model.seamMat.color.copy(seamC).multiplyScalar(live ? (charged ? 5 : 3.2) : dead ? 0.6 : 2.2);
      // aura
      const am = v.aura.material as THREE.ShaderMaterial;
      const auraOn = live && (charged || b.perfectOnly || spd > 30) ? 1 : b.state === BallState.Loose ? 0.25 + 0.15 * Math.sin(time * 4 + b.id) : 0;
      am.uniforms.uIntensity!.value += (auraOn - (am.uniforms.uIntensity!.value as number)) * Math.min(1, dt * 12);
      (am.uniforms.uColor!.value as THREE.Color).copy(b.perfectOnly ? new THREE.Color('#ffffff') : seamC);
      v.aura.visible = (am.uniforms.uIntensity!.value as number) > 0.02;
      // iz
      if (live || pass) {
        if (v['lastState'] !== b.state) v.trail.reset();
        v.trail.push(pos);
        v.trail.width = r * (charged ? 2.6 : 1.7);
        (v.trail.mat.uniforms.uEdge!.value as THREE.Color).copy(seamC);
        v.trail.mat.uniforms.uIntensity!.value = pass ? 0.55 : charged ? 1.3 : 0.9;
      } else v.trail.fadeTail();
      v.trail.update(camPos);
      // yerdeki top işareti
      v.marker.visible = b.state === BallState.Loose;
      if (v.marker.visible) v.marker.position.set(pos.x, this.groundAt(pos.x, pos.z, pos.y) + 0.04, pos.z);
      v.lastPos.copy(pos);
      v['lastState'] = b.state;
    }
    for (const [id, v] of this.views) {
      if (!v.seen) {
        this.views.delete(id); this.positions.delete(id);
        this.group.remove(v.group, v.trail.mesh, v.marker);
        this.pool.push(v);
      }
    }
  }

  dispose(): void {
    for (const v of [...this.views.values(), ...this.pool]) { v.trail.dispose(); }
    this.group.removeFromParent();
  }
}
