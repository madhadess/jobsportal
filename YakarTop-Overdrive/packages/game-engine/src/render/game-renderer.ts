import * as THREE from 'three';
import {
  ARENA_MAP, Action, BallState, ELEMENT_COLORS, Element, PFlag, Phase, StatusType, ThrowKind, buildArenaLayout, getCharacter,
  type ArenaId, type ArenaLayout, type MatchKind, type MatchRules, type PlayerInfo, type SimEvent, type SnapBall, type SnapPlayer, type Snapshot, type TeamSize,
} from '@yt/shared';
import { PostPipeline, outlineGlobals, toonGlobals } from '@yt/shaders';
import { CharacterLibrary } from './assets';
import { CharacterView } from './character';
import { ArenaView } from './arena';
import { BallRenderer, FFA_COLORS, TEAM_COLORS } from './balls';
import { VFX, Shape } from './vfx';
import { AbilityFx } from './ability-fx';
import { GameCamera, type CameraSettings } from './camera';
import { QUALITY_PRESETS, type QualityLevel, type QualityPreset } from './quality';

export interface FrameInput {
  tick: number;
  players: SnapPlayer[];
  balls: SnapBall[];
  base: Snapshot;
  latest: Snapshot;
  you: number;
  local: SnapPlayer | null;
  serverTick: number;
}

export interface MatchSetup {
  arenaId: ArenaId;
  teamSize: TeamSize;
  kind: MatchKind;
  rules: MatchRules;
  players: PlayerInfo[];
  you: number;
  spectator?: boolean;
}

/** HUD'a giden, ekran konumlu olaylar (hasar sayısı, "MÜKEMMEL!" yazısı vb.) */
export interface HudFx { kind: 'damage' | 'perfect' | 'catch' | 'elim' | 'parry' | 'dodge' | 'counter' | 'blocked'; x: number; y: number; value?: number; mine: boolean; team: number; heavy?: boolean }

export interface RendererStats { fps: number; frameMs: number; drawCalls: number; triangles: number; particles: number; programs: number; textures: number; geometries: number }

export interface RendererOptions { quality: QualityLevel; assetBase?: string; camera?: Partial<CameraSettings>; cinematic?: number; overlay?: HTMLCanvasElement | null; preserveDrawingBuffer?: boolean }

