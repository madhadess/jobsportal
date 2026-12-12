import * as THREE from 'three';

export interface CameraSettings {
  fov: number;            // dikey FOV (derece)
  distance: number;       // omuz arkası mesafe
  shoulder: number;       // sağ omuz ofseti (m)
  height: number;
  shake: number;          // 0..1 sarsıntı ölçeği (erişilebilirlik)
  fovKick: number;        // 0..1 FOV vuruşu ölçeği
}

export const DEFAULT_CAMERA: CameraSettings = { fov: 78, distance: 4.4, shoulder: 0.65, height: 1.7, shake: 1, fovKick: 1 };

export type CameraMode = 'player' | 'follow' | 'orbit' | 'free' | 'cinematic' | 'inspect';

/**
 * Üçüncü şahıs kamera. Nişan yönü (yaw/pitch) girdiden gelir; kamera oyuncunun omzunun arkasına yerleşir,
 * arena geometrisine çarpınca öne kayar, sarsıntı ve FOV vuruşu uygular. İzleyici modları: takip, yörünge, serbest.
 */
export class GameCamera {
  readonly camera: THREE.PerspectiveCamera;
  settings: CameraSettings;
  mode: CameraMode = 'player';
  private trauma = 0;
  private kick = 0;
  private kickTarget = 0;
  private dist = 4.4;
  private raise = 0;
  private pivot = new THREE.Vector3();
  private noiseT = 0;
  /** Serbest kamera konumu */
  readonly free = { pos: new THREE.Vector3(0, 10, 18), yaw: Math.PI, pitch: -0.35 };
  /** Sinematik (intro/replay) hedefleri */
  readonly cine = { from: new THREE.Vector3(), to: new THREE.Vector3(), look: new THREE.Vector3(), t: 0, dur: 1, fov: 60 };
  /** İnceleme modu (replay/izleyici yakın çekim): hedef etrafında sabit dünya açısı */
  readonly inspect = { yaw: 0.6, pitch: -0.12, dist: 3.2, height: 1.15, spin: 0 };
  raycast: ((o: THREE.Vector3, d: THREE.Vector3, max: number) => number) | null = null;

