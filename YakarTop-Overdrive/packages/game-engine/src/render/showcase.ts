import * as THREE from 'three';
import { getCharacter, PFlag, type SnapPlayer } from '@yt/shared';
import { PostPipeline, createToonMaterial, createNeonMaterial, createSky, toonGlobals, outlineGlobals } from '@yt/shaders';
import { CharacterLibrary } from './assets';
import { CharacterView } from './character';
import { VFX, Shape } from './vfx';
import { createBallModel } from './balls';

const idlePlayer = (yaw: number, x = 0): SnapPlayer => ({
  idx: 0, pos: { x, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, yaw, pitch: 0, hp: 100, energy: 100, ult: 0, action: 0, actionT: 0, actionDur: 0,
  actionDir: { x: 0, y: 0, z: 0 }, flags: PFlag.Alive | PFlag.Grounded, heldBall: -1, chargeT: 0, cds: [0, 0, 0, 0], dashCd: 0, rollCd: 0, airJumps: 0, airDash: 0,
  statuses: [], shield: 0, empower: 0, empowerAb: 0, ack: 0, castSlot: -1, staticCharge: 0, counterT: 0,
});

/** portrait: platform/gökyüzü/parçacık yok, son işlem atlanır, alfa korunur (şeffaf PNG portre üretimi için). */
export interface ShowcaseOptions { assetBase?: string; transparent?: boolean; bloom?: boolean; preserveDrawingBuffer?: boolean; msaa?: number; portrait?: boolean }

/**
 * Menü sahnesi: tek (veya birden çok) karakteri sahne ışığında, döner platform üzerinde gösterir.
 * Karakter seçimi, profil, sonuç ekranı ve portre/yükleme ekranı üretiminde kullanılır.
 */
export class CharacterShowcase {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
  readonly lib: CharacterLibrary;
  readonly post: PostPipeline;
  readonly vfx: VFX;
  private views: CharacterView[] = [];
  private stage = new THREE.Group();
  private ringMat: THREE.MeshBasicMaterial;
  private key: THREE.DirectionalLight;
  private rimL: THREE.DirectionalLight;
  private rimR: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private time = 0;
  private loadToken = 0;
  yaw = 0.35;
  targetYaw = 0.35;
  autoRotate = 0;
  focus: 'full' | 'bust' | 'face' = 'full';
  ball: THREE.Group | null = null;
  w = 1; h = 1;
  /** Çoklu karakter dizilişinde aralık (m) */
  spacing = 1.25;
  readonly portrait: boolean;
  /** Kadraj geçersiz kılma: y = boy oranı, d = mesafe (m) */
  frame: { y: number; d: number } | null = null;
  /** Baş kemiğini takip eden yakın kadraj (portre): d = mesafe, dy = baştan dikey kaydırma */
  headFrame: { d: number; dy: number } | null = null;
  private headPos = new THREE.Vector3();
  private headInit = false;

  constructor(readonly canvas: HTMLCanvasElement, opts: ShowcaseOptions = {}) {
    this.portrait = !!opts.portrait;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: !!opts.transparent || this.portrait, antialias: this.portrait, premultipliedAlpha: !this.portrait, preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.lib = new CharacterLibrary(opts.assetBase ?? '/characters/');
    this.post = new PostPipeline(this.renderer, { msaa: opts.msaa ?? 4, bloom: opts.bloom ?? true, bloomStrength: 0.6, bloomThreshold: 1.15, vignette: 0.35 });
    this.vfx = new VFX(this.scene, 1500, 0);
    this.vfx.camera = this.camera;
    // ışıklar: anahtar + iki renkli kenar ışığı (anime sahne aydınlatması)
    this.scene.add(new THREE.AmbientLight('#8a90c8', 0.12));
    this.scene.add(new THREE.HemisphereLight('#c8d0ff', '#302848', 0.18));
    this.key = new THREE.DirectionalLight('#fff4e6', 0.72);
    this.key.position.set(3.4, 4.2, 2.2); // yandan-üstten: cel gölge bandı yüzde ve gövdede görünür
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    const sc = this.key.shadow.camera as THREE.OrthographicCamera;
    sc.left = -2; sc.right = 2; sc.top = 3; sc.bottom = -1; sc.near = 0.5; sc.far = 12;
    this.key.shadow.bias = -0.0008; this.key.shadow.normalBias = 0.02;
    this.rimL = new THREE.DirectionalLight('#4fc8ff', 0.32); this.rimL.position.set(-4, 2, -3);
    this.rimR = new THREE.DirectionalLight('#ff4fb8', 0.26); this.rimR.position.set(4, 2.5, -3);
    this.scene.add(this.key, this.rimL, this.rimR);
    // platform
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.4, 0.18, 48), createToonMaterial({ color: '#1e2236', kind: 'env', surface: { type: 1, color2: '#262b44', lineColor: '#4a5590', scale: 2.5, lineGlow: 0.3 } }));
    disc.position.y = -0.09; disc.receiveShadow = true;
    this.ringMat = createNeonMaterial('#45f0ff', 3);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.025, 8, 96), this.ringMat);
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.005;
    this.stage.add(disc, ring);
    if (!this.portrait) this.scene.add(this.stage);
    this.sky = createSky({ top: '#070816', horizon: '#26144a', bottom: '#090614', sunDir: new THREE.Vector3(0.3, 0.6, -1), sunColor: '#ff7ad8', stars: 0.6, glow: '#5a2aff', glowAmt: 0.5, sunSize: 3 }, 80);
    if (!opts.transparent && !this.portrait) this.scene.add(this.sky);
    else { this.scene.background = null; this.renderer.setClearColor(0x000000, 0); }
  }

  /** Gösterilen karakteri değiştirir (yükleme bitince eskisi kaldırılır). */
  async show(characterIds: string[], pose: 'idle' | 'victory' | 'emote' | 'intro' | 'defeat' = 'idle'): Promise<void> {
    const token = ++this.loadToken;
    const views = await Promise.all(characterIds.map((id) => CharacterView.create(this.lib, id, { ring: false, outline: true, shadows: true })));
    if (token !== this.loadToken) { views.forEach((v) => v.dispose()); return; }
    for (const v of this.views) v.dispose();
    this.views = views;
    this.headInit = false;
    const n = views.length;
    views.forEach((v) => {
      this.scene.add(v.root);
      if (pose !== 'idle') v.playOverride(pose, pose === 'victory' || pose === 'defeat');
    });
    const def = getCharacter(characterIds[0]!);
    this.ringMat.color.set(def.palette.emissive).multiplyScalar(3);
    this.rimL.color.set(def.palette.accent);
    this.rimR.color.set(def.palette.emissive);
    this.stage.visible = n === 1;
    if (n === 1) this.vfx.burst(new THREE.Vector3(0, 0.1, 0), { count: 60, color: def.palette.emissive, color2: def.palette.accent, speed: 2.5, size: 0.06, life: 0.9, flat: true, shape: Shape.Star });
  }

  play(name: string, loop = false): void { for (const v of this.views) v.playOverride(name, loop); }

  showBall(on: boolean): void {
    if (on && !this.ball) { this.ball = createBallModel().group; this.ball.scale.setScalar(0.35); this.scene.add(this.ball); }
    if (this.ball) this.ball.visible = on;
  }

  resize(w: number, h: number, dpr = 1): void {
    this.w = w; this.h = h;
    const pr = Math.min(dpr, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.post.setSize(Math.round(w * pr), Math.round(h * pr));
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    outlineGlobals.uRes.value.set(w * pr, h * pr);
    this.vfx.setViewportHeight(h * pr);
  }

  render(dt: number): void {
    this.time += dt;
    toonGlobals.uTime.value = this.time;
    this.targetYaw += this.autoRotate * dt;
    this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 8);
    const nv = this.views.length;
    this.views.forEach((v, i) => v.update(idlePlayer(this.yaw, (i - (nv - 1) / 2) * this.spacing), dt, 0));
    const v0 = this.views[0];
    const hgt = v0?.info?.height ?? 1.7;
    const n = Math.max(1, this.views.length);
    const fr = this.frame ? { y: hgt * this.frame.y, d: this.frame.d } : this.focus === 'face' ? { y: hgt * 0.9, d: 1.3 } : this.focus === 'bust' ? { y: hgt * 0.75, d: 2.6 } : { y: hgt * 0.5, d: Math.max(5.4, (n * this.spacing + 0.6) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * this.camera.aspect)) };
    if (this.headFrame && v0) {
      const h = v0.headWorld(new THREE.Vector3());
      if (!this.headInit) { this.headPos.copy(h); this.headInit = true; } else this.headPos.lerp(h, Math.min(1, dt * 6));
      const t = this.headPos.clone().add(new THREE.Vector3(0, this.headFrame.dy, 0));
      this.camera.position.set(t.x, t.y + 0.03, t.z + this.headFrame.d);
      this.camera.lookAt(t);
    } else {
      this.camera.position.set(0, fr.y + 0.15, fr.d);
      this.camera.lookAt(0, fr.y, 0);
    }
    if (this.ball && v0) {
      const hand = v0.handWorld(new THREE.Vector3());
      this.ball.position.copy(hand);
      this.ball.rotation.y += dt;
    }
    this.vfx.update(dt);
    // hafif yükselen parçacıklar
    if (this.portrait) { this.renderer.render(this.scene, this.camera); return; }
    if (Math.random() < dt * 20 && v0) this.vfx.emit(new THREE.Vector3((Math.random() - 0.5) * 2.4, 0.05, (Math.random() - 0.5) * 2.4), new THREE.Vector3(0, 0.5 + Math.random() * 0.6, 0), v0.def.palette.emissive, v0.def.palette.accent, 0.035, 2.2, Shape.Soft);
    this.post.render(this.scene, this.camera, dt);
  }

  dispose(): void {
    for (const v of this.views) v.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