/**
 * Maç görselleştiricisi: sahne, arena, karakterler, toplar, efektler, kamera ve son işlem.
 * Ağ katmanından gelen enterpole/tahmin edilmiş görünümü (FrameInput) ve simülasyon olaylarını alır.
 */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam: GameCamera;
  readonly post: PostPipeline;
  readonly lib: CharacterLibrary;
  readonly vfx: VFX;
  readonly balls: BallRenderer;
  readonly abilities: AbilityFx;
  arena: ArenaView | null = null;
  layout: ArenaLayout | null = null;
  setupInfo: MatchSetup | null = null;
  quality: QualityPreset;
  private chars = new Map<number, CharacterView>();
  private teamOf = new Map<number, number>();
  private lastFrame: FrameInput | null = null;
  private hitStop = 0;
  private time = 0;
  private frameTimes: number[] = [];
  private lastPhase = -1;
  private spectate = 0;
  /** İnceleme kamerası hedefi (null → yerel/izlenen oyuncu) */
  inspectIdx: number | null = null;
  private overlayCtx: CanvasRenderingContext2D | null = null;
  private steamAcc = 0;
  onHud: ((h: HudFx) => void) | null = null;
  /** Yerel oyuncunun nişanı (kamera); null ise sunucu yaw/pitch'i */
  aim: { yaw: number; pitch: number } | null = null;
  w = 1; h = 1;

  constructor(readonly canvas: HTMLCanvasElement, readonly opts: RendererOptions) {
    this.quality = QUALITY_PRESETS[opts.quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false, stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false; // son işlem geçişleri dahil karedeki tüm çizimler sayılsın
    this.cam = new GameCamera(1, opts.camera);
    this.post = new PostPipeline(this.renderer, { msaa: this.quality.msaa, renderScale: this.quality.renderScale, bloom: this.quality.bloom, bloomStrength: this.quality.bloomStrength, cinematic: opts.cinematic ?? 1 });
    this.lib = new CharacterLibrary(opts.assetBase ?? '/characters/');
    this.vfx = new VFX(this.scene, this.quality.maxParticles, this.quality.fxLights);
    this.vfx.density = this.quality.particles;
    this.vfx.camera = this.cam.camera;
    this.balls = new BallRenderer(this.scene);
    this.balls.handOf = (idx, out) => { const c = this.chars.get(idx); if (!c || !c.root.visible) return false; c.handWorld(out); return true; };
    this.balls.groundAt = (x, z, y) => this.arena?.groundAt(x, z, y) ?? 0;
    this.balls.teamColorOf = (t) => this.colorOfTeam(t);
    this.abilities = new AbilityFx({
      vfx: this.vfx, scene: this.scene,
      character: (i) => this.chars.get(i), player: (i) => this.lastFrame?.players.find((p) => p.idx === i),
      groundAt: (x, z, y) => this.arena?.groundAt(x, z, y) ?? 0,
      shake: (a, k) => { this.cam.shake(a); if (k) this.cam.fovPunch(k * 0.6); },
      isEnemy: (team) => this.isEnemyTeam(team),
      spawnCharacterCopy: (id) => CharacterView.create(this.lib, id, { outline: this.quality.outlines, shadows: this.quality.shadows, ring: false }),
    });
    if (opts.overlay) this.overlayCtx = opts.overlay.getContext('2d');
  }

  private get ffa(): boolean { return this.setupInfo?.kind === 'ffa'; }

  colorOfTeam(t: number): THREE.Color { return this.ffa ? FFA_COLORS[t % FFA_COLORS.length]! : TEAM_COLORS[t] ?? FFA_COLORS[t % FFA_COLORS.length]!; }

  private myTeam(): number {
    const s = this.setupInfo;
    if (!s || s.you < 0) return -1;
    return this.teamOf.get(s.you) ?? -1;
  }

  isEnemyTeam(team: number): boolean { const m = this.myTeam(); return m < 0 ? team === 1 : team !== m; }

  /** Maçı kurar: arena + karakterler yüklenir. */
  async setup(s: MatchSetup, onProgress?: (k: number, label: string) => void): Promise<void> {
    this.clearMatch();
    this.setupInfo = s;
    const parkour = s.kind === 'parkour';
    const arenaId: ArenaId = parkour ? 'parkour_lab' : s.arenaId;
    this.layout = buildArenaLayout(arenaId, s.teamSize, parkour ? 3 : s.rules.ballsPerTeamSize[s.teamSize]);
    const def = ARENA_MAP[arenaId]!;
    onProgress?.(0.05, 'Arena kuruluyor');
    this.arena = new ArenaView(this.layout, def, this.scene, {
      shadows: this.quality.shadows, shadowMapSize: this.quality.shadowMapSize, outlines: this.quality.outlines,
      decorDetail: this.quality.decorDetail, weather: this.quality.weather, barrier: s.rules.barrier, ffa: s.kind === 'ffa',
    });
    this.arena.onBreak = (pos, box) => {
      const col = box.tag === 'cover' || box.tag === 'cover_tall' ? (def.id === 'frozen_kingdom' ? '#dff4ff' : '#c8c0b0') : '#aaaaaa';
      this.vfx.burst(pos, { count: 50, color: col, color2: '#ffffff', speed: 6, size: 0.22, life: 0.9, gravity: 10, radius: Math.max(box.h.x, box.h.z) * 0.6, shape: def.id === 'frozen_kingdom' ? Shape.Snow : Shape.Pixel, smoke: true, alpha: 0.9 });
      this.cam.shake(0.25);
    };
    this.cam.raycast = (o, d, m) => this.arena?.raycast(o, d, m, 0.16) ?? m;
    const ids = [...new Set(s.players.map((p) => p.characterId))];
    let done = 0;
    await this.lib.loadManifest().catch(() => null);
    await Promise.all(ids.map(async (id) => { await this.lib.load(id); onProgress?.(0.1 + (0.85 * ++done) / ids.length, `${getCharacter(id).name} yüklendi`); }));
    for (const p of s.players) await this.addPlayer(p);
    this.resize(this.w, this.h, window.devicePixelRatio || 1);
    // shader'ları önceden derle (ilk karede takılma olmasın)
    this.renderer.compile(this.scene, this.cam.camera);
    onProgress?.(1, 'Hazır');
  }

  async addPlayer(p: PlayerInfo): Promise<void> {
    if (this.chars.has(p.idx)) return;
    this.teamOf.set(p.idx, p.team);
    const isLocal = p.idx === this.setupInfo?.you;
    const v = await CharacterView.create(this.lib, p.characterId, { outline: this.quality.outlines, shadows: this.quality.shadows, teamColor: this.colorOfTeam(p.team), isLocal });
    this.scene.add(v.root);
    this.chars.set(p.idx, v);
  }

  /** Kadro değişikliği (yeniden bağlanma / takım renkleri) */
  updateRoster(players: PlayerInfo[]): void {
    for (const p of players) {
      this.teamOf.set(p.idx, p.team);
      const c = this.chars.get(p.idx);
      if (c) c.setTeamColor(this.colorOfTeam(p.team), p.idx === this.setupInfo?.you);
      else void this.addPlayer(p);
    }
  }

  character(idx: number): CharacterView | undefined { return this.chars.get(idx); }

  setSpectateTarget(idx: number): void { this.spectate = idx; }
  cycleSpectate(dir: 1 | -1): number {
    const alive = (this.lastFrame?.players ?? []).filter((p) => p.flags & PFlag.Alive).map((p) => p.idx).sort((a, b) => a - b);
    if (!alive.length) return this.spectate;
    const i = alive.indexOf(this.spectate);
    this.spectate = alive[(i + dir + alive.length) % alive.length]!;
    return this.spectate;
  }

  // ───────────────────────── olaylar ─────────────────────────
  event(e: SimEvent): void {
    const fx = this.vfx;
    const you = this.setupInfo?.you ?? -1;
    switch (e.t) {
      case 'throw': {
        const c = this.chars.get(e.p);
        if (!c) break;
        const hand = c.handWorld(new THREE.Vector3());
        const [c1, c2] = ELEMENT_COLORS[e.el as Element] ?? ELEMENT_COLORS[Element.None];
        const fwd = new THREE.Vector3(Math.sin(c.yawSmoothed), 0.1, Math.cos(c.yawSmoothed));
        const charged = e.pw > 0.7 || e.k === ThrowKind.Counter;
        fx.burst(hand, { count: charged ? 30 : 12, color: c1, color2: c2, speed: charged ? 9 : 6, size: 0.1, life: 0.25, dir: fwd, cone: 0.4, shape: Shape.Spark, drag: 6 });
        if (charged) {
          fx.ring(hand.clone().addScaledVector(fwd, 0.6), c1, 1.1, 0.3, false, 0.1);
          fx.flashLight(hand, c1, 5, 0.18);
          if (e.p === you) { this.cam.shake(0.18); this.cam.fovPunch(4); this.post.dyn.speedLines = Math.max(this.post.dyn.speedLines, 0.6); this.post.dyn.speedColor.set(c1); }
        }
        break;
      }
      case 'hit': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        const [c1, c2] = ELEMENT_COLORS[e.el as Element] ?? ELEMENT_COLORS[Element.None];
        fx.burst(pos, { count: e.heavy ? 50 : 24, color: '#ffffff', color2: c1, speed: e.heavy ? 10 : 7, size: 0.12, life: 0.35, shape: Shape.Spark, drag: 6 });
        fx.burst(pos, { count: e.heavy ? 18 : 8, color: c1, color2: c2, speed: 3, size: 0.35, sizeEnd: 0.1, life: 0.3, shape: Shape.Star });
        fx.ring(pos, '#ffffff', e.heavy ? 1.8 : 1.1, 0.25, false, 0.14);
        fx.flashLight(pos, c1, e.heavy ? 8 : 4, 0.2);
        const v = this.chars.get(e.p);
        v?.flash('#ffffff', 1);
        const involved = e.p === you || e.by === you;
        this.hitStop = Math.max(this.hitStop, e.heavy ? 0.085 : involved ? 0.05 : 0.02);
        if (e.p === you) { this.cam.shake(e.heavy ? 0.55 : 0.32); this.post.dyn.aberration = Math.max(this.post.dyn.aberration, e.heavy ? 1 : 0.6); this.post.dyn.flash = Math.max(this.post.dyn.flash, 0.12); this.post.dyn.flashColor.set('#ff2040'); }
        else if (e.by === you) this.cam.shake(e.heavy ? 0.25 : 0.1);
        this.hud({ kind: 'damage', value: Math.round(e.dmg), mine: e.by === you, team: this.teamOf.get(e.p) ?? 0, heavy: e.heavy }, pos);
        break;
      }
      case 'catch': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        const c = this.chars.get(e.p);
        const col = c?.def.palette.emissive ?? '#ffffff';
        if (e.perfect) {
          fx.burst(pos, { count: 60, color: '#fff6c0', color2: col, speed: 8, size: 0.16, life: 0.6, shape: Shape.Star, drag: 3 });
          fx.ring(pos, '#ffe27a', 2.4, 0.4, false, 0.08);
          fx.ring(new THREE.Vector3(pos.x, (this.arena?.groundAt(pos.x, pos.z, pos.y) ?? 0) + 0.05, pos.z), col, 3, 0.5);
          fx.flashLight(pos, '#ffe27a', 9, 0.35);
          c?.flash('#fff2b0', 0.8);
          this.hitStop = Math.max(this.hitStop, 0.08);
          if (e.p === you) { this.post.dyn.speedLines = 1; this.post.dyn.speedColor.set('#ffe27a'); this.cam.fovPunch(6); this.cam.shake(0.2); }
          this.hud({ kind: 'perfect', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, pos);
        } else {
          fx.burst(pos, { count: 20, color: '#ffffff', color2: col, speed: 4, size: 0.1, life: 0.3, shape: Shape.Soft });
          fx.ring(pos, col, 1, 0.25, false, 0.12);
          this.hud({ kind: 'catch', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, pos);
        }
        break;
      }
      case 'parry': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        fx.burst(pos, { count: 40, color: '#ffffff', color2: '#7fd8ff', speed: 9, size: 0.1, life: 0.35, shape: Shape.Spark, drag: 5 });
        fx.ring(pos, '#bfefff', 1.6, 0.3, false, 0.1);
        this.hitStop = Math.max(this.hitStop, 0.06);
        this.hud({ kind: 'parry', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, pos);
        break;
      }
      case 'shield': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        fx.burst(pos, { count: 30, color: '#bfefff', color2: '#ffffff', speed: 5, size: 0.12, life: 0.35, shape: Shape.Star });
        this.hud({ kind: 'blocked', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, pos);
        break;
      }
      case 'bounce': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        if (e.spd > 4) fx.burst(pos, { count: Math.min(16, 4 + e.spd * 0.4), color: e.live ? '#ffe9a8' : '#aab0c0', speed: 1.5 + e.spd * 0.08, size: 0.12, life: 0.35, smoke: !e.live, alpha: 0.6, flat: !e.wall });
        if (e.live && e.wall) fx.ring(pos, '#ffe27a', 0.8, 0.25, false, 0.12);
        break;
      }
      case 'clash': {
        const pos = new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z);
        fx.burst(pos, { count: 50, color: '#ffffff', color2: '#ffd25a', speed: 10, size: 0.14, life: 0.45, shape: Shape.Spark });
        fx.ring(pos, '#ffffff', 2, 0.3, false);
        fx.flashLight(pos, '#ffffff', 8, 0.25);
        this.cam.shake(0.2);
        break;
      }
      case 'pickup': {
        const c = this.chars.get(e.p);
        if (c) fx.burst(c.handWorld(new THREE.Vector3()), { count: 10, color: '#ffe9a8', speed: 1.5, size: 0.08, life: 0.3, shape: Shape.Star });
        break;
      }
      case 'steal': {
        const c = this.chars.get(e.p);
        if (c) { fx.burst(c.handWorld(new THREE.Vector3()), { count: 24, color: c.def.palette.emissive, color2: '#ffffff', speed: 4, size: 0.1, life: 0.35, shape: Shape.Spark }); c.playOneShot('steal', true, 1.4); }
        break;
      }
      case 'dodge': {
        const c = this.chars.get(e.p);
        if (c) { fx.burst(c.root.position.clone().add(new THREE.Vector3(0, 1, 0)), { count: 16, color: '#ffffff', color2: c.def.palette.accent, speed: 2.5, size: 0.14, life: 0.35 }); this.hud({ kind: 'dodge', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, c.root.position.clone().add(new THREE.Vector3(0, 2, 0))); }
        break;
      }
      case 'move': {
        const c = this.chars.get(e.p);
        if (!c) break;
        const feet = c.root.position.clone();
        const dust = this.layout?.arenaId === 'frozen_kingdom' ? '#eef6ff' : this.layout?.arenaId === 'volcanic_core' ? '#5a4a40' : '#c8c4d0';
        if (e.m === 'land' || e.m === 'jump') fx.burst(feet.add(new THREE.Vector3(0, 0.1, 0)), { count: 8, color: dust, speed: 1.6, size: 0.25, sizeEnd: 0.5, life: 0.45, smoke: true, alpha: 0.45, flat: true });
        else if (e.m === 'doublejump') { fx.ring(feet.clone().add(new THREE.Vector3(0, 0.1, 0)), c.def.palette.emissive, 0.9, 0.3); fx.burst(feet, { count: 14, color: c.def.palette.emissive, speed: 2.5, size: 0.1, life: 0.35, flat: true }); c.playOneShot('double_jump', false, 1.2); }
        else if (e.m === 'dash' || e.m === 'airdash' || e.m === 'roll' || e.m === 'slide') {
          fx.burst(feet.add(new THREE.Vector3(0, 0.15, 0)), { count: 10, color: dust, speed: 2, size: 0.3, sizeEnd: 0.6, life: 0.5, smoke: true, alpha: 0.4, flat: true });
          if (e.p === you && e.m !== 'roll') { this.post.dyn.speedLines = Math.max(this.post.dyn.speedLines, 0.45); this.post.dyn.speedColor.set('#ffffff'); this.cam.fovPunch(3); }
        } else if (e.m === 'walljump') fx.burst(feet.add(new THREE.Vector3(0, 0.8, 0)), { count: 12, color: dust, speed: 2.5, size: 0.25, life: 0.4, smoke: true, alpha: 0.5 });
        break;
      }
      case 'elim': {
        const c = this.chars.get(e.p);
        if (!c) break;
        const p = c.root.position.clone().add(new THREE.Vector3(0, 1, 0));
        fx.burst(p, { count: 70, color: c.def.palette.emissive, color2: c.def.palette.accent, speed: 7, size: 0.18, life: 0.8, shape: Shape.Star });
        fx.ring(p, '#ffffff', 3, 0.5, false, 0.06);
        fx.flashLight(p, c.def.palette.emissive, 10, 0.5);
        c.u.uDissolveColor.value.set(c.def.palette.emissive);
        this.cam.shake(e.p === you ? 0.6 : 0.3);
        this.hitStop = Math.max(this.hitStop, 0.12);
        if (e.p === you) { this.post.dyn.desaturate = 0.7; }
        this.hud({ kind: 'elim', mine: e.by === you, team: this.teamOf.get(e.p) ?? 0 }, p);
        break;
      }
      case 'counter_ready': {
        const c = this.chars.get(e.p);
        if (c) { fx.ring(c.root.position.clone().add(new THREE.Vector3(0, 1, 0)), '#ffe27a', 1.4, 0.35, false, 0.1); this.hud({ kind: 'counter', mine: e.p === you, team: this.teamOf.get(e.p) ?? 0 }, c.root.position.clone().add(new THREE.Vector3(0, 2.2, 0))); }
        break;
      }
      case 'feint': {
        const c = this.chars.get(e.p);
        if (c) fx.burst(c.handWorld(new THREE.Vector3()), { count: 8, color: '#ffffff', speed: 2, size: 0.1, life: 0.25 });
        break;
      }
      case 'round_start': this.post.dyn.desaturate = 0; this.abilities.clear(); break;
      case 'round_end': this.post.dyn.desaturate = 0.35; this.arenaCrowd(1); break;
      case 'sudden_death': this.post.dyn.flash = 0.3; this.post.dyn.flashColor.set('#ff2040'); break;
      case 'match_end': this.arenaCrowd(1.4); break;
      default: break;
    }
    this.abilities.onEvent(e);
  }

  private arenaCrowd(x: number): void { (this.arena as unknown as { decor?: { setCrowdExcitement(x: number): void } } | null)?.decor?.setCrowdExcitement(x); }

  private hud(h: Omit<HudFx, 'x' | 'y'>, world: THREE.Vector3): void {
    if (!this.onHud) return;
    const s = this.project(world);
    if (!s.visible) return;
    this.onHud({ ...h, x: s.x, y: s.y });
  }

  /** Dünya konumunu ekran pikseline çevirir. */
  project(p: THREE.Vector3): { x: number; y: number; visible: boolean; depth: number } {
    const v = p.clone().project(this.cam.camera);
    const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, visible, depth: v.z };
  }

  // ───────────────────────── kare ─────────────────────────
  frame(f: FrameInput, rawDt: number): void {
    const t0 = performance.now();
    this.renderer.info.reset();
    const dt = Math.min(0.1, rawDt);
    this.time += dt;
    this.lastFrame = f;
    toonGlobals.uTime.value = this.time;
    // vuruş duraklaması: karakter animasyonları ve parçacıklar kısa süre yavaşlar
    let simDt = dt;
    if (this.hitStop > 0) { this.hitStop -= dt; simDt = dt * 0.08; }
    const timeSec = f.tick / 60;
    const phase = f.base.phase;
    // karakterler
    const you = this.setupInfo?.you ?? -1;
    for (const p of f.players) {
      const c = this.chars.get(p.idx);
      if (!c) continue;
      const gy = this.arena?.groundAt(p.pos.x, p.pos.z, p.pos.y + 0.2) ?? 0;
      c.update(p, p.idx === you ? dt : simDt, gy);
      this.statusParticles(p, c, dt);
    }
    // faz değişimi: giriş sinematiği, maç sonu pozları
    if (phase !== this.lastPhase) this.onPhase(phase, f);
    this.lastPhase = phase;
    // kamera hedefi
    let target: THREE.Vector3 | null = null;
    let yaw = 0, pitch = -0.15;
    const local = f.local;
    if (you >= 0 && local) {
      target = new THREE.Vector3(local.pos.x, local.pos.y, local.pos.z);
      yaw = this.aim?.yaw ?? local.yaw; pitch = this.aim?.pitch ?? local.pitch;
      // elendiyse takım arkadaşını izle
      if (!(local.flags & PFlag.Alive) && phase === Phase.Playing) {
        const mate = f.players.find((p) => p.idx !== you && (p.flags & PFlag.Alive) && this.teamOf.get(p.idx) === this.teamOf.get(you));
        if (mate) { target = new THREE.Vector3(mate.pos.x, mate.pos.y, mate.pos.z); yaw = mate.yaw; pitch = -0.2; }
      }
    } else {
      const sp = f.players.find((p) => p.idx === this.spectate) ?? f.players.find((p) => p.flags & PFlag.Alive);
      if (sp) { target = new THREE.Vector3(sp.pos.x, sp.pos.y, sp.pos.z); yaw = this.aim?.yaw ?? sp.yaw; pitch = this.aim?.pitch ?? -0.25; this.spectate = sp.idx; }
    }
    if (this.cam.mode === 'inspect' && this.inspectIdx !== null) {
      const ip = f.players.find((p) => p.idx === this.inspectIdx);
      if (ip) target = new THREE.Vector3(ip.pos.x, ip.pos.y, ip.pos.z);
    }
    if (this.cam.mode === 'cinematic' && this.cam.cine.t >= this.cam.cine.dur && phase >= Phase.Countdown && phase !== Phase.MatchEnd) this.cam.mode = you >= 0 ? 'player' : 'follow';
    // hareket hissi: koşarken FOV
    if (local) {
      const spd = Math.hypot(local.vel.x, local.vel.z);
      this.cam.setFovTarget(local.flags & PFlag.Sprinting ? Math.min(6, spd * 0.6) : 0);
      if (local.action === Action.Cast && local.castSlot === 3) { this.post.dyn.focus = Math.min(1, this.post.dyn.focus + dt * 4); this.post.dyn.focusColor.set(this.chars.get(you)?.def.palette.emissive ?? '#ffd23f'); }
    }
    this.cam.update(dt, target, yaw, pitch);
    // siper arkasında kamera yerel karaktere çok yaklaşınca karakter saydamlaşır (görüşü kapatmaz)
    const lv = you >= 0 ? this.chars.get(you) : undefined;
    if (lv) lv.cameraFade = this.cam.mode === 'player' ? Math.min(1, Math.max(0.3, (this.cam.followDistance - 0.9) / 1.2)) : 1;
    // toplar, arena, efektler
    this.balls.update(f.balls, simDt, this.cam.camera.position, this.time);
    this.arena?.update(dt, timeSec, f.base.broken ?? [], f.base.zone, this.cam.camera.position);
    this.hazardParticles(timeSec, dt);
    this.abilities.update(simDt, f.base.zones, f.base.walls, f.base.clones, f.players);
    this.vfx.update(simDt);
    if (this.arena) {
      const sc = f.latest.score;
      const sd = (this.arena as unknown as { decor: { setScore(s: number[], l: string): void } }).decor;
      if (this.lastScore !== sc.join(':')) { this.lastScore = sc.join(':'); sd.setScore(sc, f.latest.suddenDeath ? 'SD' : `T${f.latest.round}`); }
    }
    // dinamik son işlem değerlerinin sönmesi
    const d = this.post.dyn;
    d.speedLines = Math.max(0, d.speedLines - dt * 2.2);
    d.aberration = Math.max(0, d.aberration - dt * 3);
    d.flash = Math.max(0, d.flash - dt * 2.5);
    if (!(local?.action === Action.Cast && local.castSlot === 3)) d.focus = Math.max(0, d.focus - dt * 3);
    if (local && (local.flags & PFlag.Alive) && phase === Phase.Playing) d.desaturate = Math.max(0, d.desaturate - dt * 1.5);
    this.post.render(this.scene, this.cam.camera, dt);
    this.drawOverlay(f);
    const ms = performance.now() - t0;
    this.frameTimes.push(rawDt * 1000);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    this.lastCpuMs = ms;
  }

  private lastScore = '';
  private lastCpuMs = 0;

  private onPhase(phase: Phase, f: FrameInput): void {
    const L = this.layout;
    if (!L) return;
    if (phase === Phase.Intro || phase === Phase.Warmup) {
      // arena üzerinde süzülen giriş çekimi
      const R = Math.max(L.halfX, L.depth);
      this.cam.startCinematic(new THREE.Vector3(-R * 1.3, R * 0.9, -R * 1.1), new THREE.Vector3(R * 0.9, R * 0.5, R * 1.25), new THREE.Vector3(0, 1, 0), 3.2, 50);
      for (const c of this.chars.values()) c.playOverride('intro');
    } else if (phase === Phase.Countdown) {
      for (const c of this.chars.values()) c.playOverride(null);
      if (this.cam.mode === 'cinematic') this.cam.cine.dur = Math.min(this.cam.cine.dur, this.cam.cine.t + 0.01);
    } else if (phase === Phase.MatchEnd) {
      // kazanan takım zafer, kaybeden yenilgi pozu; kamera kazananlara döner
      const score = f.latest.score;
      const win = score.indexOf(Math.max(...score));
      const winners: THREE.Vector3[] = [];
      for (const [idx, c] of this.chars) {
        const won = this.teamOf.get(idx) === win;
        c.playOverride(won ? 'victory' : 'defeat', true);
        if (won) winners.push(c.root.position.clone());
      }
      if (winners.length) {
        const ctr = winners.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(winners.length);
        const c0 = this.chars.get([...this.chars.keys()].find((k) => this.teamOf.get(k) === win) ?? -1);
        const fwd = c0 ? new THREE.Vector3(Math.sin(c0.yawSmoothed), 0, Math.cos(c0.yawSmoothed)) : new THREE.Vector3(0, 0, 1);
        this.cam.startCinematic(ctr.clone().addScaledVector(fwd, 7).add(new THREE.Vector3(2, 2.6, 0)), ctr.clone().addScaledVector(fwd, 4.2).add(new THREE.Vector3(0.6, 1.5, 0)), ctr.clone().add(new THREE.Vector3(0, 1.1, 0)), 2.5, 42);
      }
    } else if (phase === Phase.Playing) {
      for (const c of this.chars.values()) if (c['override']?.name === 'intro') c.playOverride(null);
      if (this.cam.mode === 'cinematic') this.cam.mode = (this.setupInfo?.you ?? -1) >= 0 ? 'player' : 'follow';
    }
  }

  private statusAcc = 0;
  private statusParticles(p: SnapPlayer, c: CharacterView, dt: number): void {
    if (!c.root.visible || !p.statuses.length) return;
    this.statusAcc += dt * 18 * this.vfx.density;
    if (this.statusAcc < 1) return;
    this.statusAcc -= 1;
    const base = c.root.position;
    const rnd = () => new THREE.Vector3((Math.random() - 0.5) * 0.7, Math.random() * 1.7, (Math.random() - 0.5) * 0.7);
    for (const s of p.statuses) {
      switch (s.type) {
        case StatusType.Burn: this.vfx.emit(base.clone().add(rnd()), new THREE.Vector3(0, 1.8, 0), '#ffb040', '#ff3010', 0.14, 0.5, Shape.Soft, -1); break;
        case StatusType.Slow: this.vfx.emit(base.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.1, (Math.random() - 0.5) * 0.8)), new THREE.Vector3(0, 0.4, 0), '#9fe8ff', '#4fa8ff', 0.1, 0.6, Shape.Snow); break;
        case StatusType.Wet: this.vfx.emit(base.clone().add(rnd()), new THREE.Vector3(0, -1, 0), '#7fc8ff', '#2fa8ff', 0.08, 0.5, Shape.Soft, 6); break;
        case StatusType.Stun: { const a = this.time * 5; this.vfx.emit(base.clone().add(new THREE.Vector3(Math.cos(a) * 0.4, 1.95, Math.sin(a) * 0.4)), new THREE.Vector3(0, 0, 0), '#fff36b', '#ffd23f', 0.16, 0.3, Shape.Star); break; }
        case StatusType.Haste: this.vfx.emit(base.clone().add(rnd()), new THREE.Vector3(-p.vel.x * 0.2, 0, -p.vel.z * 0.2), '#8dffc8', '#ffffff', 0.08, 0.3, Shape.Spark); break;
        case StatusType.Float: this.vfx.emit(base.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.9, 0, (Math.random() - 0.5) * 0.9)), new THREE.Vector3(0, -1.2, 0), '#e8fff6', '#8dffc8', 0.1, 0.5, Shape.Spark); break;
        case StatusType.Marked: if (Math.random() < 0.3) this.vfx.emit(base.clone().add(new THREE.Vector3(0, 2.2, 0)), new THREE.Vector3(0, 0, 0), '#ff3030', '#ff8080', 0.25, 0.25, Shape.Ring); break;
        case StatusType.CooldownHaste: this.vfx.emit(base.clone().add(rnd()), new THREE.Vector3(0, 1, 0), '#7dff8a', '#ffffff', 0.08, 0.5, Shape.Star); break;
        case StatusType.Rampage: this.vfx.emit(base.clone().add(rnd()), new THREE.Vector3(0, 1.5, 0), '#ff2340', '#300008', 0.12, 0.4, Shape.Spark, -1); break;
        case StatusType.Silence: if (Math.random() < 0.3) this.vfx.emit(base.clone().add(new THREE.Vector3(0, 2.1, 0)), new THREE.Vector3(0, 0.2, 0), '#b06bff', '#6020a0', 0.18, 0.4, Shape.Ring); break;
        default: break;
      }
    }
  }

  private hazardParticles(timeSec: number, dt: number): void {
    const A = this.arena;
    if (!A) return;
    this.steamAcc += dt * 30 * this.vfx.density;
    if (this.steamAcc < 1) return;
    const n = Math.floor(this.steamAcc); this.steamAcc -= n;
    for (const hz of A.hazards) {
      for (let i = 0; i < n; i++) {
        const p = new THREE.Vector3(hz.c.x + (Math.random() - 0.5) * hz.h.x * 2, hz.c.y - hz.h.y + 0.1, hz.c.z + (Math.random() - 0.5) * hz.h.z * 2);
        if (hz.type === 'steam' && A.steamActive(hz, timeSec)) this.vfx.emit(p, new THREE.Vector3((Math.random() - 0.5), 6 + Math.random() * 3, (Math.random() - 0.5)), '#e8e0dc', '#80706a', 0.7, 1.1, Shape.Soft, -1, true, 0.5);
        else if (hz.type === 'lava' && Math.random() < 0.15) this.vfx.emit(new THREE.Vector3(p.x, hz.c.y + hz.h.y, p.z), new THREE.Vector3(0, 2 + Math.random() * 2, 0), '#ffd23f', '#ff3a10', 0.1, 0.8, Shape.Soft, 3);
        else if (hz.type === 'updraft' && Math.random() < 0.4) this.vfx.emit(p, new THREE.Vector3(0, hz.power * 0.6, 0), '#e8fff6', '#8dffc8', 0.08, 1, Shape.Spark);
        else if (hz.type === 'jumppad' && Math.random() < 0.2) this.vfx.emit(new THREE.Vector3(p.x, hz.c.y - hz.h.y + 0.2, p.z), new THREE.Vector3(0, 3, 0), '#2ff3ff', '#ffffff', 0.08, 0.6, Shape.Soft);
      }
    }
  }

  /** İsim plakaları, can çubukları ve ekran dışı tehdit göstergeleri (2D tuval üst katmanı). */
  private drawOverlay(f: FrameInput): void {
    const g = this.overlayCtx;
    if (!g) return;
    const W = g.canvas.width, H = g.canvas.height;
    g.clearRect(0, 0, W, H);
    const sx = W / this.w, sy = H / this.h;
    const you = this.setupInfo?.you ?? -1;
    const names = new Map(this.setupInfo?.players.map((p) => [p.idx, p.name]));
    for (const p of f.players) {
      if (p.idx === you || !(p.flags & PFlag.Alive) || (p.flags & PFlag.Hidden)) continue;
      const c = this.chars.get(p.idx);
      if (!c || !c.root.visible) continue;
      const head = c.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.55, 0));
      const s = this.project(head);
      if (!s.visible) continue;
      const dist = head.distanceTo(this.cam.camera.position);
      const k = Math.max(0.55, Math.min(1, 12 / dist));
      const x = s.x * sx, y = s.y * sy;
      const enemy = this.isEnemyTeam(this.teamOf.get(p.idx) ?? 0);
      const col = '#' + this.colorOfTeam(this.teamOf.get(p.idx) ?? 0).getHexString();
      const bw = 70 * k * sx, bh = 6 * k * sy;
      g.globalAlpha = (p.flags & PFlag.Stealth) ? 0.4 : 0.95;
      g.fillStyle = 'rgba(8,8,16,0.75)';
      g.fillRect(x - bw / 2 - 2, y - 2, bw + 4, bh + 4);
      g.fillStyle = enemy ? '#ff4d5e' : '#4dd2ff';
      g.fillRect(x - bw / 2, y, bw * Math.max(0, p.hp) / 100, bh);
      if (p.shield > 0) { g.fillStyle = '#e8f8ff'; g.fillRect(x - bw / 2, y - 3 * sy, bw * Math.min(1, p.shield / 2), 2 * sy); }
      g.font = `700 ${Math.round(13 * k * sy)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.fillStyle = col;
      g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 3;
      const name = names.get(p.idx) ?? '';
      g.strokeText(name, x, y - 6 * sy);
      g.fillText(name, x, y - 6 * sy);
      g.globalAlpha = 1;
    }
    // ekran dışından gelen canlı top uyarısı (yerel oyuncuya doğru)
    const local = f.local;
    if (local && (local.flags & PFlag.Alive)) {
      for (const b of f.balls) {
        if (b.state !== BallState.Live || !this.isEnemyTeam(b.team)) continue;
        const to = new THREE.Vector3(local.pos.x - b.pos.x, 0, local.pos.z - b.pos.z);
        const vel = new THREE.Vector3(b.vel.x, 0, b.vel.z);
        if (to.length() > 16 || vel.dot(to) <= 0) continue;
        const s = this.project(new THREE.Vector3(b.pos.x, b.pos.y, b.pos.z));
        if (s.visible && s.depth < 1) continue;
        // ekran kenarında ok
        const camDir = new THREE.Vector3(); this.cam.camera.getWorldDirection(camDir);
        const ang = Math.atan2(-to.x, -to.z) - Math.atan2(camDir.x, camDir.z);
        const cx = W / 2 + Math.sin(-ang) * W * 0.32, cy = H / 2 - Math.cos(-ang) * H * 0.32;
        g.save(); g.translate(cx, cy); g.rotate(-ang);
        g.fillStyle = '#ff3d5a'; g.beginPath(); g.moveTo(0, -18 * sy); g.lineTo(12 * sx, 8 * sy); g.lineTo(-12 * sx, 8 * sy); g.closePath(); g.fill();
        g.restore();
      }
    }
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = w; this.h = h;
    const pr = Math.min(dpr, this.quality.pixelRatioMax);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    const pw = Math.round(w * pr), ph = Math.round(h * pr);
    this.post.setSize(pw, ph);
    this.cam.setAspect(w / Math.max(1, h));
    outlineGlobals.uRes.value.set(pw * this.quality.renderScale, ph * this.quality.renderScale);
    this.vfx.setViewportHeight(ph * this.quality.renderScale);
    this.arena?.weather?.setViewportScale((ph * this.quality.renderScale) / (2 * Math.tan(THREE.MathUtils.degToRad(this.cam.camera.fov) / 2)));
    if (this.overlayCtx) { this.overlayCtx.canvas.width = pw; this.overlayCtx.canvas.height = ph; }
  }

  /** Kalite değişikliği: son işlem ve parçacıklar anında; gölge/anahat/dekor bir sonraki maçta tam uygulanır. */
  setQuality(level: QualityLevel): void {
    this.quality = QUALITY_PRESETS[level];
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.post.apply({ msaa: this.quality.msaa, renderScale: this.quality.renderScale, bloom: this.quality.bloom, bloomStrength: this.quality.bloomStrength }, Math.round(this.w * Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioMax)), Math.round(this.h * Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioMax)));
    this.vfx.density = this.quality.particles;
    for (const c of this.chars.values()) c.setShadows(this.quality.shadows);
    if (this.arena) this.arena.sun.castShadow = this.quality.shadows;
    this.resize(this.w, this.h, window.devicePixelRatio || 1);
  }

  setCinematic(x: number): void { this.post.settings.cinematic = x; }

  stats(): RendererStats {
    const ft = this.frameTimes;
    const avg = ft.length ? ft.reduce((a, b) => a + b, 0) / ft.length : 16.7;
    const info = this.renderer.info;
    return { fps: Math.round(1000 / avg), frameMs: +this.lastCpuMs.toFixed(2), drawCalls: info.render.calls, triangles: info.render.triangles, particles: this.vfx.particleCount, programs: info.programs?.length ?? 0, textures: info.memory.textures, geometries: info.memory.geometries };
  }

  clearMatch(): void {
    for (const c of this.chars.values()) c.dispose();
    this.chars.clear();
    this.teamOf.clear();
    this.abilities.clear();
    this.vfx.clear();
    this.arena?.dispose();
    this.arena = null;
    this.lastPhase = -1;
    this.lastScore = '';
  }

  dispose(): void {
    this.clearMatch();
    this.balls.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
