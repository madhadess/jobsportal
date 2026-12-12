import * as THREE from 'three';
import { Action, PFlag, StatusType, getCharacter, type CharacterDef, type SnapPlayer } from '@yt/shared';
import { createToonMaterial, createOutlineMaterial, createInstanceUniforms, type ToonInstanceUniforms, type ToonKind } from '@yt/shaders';
import type { CharacterLibrary, CharacterManifestEntry } from './assets';

/** GLTFLoader düğüm adlarındaki '.' karakterini kaldırır (PropertyBinding.sanitizeNodeName). */
const bn = (n: string): string => THREE.PropertyBinding.sanitizeNodeName(n);

const FACE_MATS = new Set(['eye_white', 'iris', 'iris2', 'pupil', 'highlight', 'lash', 'brow', 'mouth', 'teeth', 'blush', 'mark']);
const UPPER_BONES = new Set(['spine', 'chest', 'neck', 'head', 'shoulder.L', 'upper_arm.L', 'forearm.L', 'hand.L', 'shoulder.R', 'upper_arm.R', 'forearm.R', 'hand.R'].map(bn));
/** Yalnızca üst gövdede oynatılabilen (yürürken üst katman) klipler */
const OVERLAY = ['charge', 'catch_stance', 'throw', 'throw_air', 'pass', 'feint', 'pickup', 'steal', 'catch', 'perfect_catch'] as const;
const LOCO = ['idle', 'run', 'sprint', 'run_back', 'strafe_left', 'strafe_right'] as const;

function kindFor(name: string): ToonKind {
  if (name === 'skin') return 'skin';
  if (name === 'hair' || name === 'hair_tip') return 'hair';
  if (FACE_MATS.has(name)) return name === 'iris' || name === 'iris2' || name === 'highlight' ? 'emissive' : 'eye';
  if (name === 'emissive' || name === 'visor' || name === 'blade') return 'emissive';
  if (name === 'metal' || name === 'horn') return 'metal';
  return 'cloth';
}

interface Spring { bone: THREE.Bone; ang: THREE.Vector2; vel: THREE.Vector2; stiff: number; damp: number; gain: number }

export interface CharacterViewOptions {
  outline?: boolean;
  shadows?: boolean;
  /** Takım rengi (yer halkası, kenar ışığı) */
  teamColor?: THREE.ColorRepresentation;
  /** Yer halkası göster */
  ring?: boolean;
  isLocal?: boolean;
}

/**
 * Tek bir oyuncunun görseli: toon materyalli iskeletli model, anahat, animasyon durum makinesi,
 * prosedürel ikincil hareket (saç/pelerin yayları, nişan eğimi, eğilme), vuruş flaşı, eriyerek yok olma.
 */
export class CharacterView {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly def: CharacterDef;
  readonly u: ToonInstanceUniforms;
  readonly mixer: THREE.AnimationMixer;
  readonly info: CharacterManifestEntry | null;
  private actions = new Map<string, THREE.AnimationAction>();
  private weights = new Map<THREE.AnimationAction, number>();
  private targets = new Map<THREE.AnimationAction, number>();
  private bones = new Map<string, THREE.Bone>();
  private springs: Spring[] = [];
  private outlines: THREE.SkinnedMesh[] = [];
  private bodyMeshes: THREE.Mesh[] = [];
  private ring: THREE.Mesh | null = null;
  private outlineMat: THREE.MeshBasicMaterial | null = null;
  // durum
  private locoPhase = 0;
  private curFull: string | null = null;
  private curFullAction: THREE.AnimationAction | null = null;
  private curOverlay: string | null = null;
  private curOverlayAction: THREE.AnimationAction | null = null;
  private lastAction = -1;
  private lastActionT = 0;
  private airState: 'ground' | 'jump' | 'fall' | 'double' = 'ground';
  private airTime = 0;
  private prevVel = new THREE.Vector3();
  private accel = new THREE.Vector3();
  private lean = new THREE.Vector2();
  private blinkT = 2;
  private override: { name: string; loop: boolean; t: number } | null = null;
  private oneShot: { name: string; t: number; dur: number } | null = null;
  private elimT = -1;
  private wasAlive = true;
  private aimPitch = 0;
  yawSmoothed = 0;
  readonly handBone: THREE.Bone | null;
  readonly headBone: THREE.Bone | null;
  readonly chestBone: THREE.Bone | null;
  visible = true;