  constructor(aspect: number, settings: Partial<CameraSettings> = {}) {
    this.settings = { ...DEFAULT_CAMERA, ...settings };
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, aspect, 0.08, 1500);
    this.dist = this.settings.distance;
  }

  setAspect(a: number): void { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }

  /** 0..1 sarsıntı ekler (karesel söner) */
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount * this.settings.shake); }
  fovPunch(deg: number): void { this.kick = Math.max(this.kick, deg * this.settings.fovKick); }
  /** Sürekli FOV hedefi (koşma, şarj) */
  setFovTarget(deg: number): void { this.kickTarget = deg * this.settings.fovKick; }

  /**
   * @param target takip edilen oyuncunun ayak konumu
   * @param yaw nişan yaw (0 = +Z)
   * @param pitch nişan pitch (+ yukarı)
   */
  update(dt: number, target: THREE.Vector3 | null, yaw: number, pitch: number): void {
    const s = this.settings;
    this.noiseT += dt;
    const cam = this.camera;
    if (this.mode === 'free') {
      cam.position.copy(this.free.pos);
      cam.rotation.set(this.free.pitch, this.free.yaw, 0, 'YXZ');
    } else if (this.mode === 'cinematic') {
      const c = this.cine;
      c.t = Math.min(c.dur, c.t + dt);
      const k = c.t / c.dur, e = k * k * (3 - 2 * k);
      cam.position.lerpVectors(c.from, c.to, e);
      cam.lookAt(c.look);
    } else if (this.mode === 'inspect' && target) {
      const q = this.inspect;
      q.yaw += q.spin * dt;
      const look = target.clone().add(new THREE.Vector3(0, q.height, 0));
      const dir = new THREE.Vector3(Math.sin(q.yaw) * Math.cos(q.pitch), -Math.sin(q.pitch), Math.cos(q.yaw) * Math.cos(q.pitch));
      if (this.pivot.lengthSq() === 0 || this.pivot.distanceToSquared(look) > 64) this.pivot.copy(look);
      this.pivot.lerp(look, 1 - Math.exp(-dt * 10));
      let d = q.dist;
      if (this.raycast) d = Math.max(0.5, Math.min(q.dist, this.raycast(this.pivot, dir, q.dist + 0.3) - 0.3));
      cam.position.copy(this.pivot).addScaledVector(dir, d);
      cam.lookAt(this.pivot);
    } else if (target) {
      const fwd = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
      const orbit = this.mode === 'orbit';
      const followDist = orbit ? 9 : s.distance;
      // pivot: oyuncu başı + omuz; yumuşatılmış (dikeyde daha yumuşak → zıplamada sarsılmaz)
      const desiredPivot = target.clone().add(new THREE.Vector3(0, s.height, 0)).addScaledVector(right, orbit ? 0 : s.shoulder);
      if (this.pivot.lengthSq() === 0 || this.pivot.distanceToSquared(desiredPivot) > 64) this.pivot.copy(desiredPivot);
      const kx = 1 - Math.exp(-dt * 30), ky = 1 - Math.exp(-dt * 12);
      this.pivot.x += (desiredPivot.x - this.pivot.x) * kx;
      this.pivot.z += (desiredPivot.z - this.pivot.z) * kx;
      this.pivot.y += (desiredPivot.y - this.pivot.y) * ky;
      // çarpışma: pivot → arka konum. Alçak siper engel olursa kamera yükselerek üstünden bakar.
      const back = fwd.clone().negate();
      let want = followDist, raise = 0;
      if (this.raycast) {
        const hit = this.raycast(this.pivot, back, followDist + 0.3);
        want = Math.max(0.6, Math.min(followDist, hit - 0.3));
        if (!orbit && want < followDist * 0.75) {
          const up = this.pivot.clone(); up.y += 0.75;
          const clear = this.raycast(this.pivot, new THREE.Vector3(0, 1, 0), 0.9);
          if (clear > 0.85) {
            const hit2 = this.raycast(up, back, followDist + 0.3);
            const w2 = Math.max(0.6, Math.min(followDist, hit2 - 0.3));
            if (w2 > want + 0.6) { want = w2; raise = 0.75; }
          }
        }
      }
      // içeri hızlı, dışarı yavaş
      this.dist += (want - this.dist) * (want < this.dist ? 1 - Math.exp(-dt * 40) : 1 - Math.exp(-dt * 4));
      this.raise += (raise - this.raise) * (1 - Math.exp(-dt * (raise > this.raise ? 18 : 5)));
      cam.position.copy(this.pivot).addScaledVector(back, this.dist);
      cam.position.y += this.raise;
      cam.lookAt(cam.position.clone().add(fwd));
    }
    // sarsıntı (Perlin benzeri yumuşak gürültü)
    if (this.trauma > 0) {
      const t2 = this.trauma * this.trauma;
      const n = (o: number) => Math.sin(this.noiseT * 47 + o) * 0.6 + Math.sin(this.noiseT * 83 + o * 2.3) * 0.4;
      cam.rotateZ(n(1) * 0.05 * t2);
      cam.rotateY(n(5) * 0.03 * t2);
      cam.rotateX(n(9) * 0.03 * t2);
      this.trauma = Math.max(0, this.trauma - dt * 1.6);
    }
    this.kick = Math.max(0, this.kick - dt * 30);
    const fov = (this.mode === 'cinematic' ? this.cine.fov : s.fov) + this.kick + this.kickTarget;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 14); cam.updateProjectionMatrix(); }
  }

  /** Nişan noktası: ekran merkezinden dünyaya ışın (çarpışma için). */
  /** Kameranın takip edilen pivot noktasına (baş/omuz) uzaklığı */
  get followDistance(): number { return this.camera.position.distanceTo(this.pivot); }

  aimRay(): THREE.Ray {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return new THREE.Ray(this.camera.position.clone(), dir);
  }

  startCinematic(from: THREE.Vector3, to: THREE.Vector3, look: THREE.Vector3, dur: number, fov = 55): void {
    this.mode = 'cinematic';
    Object.assign(this.cine, { from: from.clone(), to: to.clone(), look: look.clone(), t: 0, dur, fov });
  }
}