  constructor(characterId: string, model: THREE.Object3D, clips: THREE.AnimationClip[], info: CharacterManifestEntry | null, private opts: CharacterViewOptions = {}) {
    this.def = getCharacter(characterId);
    this.model = model;
    this.info = info;
    this.u = createInstanceUniforms();
    this.root.add(model);
    this.root.name = `char_${characterId}`;
    model.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones.set(o.name, o as THREE.Bone); });
    this.handBone = this.bone(this.def.anim.handed === 'L' ? 'hand.L' : 'hand.R');
    this.headBone = this.bone('head');
    this.chestBone = this.bone('chest');
    this.setupMaterials();
    this.mixer = new THREE.AnimationMixer(model);
    this.setupActions(clips);
    this.setupSprings();
    if (opts.ring !== false) this.setupRing();
  }

  static async create(lib: CharacterLibrary, characterId: string, opts?: CharacterViewOptions): Promise<CharacterView> {
    const { root, clips, info } = await lib.instantiate(characterId);
    return new CharacterView(characterId, root, clips, info, opts);
  }

  bone(name: string): THREE.Bone | null { return this.bones.get(bn(name)) ?? null; }

  private setupMaterials(): void {
    const pal = this.def.palette;
    const outline = this.opts.outline !== false;
    if (outline) this.outlineMat = createOutlineMaterial({ color: pal.outline, width: 2.4, fade: this.u.uFade, dissolve: this.u.uDissolve });
    const matCache = new Map<string, THREE.Material>();
    const meshes: THREE.SkinnedMesh[] = [];
    this.model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); });
    for (const mesh of meshes) {
      const src = mesh.material as THREE.MeshStandardMaterial;
      const name = src.name;
      let mat: THREE.Material | undefined = matCache.get(name);
      if (!mat) {
        const kind = kindFor(name);
        const em = src.emissive && (src.emissive.r + src.emissive.g + src.emissive.b) > 0 ? src.emissive.clone() : null;
        const emI = em ? Math.max(src.emissiveIntensity ?? 1, 0.5) : 0;
        mat = createToonMaterial({
          color: src.color.clone(), kind, instance: this.u,
          emissive: em ?? 0x000000, emissiveIntensity: kind === 'emissive' ? emI * 1.2 : emI,
          rimColor: this.opts.teamColor ?? 0xffffff,
          side: name === 'cape' || name === 'hair' || name === 'hair_tip' ? THREE.DoubleSide : THREE.FrontSide,
        });
        mat.name = `${this.def.id}_${name}`;
        matCache.set(name, mat);
      }
      const useMat: THREE.Material = mat;
      src.dispose();
      mesh.material = useMat;
      mesh.frustumCulled = false; // iskelet animasyonu sınır kutusunu geçersiz kılar
      const isFace = FACE_MATS.has(name);
      mesh.castShadow = (this.opts.shadows ?? true) && !isFace;
      mesh.receiveShadow = !isFace;
      if (isFace) mesh.renderOrder = 1;
      this.bodyMeshes.push(mesh);
      if (outline && !isFace && this.outlineMat) {
        const o = new THREE.SkinnedMesh(mesh.geometry, this.outlineMat);
        o.bind(mesh.skeleton, mesh.bindMatrix);
        o.bindMode = mesh.bindMode;
        o.position.copy(mesh.position); o.quaternion.copy(mesh.quaternion); o.scale.copy(mesh.scale);
        o.frustumCulled = false;
        o.castShadow = false; o.receiveShadow = false;
        mesh.parent!.add(o);
        this.outlines.push(o);
      }
    }
  }

  private setupActions(clips: THREE.AnimationClip[]): void {
    for (const c of clips) {
      const a = this.mixer.clipAction(c);
      const loop = this.info?.anims[c.name]?.loop ?? ['idle', 'run', 'sprint', 'run_back', 'strafe_left', 'strafe_right', 'fall', 'slide', 'charge', 'catch_stance', 'stunned', 'victory', 'defeat'].includes(c.name);
      a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      a.clampWhenFinished = !loop;
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions.set(c.name, a);
      this.weights.set(a, 0);
      // üst gövde katmanı varyantı
      if ((OVERLAY as readonly string[]).includes(c.name)) {
        const up = new THREE.AnimationClip(c.name + '@upper', c.duration, c.tracks.filter((t) => UPPER_BONES.has(t.name.split('.')[0]!)));
        const ua = this.mixer.clipAction(up);
        ua.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
        ua.clampWhenFinished = !loop;
        ua.setEffectiveWeight(0);
        ua.play();
        this.actions.set(up.name, ua);
        this.weights.set(ua, 0);
      }
    }
    const blink = this.actions.get('blink');
    if (blink) { blink.setLoop(THREE.LoopOnce, 1); blink.clampWhenFinished = false; blink.stop(); }
  }

  private setupSprings(): void {
    const add = (name: string, stiff: number, damp: number, gain: number) => {
      const b = this.bone(name);
      if (b) this.springs.push({ bone: b, ang: new THREE.Vector2(), vel: new THREE.Vector2(), stiff, damp, gain });
    };
    add('hair1', 90, 9, 0.05);
    add('hair2', 60, 6, 0.08);
    add('cape1', 70, 8, 0.07);
    add('cape2', 45, 5, 0.1);
  }

  private setupRing(): void {
    const g = new THREE.RingGeometry(0.42, 0.52, 40, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.opts.teamColor ?? 0xffffff).multiplyScalar(this.opts.isLocal ? 2.2 : 1.4), transparent: true, opacity: this.opts.isLocal ? 0.95 : 0.7, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.ring = new THREE.Mesh(g, m);
    this.ring.position.y = 0.03;
    this.ring.renderOrder = 2;
    this.root.add(this.ring);
  }

  setTeamColor(c: THREE.ColorRepresentation, isLocal: boolean): void {
    this.opts.teamColor = c; this.opts.isLocal = isLocal;
    if (this.ring) {
      const m = this.ring.material as THREE.MeshBasicMaterial;
      m.color.set(c).multiplyScalar(isLocal ? 2.2 : 1.4);
      m.opacity = isLocal ? 0.95 : 0.7;
    }
  }

  setRingVisible(v: boolean): void { if (this.ring) this.ring.visible = v; }

  // ───────────────────────── animasyon yardımcıları ─────────────────────────
  private act(name: string): THREE.AnimationAction | undefined { return this.actions.get(name); }
  private dur(name: string): number { return this.act(name)?.getClip().duration ?? 0.5; }
  private ev(name: string, key: string, def = 0): number { return this.info?.anims[name]?.events[key] ?? def; }

  private startFull(name: string, startFrac = 0, rate = 1): void {
    const a = this.act(name);
    if (!a) return;
    this.curFull = name;
    this.curFullAction = a;
    a.reset();
    a.play();
    a.time = startFrac * a.getClip().duration;
    a.timeScale = rate;
    if (!this.weights.get(a)) this.weights.set(a, 0.0001);
  }

  private stopFull(): void { this.curFull = null; this.curFullAction = null; }

  private startOverlay(name: string, startFrac = 0, rate = 1): void {
    const a = this.act(name + '@upper') ?? this.act(name);
    if (!a) return;
    this.curOverlay = name;
    this.curOverlayAction = a;
    a.reset(); a.play();
    a.time = startFrac * a.getClip().duration;
    a.timeScale = rate;
  }

  private stopOverlay(): void { this.curOverlay = null; this.curOverlayAction = null; }

  /** Maç sonu, giriş, emote gibi tüm diğer durumları ezen animasyon. */
  playOverride(name: string | null, loop = false): void {
    if (!name) { this.override = null; this.stopFull(); return; }
    this.override = { name, loop, t: 0 };
    const a = this.act(name);
    if (a) { a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !loop; }
    this.startFull(name);
  }

  /** Olay tabanlı tek seferlik animasyon (örn. top çalma, iniş, çift zıplama). */
  playOneShot(name: string, overlay = false, rate = 1): void {
    if (overlay) { this.startOverlay(name, 0, rate); this.oneShot = { name: name + '@o', t: 0, dur: this.dur(name) / rate }; }
    else { this.startFull(name, 0, rate); this.oneShot = { name, t: 0, dur: this.dur(name) / rate }; }
  }

  flash(color: THREE.ColorRepresentation = 0xffffff, amount = 1): void {
    this.u.uFlashColor.value.set(color);
    this.u.uFlash.value = Math.max(this.u.uFlash.value, amount);
  }

  // ───────────────────────── kare güncellemesi ─────────────────────────
  /**
   * @param p oyuncunun bu karedeki (enterpole veya tahmin edilmiş) durumu
   * @param dt saniye
   * @param groundY ayakların altındaki zemin yüksekliği (gölge halkası için)
   */
  update(p: SnapPlayer, dt: number, groundY: number): void {
    const alive = (p.flags & PFlag.Alive) !== 0;
    const hidden = (p.flags & PFlag.Hidden) !== 0;
    // konum ve yön
    this.root.position.set(p.pos.x, p.pos.y, p.pos.z);
    const d = p.yaw - this.yawSmoothed;
    const wrapped = Math.atan2(Math.sin(d), Math.cos(d));
    this.yawSmoothed += wrapped * Math.min(1, dt * 22);
    this.root.rotation.y = this.yawSmoothed;
    if (this.ring) {
      this.ring.position.y = groundY - p.pos.y + 0.03;
      this.ring.visible = alive && !hidden;
    }
    // hız / ivme (ikincil hareket için)
    const vel = new THREE.Vector3(p.vel.x, p.vel.y, p.vel.z);
    if (dt > 0) this.accel.lerp(vel.clone().sub(this.prevVel).divideScalar(Math.max(dt, 1e-3)), Math.min(1, dt * 12));
    this.prevVel.copy(vel);

    // canlanma / elenme
    if (alive && !this.wasAlive) { this.elimT = -1; this.u.uDissolve.value = 0; this.override = null; this.stopFull(); }
    if (!alive && this.wasAlive) { this.elimT = 0; this.override = null; this.startFull('eliminated'); }
    this.wasAlive = alive;
    if (this.elimT >= 0) {
      this.elimT += dt;
      const dEl = this.dur('eliminated');
      this.u.uDissolve.value = Math.min(1, Math.max(0, (this.elimT - dEl - 0.25) / 0.9));
    }
    this.root.visible = this.visible && !hidden && this.u.uDissolve.value < 1;

    if (this.override) {
      this.override.t += dt;
      if (!this.override.loop && this.override.t > this.dur(this.override.name) + 0.05 && this.override.name !== 'eliminated' && this.override.name !== 'intro') {
        // tek seferlik geçersiz kılma bitti (emote vb.)
        if (this.override.name === 'emote') this.playOverride(null);
      }
    } else if (this.elimT < 0) {
      this.updateStateMachine(p, dt, vel);
    }

    this.updateWeights(dt);
    this.mixer.update(dt);
    this.updateProcedural(p, dt, vel);
    this.updateBlink(dt);
    this.updateStatusLook(p, dt);
  }

  private updateStateMachine(p: SnapPlayer, dt: number, vel: THREE.Vector3): void {
    const grounded = (p.flags & PFlag.Grounded) !== 0;
    const a = p.action as Action;
    const newInstance = a !== this.lastAction || (a !== Action.None && p.actionT + 1 < this.lastActionT);
    this.lastAction = a; this.lastActionT = p.actionT;
    const actDurSec = Math.max(1, p.actionDur) / 60;

    // havada durumu
    if (grounded) {
      if (this.airState !== 'ground' && this.airTime > 0.25 && a === Action.None) this.playOneShot('land', false, 1.4);
      this.airState = 'ground'; this.airTime = 0;
    } else {
      this.airTime += dt;
      if (this.airState === 'ground' && this.airTime > 0.06) this.airState = vel.y > 0.5 ? 'jump' : 'fall';
      if (this.airState === 'jump' && vel.y < -1) this.airState = 'fall';
    }

    // aksiyon başlangıcı → tam gövde / üst katman klibi
    if (newInstance) {
      this.oneShot = null;
      switch (a) {
        case Action.None: this.stopFull(); if (this.curOverlay && this.curOverlay !== 'charge' && this.curOverlay !== 'catch_stance') { /* bitişte kendiliğinden söner */ } break;
        case Action.Dash: case Action.AirDash: this.startFull('dash', 0, clampRate(this.dur('dash') / actDurSec)); break;
        case Action.Roll: this.startFull('roll', 0, clampRate(this.dur('roll') / actDurSec)); break;
        case Action.Slide: this.startFull('slide', 0, 1); break;
        case Action.WallJump: this.startFull('wall_jump', 0, clampRate(this.dur('wall_jump') / Math.max(actDurSec, 0.3))); break;
        case Action.Throw: {
          const clip = grounded ? 'throw' : 'throw_air';
          const rel = this.ev(clip, 'release', 0.18);
          const rem = (1 - rel) * this.dur(clip);
          this.startOverlay(clip, Math.max(0, rel - 0.06), clampRate(rem / Math.max(actDurSec, 0.25)));
          if (!grounded) this.startFull(clip, Math.max(0, rel - 0.06), clampRate(rem / Math.max(actDurSec, 0.25)));
          else this.stopFull();
          break;
        }
        case Action.Pass: { const rel = this.ev('pass', 'release', 0.3); this.startOverlay('pass', Math.max(0, rel - 0.1), 1.2); break; }
        case Action.Fake: this.startOverlay('feint', 0, clampRate(this.dur('feint') / Math.max(actDurSec, 0.2))); break;
        case Action.CatchStance: this.startOverlay('catch_stance', 0, 1); break;
        case Action.Parry: this.startOverlay('perfect_catch', 0, 1.3); break;
        case Action.Caught: this.startOverlay('catch', this.ev('catch', 'contact', 0.15), 1); break;
        case Action.Pickup: this.startOverlay('pickup', 0, clampRate(this.dur('pickup') / Math.max(actDurSec, 0.15))); break;
        case Action.Cast: {
          const clip = p.castSlot === 3 ? 'ultimate' : `ability${Math.max(0, p.castSlot) + 1}`;
          const cf = this.ev(clip, 'cast', 0.42) * this.dur(clip);
          this.startFull(clip, 0, clampRate(cf / Math.max(actDurSec, 0.05), 0.5, 3));
          break;
        }
        case Action.Hitstun: p.actionDur >= 40 ? this.startFull('knockdown', 0, clampRate(this.dur('knockdown') / actDurSec, 0.6, 2)) : this.startFull('hit', 0, clampRate(this.dur('hit') / Math.max(actDurSec, 0.2), 0.7, 2.2)); break;
        case Action.Stunned: this.startFull('stunned', 0, 1); break;
        case Action.Eliminated: this.startFull('eliminated'); break;
        case Action.Victory: this.startFull('victory'); break;
        case Action.Intro: this.startFull('intro', 0, clampRate(this.dur('intro') / Math.max(actDurSec, 0.5))); break;
      }
      // Yere düşürülmüşken bitiş → kalkma
    }
    // aksiyon bitti ama tam gövde klibi kaldıysa (örn. knockdown → getup)
    if (a === Action.None && this.curFull === 'knockdown') this.startFull('getup', 0.2, 1.6);
    if (this.curFull && this.curFullAction && !this.curFullAction.isRunning() && !this.curFullAction.getClip().name.match(/eliminated|victory|defeat/)) {
      if (!this.oneShot) this.stopFull();
    }
    if (a === Action.None && this.curFull && ['dash', 'roll', 'slide', 'wall_jump', 'hit', 'stunned', 'ability1', 'ability2', 'ability3', 'ultimate'].includes(this.curFull)) {
      const ca = this.curFullAction!;
      // kalan kısmı hızlıca bitir
      if (ca.time / ca.getClip().duration > 0.75 || this.curFull === 'slide' || this.curFull === 'stunned') this.stopFull();
    }
    // üst katman: şarj ve yakalama duruşu sürekli
    const charging = (p.flags & PFlag.Charging) !== 0;
    if (charging && a === Action.None && this.curOverlay !== 'charge') this.startOverlay('charge', 0, 1);
    if (!charging && this.curOverlay === 'charge') this.stopOverlay();
    if (a !== Action.CatchStance && this.curOverlay === 'catch_stance') this.stopOverlay();
    if (this.curOverlay && this.curOverlayAction && !this.curOverlayAction.isRunning() && this.curOverlay !== 'charge' && this.curOverlay !== 'catch_stance') this.stopOverlay();

    if (this.oneShot) {
      this.oneShot.t += dt;
      if (this.oneShot.t > this.oneShot.dur) {
        if (this.oneShot.name.endsWith('@o')) this.stopOverlay(); else if (this.curFull === this.oneShot.name) this.stopFull();
        this.oneShot = null;
      }
    }

    // lokomotion fazı (hıza bağlı adım)
    const spd = Math.hypot(vel.x, vel.z);
    const sprint = (p.flags & PFlag.Sprinting) !== 0;
    const runDur = this.dur(sprint ? 'sprint' : 'run');
    const stride = sprint ? 1.25 : 1.0; // adım döngüsü başına zaman ölçeği
    const refSpeed = sprint ? 8.5 : 6.2;
    this.locoPhase = (this.locoPhase + (dt / runDur) * Math.max(0.55, spd / refSpeed) * stride) % 1;
  }

  private updateWeights(dt: number): void {
    const tw = this.targets;
    tw.clear();
    const set = (name: string, w: number) => { const a = this.act(name); if (a) tw.set(a, (tw.get(a) ?? 0) + w); };
    const p = this.lastSnap;
    const fullActive = !!this.curFull;
    if (fullActive) set(this.curFull!, 1);
    else if (this.airState === 'jump' || this.airState === 'fall' || this.airState === 'double') {
      set(this.airState === 'jump' ? 'jump' : 'fall', 1);
    } else if (p) {
      // yönlü lokomotion karışımı
      const vx = p.vel.x, vz = p.vel.z;
      const spd = Math.hypot(vx, vz);
      const yaw = this.yawSmoothed;
      const fwd = vx * Math.sin(yaw) + vz * Math.cos(yaw);
      const right = -(vx * Math.cos(yaw) - vz * Math.sin(yaw)); // karakterin sağı = -X yerel
      const move = THREE.MathUtils.smoothstep(spd, 0.4, 2.2);
      const sprint = (p.flags & PFlag.Sprinting) !== 0 && fwd > 0;
      const tot = Math.abs(fwd) + Math.abs(right) + 1e-4;
      set('idle', 1 - move);
      if (fwd >= 0) set(sprint ? 'sprint' : 'run', move * fwd / tot); else set('run_back', move * -fwd / tot);
      if (right >= 0) set('strafe_right', move * right / tot); else set('strafe_left', move * -right / tot);
      // senkron faz
      for (const n of ['run', 'sprint', 'run_back', 'strafe_left', 'strafe_right']) { const a = this.act(n); if (a) a.time = this.locoPhase * a.getClip().duration; }
    } else set('idle', 1);
    if (this.curOverlay) {
      const oa = this.curOverlayAction!;
      tw.set(oa, (tw.get(oa) ?? 0) + (fullActive && this.curFull !== 'throw_air' ? 0 : 24));
    }
    // yumuşak geçiş
    const k = Math.min(1, dt * 14);
    for (const [a, w0] of this.weights) {
      const t = tw.get(a) ?? 0;
      let w = w0 + (t - w0) * (t > w0 ? Math.min(1, dt * 18) : k);
      if (w < 0.002) w = 0;
      this.weights.set(a, w);
      a.setEffectiveWeight(w);
      if (w > 0 && !a.isRunning() && a.getClip().name.match(/^(idle|run|sprint|run_back|strafe_left|strafe_right|fall|charge|catch_stance)/)) a.play();
    }
  }

  private lastSnap: SnapPlayer | null = null;

  private updateProcedural(p: SnapPlayer, dt: number, vel: THREE.Vector3): void {
    this.lastSnap = p;
    // Yerel ivmeyi karakter uzayına çevir
    const yaw = this.yawSmoothed;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    const aFwd = this.accel.x * s + this.accel.z * c;
    const aSide = this.accel.x * c - this.accel.z * s;
    const vFwd = vel.x * s + vel.z * c;
    // gövde eğilmesi (ivmeye doğru)
    this.lean.x += (THREE.MathUtils.clamp(aFwd * 0.012 + vFwd * 0.012, -0.22, 0.22) - this.lean.x) * Math.min(1, dt * 8);
    this.lean.y += (THREE.MathUtils.clamp(-aSide * 0.01, -0.18, 0.18) - this.lean.y) * Math.min(1, dt * 8);
    const hips = this.bone('hips');
    const q = new THREE.Quaternion();
    if (hips && !this.override && this.elimT < 0) {
      // dünya uzayında karakterin sağ ekseni etrafında öne eğilme
      const rightAxis = new THREE.Vector3(-c, 0, s);
      const fwdAxis = new THREE.Vector3(s, 0, c);
      q.setFromAxisAngle(rightAxis, -this.lean.x).multiply(new THREE.Quaternion().setFromAxisAngle(fwdAxis, this.lean.y));
      applyWorldDelta(hips, q);
    }
    // nişan eğimi: göğüs + boyun
    this.aimPitch += (THREE.MathUtils.clamp(p.pitch, -1.1, 1.1) - this.aimPitch) * Math.min(1, dt * 15);
    const alive = (p.flags & PFlag.Alive) !== 0;
    if (alive && !this.override && (p.action === Action.None || p.action === Action.Throw || p.action === Action.CatchStance || p.action === Action.Pass)) {
      const rightAxis = new THREE.Vector3(-c, 0, s);
      const sp = this.bone('spine'), ch = this.chestBone, nk = this.bone('neck');
      // pitch > 0 = yukarı bakış (sim kuralı: dirFromYawPitch)
      if (sp) applyWorldDelta(sp, q.setFromAxisAngle(rightAxis, this.aimPitch * 0.18));
      if (ch) applyWorldDelta(ch, q.setFromAxisAngle(rightAxis, this.aimPitch * 0.22));
      if (nk) applyWorldDelta(nk, q.setFromAxisAngle(rightAxis, this.aimPitch * 0.25));
    }
    // saç / pelerin yayları
    const drive = new THREE.Vector2(-aFwd * 0.004 - vFwd * 0.02 + vel.y * 0.01, aSide * 0.004);
    for (const sp of this.springs) {
      const tx = drive.x * sp.gain * 10, ty = drive.y * sp.gain * 10;
      const fx = (tx - sp.ang.x) * sp.stiff - sp.vel.x * sp.damp;
      const fy = (ty - sp.ang.y) * sp.stiff - sp.vel.y * sp.damp;
      sp.vel.x += fx * dt; sp.vel.y += fy * dt;
      sp.ang.x = THREE.MathUtils.clamp(sp.ang.x + sp.vel.x * dt, -0.6, 0.9);
      sp.ang.y = THREE.MathUtils.clamp(sp.ang.y + sp.vel.y * dt, -0.5, 0.5);
      const rightAxis = new THREE.Vector3(-c, 0, s), fwdAxis = new THREE.Vector3(s, 0, c);
      q.setFromAxisAngle(rightAxis, sp.ang.x).multiply(new THREE.Quaternion().setFromAxisAngle(fwdAxis, sp.ang.y));
      applyWorldDelta(sp.bone, q);
    }
  }

  private updateBlink(dt: number): void {
    this.blinkT -= dt;
    const b = this.act('blink');
    if (!b) return;
    if (this.blinkT <= 0) {
      b.reset(); b.setEffectiveWeight(1); b.play();
      this.blinkT = 1.8 + Math.random() * 3.2;
      if (Math.random() < 0.15) this.blinkT = 0.25; // çift kırpma
    }
  }

  private statusAcc = 0;
  /** Kamera karaktere çok yaklaştığında (siper arkası) görüşü kapatmasın diye 0..1 saydamlık çarpanı */
  cameraFade = 1;
  private updateStatusLook(p: SnapPlayer, dt: number): void {
    this.statusAcc += dt;
    const u = this.u;
    u.uFlash.value = Math.max(0, u.uFlash.value - dt * 7);
    let rim = 0; const rimC = u.uRimBoostColor.value;
    let tintAmt = 0; const tint = u.uTint.value;
    let fade = 1;
    const has = (t: StatusType) => p.statuses.some((s) => s.type === t);
    if (p.flags & PFlag.IFrames) { rim = 0.6 + 0.4 * Math.sin(this.statusAcc * 40); rimC.setRGB(1, 1, 1); }
    if (has(StatusType.Rampage)) { rim = 1.2; rimC.setRGB(1, 0.1, 0.15); }
    else if (has(StatusType.Focus)) { rim = 0.9; rimC.setRGB(1, 0.85, 0.3); }
    else if (has(StatusType.Armor)) { rim = 0.8; rimC.setRGB(0.8, 0.85, 1); }
    else if (has(StatusType.Exposed)) { rim = 0.7 + 0.5 * Math.sin(this.statusAcc * 10); rimC.setRGB(1, 0.2, 0.3); }
    else if (has(StatusType.Marked)) { rim = 0.55; rimC.setRGB(1, 0.25, 0.2); }
    else if (p.flags & PFlag.CounterReady) { rim = 0.9 + 0.3 * Math.sin(this.statusAcc * 18); rimC.setRGB(1, 0.9, 0.4); }
    if (has(StatusType.Root)) { tintAmt = 0.55; tint.setRGB(0.6, 0.85, 1.4); }
    else if (has(StatusType.Slow) || has(StatusType.Wet)) { tintAmt = 0.25; tint.setRGB(0.75, 0.85, 1.25); }
    else if (has(StatusType.Burn)) { tintAmt = 0.3; tint.setRGB(1.3, 0.8, 0.6); }
    if (p.flags & PFlag.Stealth) fade = 0.4;
    fade = Math.min(fade, this.cameraFade);
    u.uRimBoost.value += (rim - u.uRimBoost.value) * Math.min(1, dt * 12);
    u.uTintAmt.value += (tintAmt - u.uTintAmt.value) * Math.min(1, dt * 10);
    u.uFade.value += (fade - u.uFade.value) * Math.min(1, dt * 8);
  }

  /** Elde tutulan topun dünya konumu (el kemiği + küçük ofset). */
  handWorld(out: THREE.Vector3): THREE.Vector3 {
    if (!this.handBone) return out.copy(this.root.position).add(new THREE.Vector3(0, 1.2, 0));
    this.handBone.getWorldPosition(out);
    return out;
  }

  headWorld(out: THREE.Vector3): THREE.Vector3 {
    if (!this.headBone) return out.copy(this.root.position).add(new THREE.Vector3(0, 1.6, 0));
    return this.headBone.getWorldPosition(out);
  }

  setOutlineWidth(px: number): void { if (this.outlineMat) (this.outlineMat.userData.outline as { uOutlinePx: { value: number } }).uOutlinePx.value = px; }
  setShadows(on: boolean): void { for (const m of this.bodyMeshes) m.castShadow = on && !FACE_MATS.has(String(m.material && (m.material as THREE.Material).name).split('_').slice(1).join('_')); }
  setOutlineVisible(v: boolean): void { for (const o of this.outlines) o.visible = v; }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
    const mats = new Set<THREE.Material>();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { const mm = m.material; (Array.isArray(mm) ? mm : [mm]).forEach((x) => mats.add(x)); }
    });
    mats.forEach((m) => m.dispose());
    this.ring?.geometry.dispose();
  }
}

function clampRate(r: number, lo = 0.6, hi = 2.6): number { return Math.min(hi, Math.max(lo, Number.isFinite(r) ? r : 1)); }

const _pq = new THREE.Quaternion();
const _pqi = new THREE.Quaternion();
/** Kemiğe dünya uzayında bir dönüş uygular: L' = P⁻¹·D·P·L */
function applyWorldDelta(bone: THREE.Object3D, d: THREE.Quaternion): void {
  const parent = bone.parent;
  if (!parent) { bone.quaternion.premultiply(d); return; }
  parent.updateWorldMatrix(true, false);
  parent.getWorldQuaternion(_pq);
  _pqi.copy(_pq).invert();
  bone.quaternion.premultiply(_pq).premultiply(d).premultiply(_pqi);
  bone.updateMatrixWorld(true);
}
