import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { moverPosition, type ArenaBox, type ArenaDef, type ArenaLayout, type ArenaId, type SurfaceTag, type Hazard } from '@yt/shared';
import { createToonMaterial, createOutlineMaterial, createSky, createLavaMaterial, createNeonMaterial, createFieldMaterial, toonGlobals, type SurfacePattern } from '@yt/shaders';
import { buildDecor, type DecorRuntime } from './arena-decor';
import { Weather } from './weather';
import { TEAM_COLORS } from './balls';

interface SurfaceStyle { color: string; pattern?: SurfacePattern; kind?: 'env' | 'metal'; emissive?: string; emissiveIntensity?: number; transparent?: number }

type StyleTable = Partial<Record<SurfaceTag, (b: ArenaBox) => SurfaceStyle>>;

const c = (s: string) => new THREE.Color(s);
const mixHex = (a: string, b: string, t: number) => '#' + c(a).lerp(c(b), t).getHexString();

/** Arena başına yüzey stilleri (temaya göre prosedürel desenler). */
function styleTable(id: ArenaId, def: ArenaDef): StyleTable {
  const T = def.theme;
  const teamTint = (base: string, b: ArenaBox, amt = 0.18) => (b.team === undefined ? base : mixHex(base, '#' + TEAM_COLORS[b.team]!.getHexString(), amt));
  switch (id) {
    case 'neon_tokyo': return {
      floor: () => ({ color: T.floor, pattern: { type: 1, color2: T.floor2, lineColor: T.accent2, scale: 0.5, lineGlow: 0.9 } }),
      wall: () => ({ color: T.wall, pattern: { type: 6, color2: '#0f0f1c', lineColor: T.accent, scale: 0.5, lineGlow: 2.2 } }),
      platform: (b) => ({ color: teamTint('#2e3048', b), pattern: { type: 3, color2: '#3b3e5c', lineColor: '#14141f', scale: 0.8 }, kind: 'metal' }),
      cover: (b) => ({ color: teamTint('#34365a', b, 0.3), pattern: { type: 6, color2: '#22243a', lineColor: T.accent2, scale: 0.9, lineGlow: 1.6 } }),
      cover_tall: (b) => ({ color: teamTint('#2b2d48', b, 0.3), pattern: { type: 6, color2: '#1c1d30', lineColor: T.accent, scale: 0.6, lineGlow: 1.8 } }),
      ramp: () => ({ color: '#3a3d5a', pattern: { type: 3, color2: '#2a2c42', lineColor: '#ffd23f', scale: 1.2 }, kind: 'metal' }),
      roof: () => ({ color: '#24263a', pattern: { type: 1, color2: '#2c2e46', lineColor: T.accent2, scale: 0.4, lineGlow: 0.6 } }),
      glass: () => ({ color: '#3a6cff', pattern: { type: 7, color2: '#203060', lineColor: T.accent2, scale: 1, lineGlow: 1.2 }, transparent: 0.55 }),
      neon: () => ({ color: '#16162a', pattern: { type: 6, color2: '#0b0b16', lineColor: T.accent, scale: 1.6, lineGlow: 2.6 } }),
    };
    case 'sky_temple': return {
      floor: () => ({ color: T.floor, pattern: { type: 2, color2: T.floor2, lineColor: '#8a7e68', scale: 0.7 } }),
      stone: () => ({ color: T.floor, pattern: { type: 2, color2: T.floor2, lineColor: '#857860', scale: 0.7 } }),
      wall: () => ({ color: T.wall, pattern: { type: 2, color2: '#bdb29c', lineColor: '#9a8e76', scale: 0.55 } }),
      platform: (b) => ({ color: teamTint('#d6ccb6', b, 0.12), pattern: { type: 2, color2: '#c2b69c', lineColor: '#d9a441', scale: 0.8, lineGlow: 0.2 } }),
      cover: (b) => ({ color: teamTint('#cbbfa5', b, 0.25), pattern: { type: 2, color2: '#b8ab8e', lineColor: '#8f826a', scale: 1.1 } }),
      cover_tall: (b) => ({ color: teamTint('#c4b89c', b, 0.25), pattern: { type: 2, color2: '#ad9f82', lineColor: '#8f826a', scale: 0.9 } }),
      bridge: () => ({ color: '#9b6b3e', pattern: { type: 5, color2: '#7d5330', lineColor: '#4e331d', scale: 1.4 } }),
      ramp: () => ({ color: '#c9bea6', pattern: { type: 2, color2: '#b2a68b', lineColor: '#8f826a', scale: 1 } }),
      roof: () => ({ color: '#b8483a', pattern: { type: 5, color2: '#953a2f', lineColor: '#5e241d', scale: 1 } }),
      gate: () => ({ color: '#c8402f', pattern: { type: 0, color2: '#000', lineColor: '#000', scale: 1 } }),
    };
    case 'volcanic_core': return {
      floor: () => ({ color: T.floor, pattern: { type: 3, color2: T.floor2, lineColor: '#120d0a', scale: 0.55 }, kind: 'metal' }),
      wall: () => ({ color: T.wall, pattern: { type: 8, color2: '#1f1814', lineColor: T.accent, scale: 0.35, lineGlow: 2.5 } }),
      metal: () => ({ color: '#4a4440', pattern: { type: 3, color2: '#3a3430', lineColor: '#ffb020', scale: 0.9 }, kind: 'metal' }),
      platform: (b) => ({ color: teamTint('#4b423b', b, 0.2), pattern: { type: 3, color2: '#3c342e', lineColor: '#1a1410', scale: 0.8 }, kind: 'metal' }),
      cover: (b) => ({ color: teamTint('#3d332c', b, 0.28), pattern: { type: 8, color2: '#2a221d', lineColor: T.accent, scale: 0.7, lineGlow: 1.6 } }),
      cover_tall: (b) => ({ color: teamTint('#3a302a', b, 0.28), pattern: { type: 8, color2: '#28201b', lineColor: T.accent, scale: 0.6, lineGlow: 1.6 } }),
      gate: () => ({ color: '#5a524a', pattern: { type: 3, color2: '#ffb020', lineColor: '#141010', scale: 0.7 }, kind: 'metal' }),
      ramp: () => ({ color: '#4a423b', pattern: { type: 3, color2: '#3a332d', lineColor: '#ffb020', scale: 1.2 }, kind: 'metal' }),
      stone: () => ({ color: '#3a302a', pattern: { type: 8, color2: '#2a221d', lineColor: T.accent, scale: 0.5, lineGlow: 1.2 } }),
    };
    case 'frozen_kingdom': return {
      floor: () => ({ color: T.floor, pattern: { type: 4, color2: T.floor2, lineColor: '#ffffff', scale: 0.35, lineGlow: 0.25 } }),
      ice: () => ({ color: T.floor, pattern: { type: 4, color2: T.floor2, lineColor: '#ffffff', scale: 0.35, lineGlow: 0.25 } }),
      wall: () => ({ color: T.wall, pattern: { type: 4, color2: '#9fbfe0', lineColor: '#eef6ff', scale: 0.3, lineGlow: 0.3 } }),
      platform: (b) => ({ color: teamTint('#cfe2f6', b, 0.15), pattern: { type: 4, color2: '#a8c8ea', lineColor: '#ffffff', scale: 0.6, lineGlow: 0.2 } }),
      cover: (b) => ({ color: teamTint('#a9d4ff', b, 0.22), pattern: { type: 4, color2: '#7fb6f0', lineColor: '#ffffff', scale: 0.9, lineGlow: 0.6 }, transparent: 0.85 }),
      cover_tall: (b) => ({ color: teamTint('#9fcaf6', b, 0.22), pattern: { type: 4, color2: '#76addf', lineColor: '#ffffff', scale: 0.8, lineGlow: 0.6 }, transparent: 0.85 }),
      ramp: () => ({ color: '#c6dcf2', pattern: { type: 4, color2: '#a3c2e2', lineColor: '#ffffff', scale: 0.7 } }),
      stone: () => ({ color: '#8fa6c2', pattern: { type: 2, color2: '#7890ad', lineColor: '#5f7590', scale: 0.7 } }),
    };
    case 'overdrive_stadium': return {
      floor: () => ({ color: T.floor, pattern: { type: 1, color2: T.floor2, lineColor: '#5a6a9a', scale: 0.33, lineGlow: 0.3 } }),
      wall: (b) => ({ color: T.wall, pattern: { type: 6, color2: '#131829', lineColor: b.team === 1 ? '#ff3d6e' : b.team === 0 ? '#38b6ff' : T.accent, scale: 0.5, lineGlow: 2 } }),
      platform: (b) => ({ color: teamTint('#2b3352', b, 0.25), pattern: { type: 3, color2: '#232a45', lineColor: T.accent, scale: 0.8 }, kind: 'metal' }),
      cover: (b) => ({ color: teamTint('#2f3a62', b, 0.35), pattern: { type: 6, color2: '#222b4a', lineColor: '#ffffff', scale: 0.9, lineGlow: 1.2 } }),
      cover_tall: (b) => ({ color: teamTint('#2b355a', b, 0.35), pattern: { type: 6, color2: '#1f2744', lineColor: T.accent, scale: 0.7, lineGlow: 1.4 } }),
      ramp: () => ({ color: '#323b5e', pattern: { type: 3, color2: '#262e4c', lineColor: T.accent, scale: 1.1 }, kind: 'metal' }),
      metal: () => ({ color: '#3a4366', pattern: { type: 3, color2: '#2b3352', lineColor: '#141a2c', scale: 0.8 }, kind: 'metal' }),
      gate: () => ({ color: '#39426a', pattern: { type: 6, color2: '#252c4a', lineColor: T.accent2, scale: 0.6, lineGlow: 2 } }),
      glass: () => ({ color: '#5a8cff', pattern: { type: 7, color2: '#203060', lineColor: '#ffffff', scale: 1, lineGlow: 1 }, transparent: 0.5 }),
    };
    default: return {
      floor: () => ({ color: T.floor, pattern: { type: 1, color2: T.floor2, lineColor: T.accent, scale: 0.5, lineGlow: 0.8 } }),
      wall: () => ({ color: T.wall, pattern: { type: 6, color2: '#121626', lineColor: T.accent, scale: 0.5, lineGlow: 1.6 } }),
      platform: () => ({ color: '#2f3858', pattern: { type: 3, color2: '#252c48', lineColor: T.accent2, scale: 0.8 }, kind: 'metal' }),
      target: () => ({ color: '#ff3355', emissive: '#ff3355', emissiveIntensity: 1.5 }),
    };
  }
}

function defaultStyle(def: ArenaDef, tag: SurfaceTag): SurfaceStyle {
  const T = def.theme;
  switch (tag) {
    case 'neon': return { color: '#16162a', pattern: { type: 6, color2: '#0b0b16', lineColor: T.accent, scale: 1.6, lineGlow: 2.6 } };
    case 'glass': return { color: '#6aa0ff', pattern: { type: 7, color2: '#203060', lineColor: '#ffffff', scale: 1, lineGlow: 1 }, transparent: 0.5 };
    case 'target': return { color: '#ff3355', emissive: '#ff3355', emissiveIntensity: 1.5 };
    case 'metal': case 'ramp': case 'gate': return { color: '#4a5068', pattern: { type: 3, color2: '#3a4058', lineColor: '#181c28', scale: 0.8 }, kind: 'metal' };
    case 'wall': return { color: T.wall, pattern: { type: 1, color2: T.floor2, lineColor: T.accent, scale: 0.5, lineGlow: 0.6 } };
    default: return { color: T.floor2, pattern: { type: 1, color2: T.floor, lineColor: '#20242f', scale: 0.6 } };
  }
}

let _outlineBox: THREE.BufferGeometry | null = null;
/** Köşe normalleri ortalanmış kutu: ters kabuk anahatta köşelerde boşluk bırakmaz. */
function outlineBoxGeometry(): THREE.BufferGeometry {
  if (_outlineBox) return _outlineBox;
  const g = new THREE.BoxGeometry(2, 2, 2);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  _outlineBox = mergeVertices(g);
  _outlineBox.computeVertexNormals();
  return _outlineBox;
}

export interface ArenaViewOptions { shadows: boolean; shadowMapSize: number; outlines: boolean; decorDetail: number; weather: boolean; barrier: boolean; ffa?: boolean }

/** Arena görseli: yerleşimden üretilen toon geometri, gökyüzü, ışıklar, tehlikeler, dekor, hava durumu. */
export class ArenaView {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly ambient: THREE.AmbientLight;
  readonly sky: THREE.Mesh;
  readonly fog: THREE.FogExp2;
  private boxMeshes = new Map<number, THREE.Object3D[]>();
  private movers: { mesh: THREE.Object3D[]; m: ArenaLayout['movers'][number] }[] = [];
  private hazardFx: { hz: Hazard; obj: THREE.Object3D; update: (t: number, dt: number) => void }[] = [];
  readonly decor: DecorRuntime;
  readonly weather: Weather | null;
  private zoneWalls: THREE.Mesh[] = [];
  private barrier: THREE.Mesh | null = null;
  private lavaMats: THREE.ShaderMaterial[] = [];
  private brokenSet = new Set<number>();
  private solid: { box: ArenaBox; inv: THREE.Matrix4; m: THREE.Matrix4; mover?: boolean }[] = [];
  onBreak: ((pos: THREE.Vector3, box: ArenaBox) => void) | null = null;

  constructor(readonly layout: ArenaLayout, readonly def: ArenaDef, private scene: THREE.Scene, private opts: ArenaViewOptions) {
    const T = def.theme;
    this.group.name = 'arena';
    scene.add(this.group);
    // gökyüzü
    const night = ['neon_tokyo', 'overdrive_stadium', 'parkour_lab', 'volcanic_core'].includes(def.id);
    this.sky = createSky({
      top: T.skyTop, horizon: T.skyHorizon, bottom: T.skyBottom,
      sunDir: new THREE.Vector3(T.sunDir.x, T.sunDir.y, T.sunDir.z), sunColor: T.sun,
      stars: def.id === 'neon_tokyo' ? 0.4 : def.id === 'overdrive_stadium' || def.id === 'parkour_lab' ? 0.8 : def.id === 'frozen_kingdom' ? 0.5 : 0,
      clouds: def.id === 'sky_temple' ? 0.75 : def.id === 'frozen_kingdom' ? 0.35 : def.id === 'neon_tokyo' ? 0.3 : 0,
      cloudColor: def.id === 'neon_tokyo' ? '#3c1d66' : '#ffffff', cloudShade: def.id === 'neon_tokyo' ? '#1d0d38' : def.id === 'sky_temple' ? '#e8b9c8' : '#a9bde0',
      glow: def.id === 'neon_tokyo' ? '#ff2fb4' : def.id === 'volcanic_core' ? '#ff4a10' : def.id === 'overdrive_stadium' ? '#3050ff' : '#000000',
      glowAmt: night ? 0.6 : 0, sunSize: night ? 2.5 : 1, aurora: def.id === 'frozen_kingdom' ? 0.8 : 0,
    });
    this.group.add(this.sky);
    // sis
    this.fog = new THREE.FogExp2(T.fog, T.fogDensity);
    scene.fog = this.fog;
    scene.background = new THREE.Color(T.skyHorizon);
    // ışıklar (toon modeli π bölmesi yapmadığı için yoğunluklar ölçeklenir)
    // Toplam aydınlık taraf ≈ 1.0 (gece ≈ 0.92) olacak şekilde normalize edilir: anahtar ışık baskın (cel kontrastı),
    // ortam + yarımküre dolgusu ~%30. Böylece parlak arenalar (buz, mabet) patlamaz, gece arenaları da okunur kalır.
    const ambI = Math.min(0.2, T.ambientIntensity * 0.2), hemiI = 0.14;
    const litTarget = night ? 0.92 : 1.0;
    this.ambient = new THREE.AmbientLight(T.ambient, ambI);
    this.hemi = new THREE.HemisphereLight(T.skyTop === '#05030f' ? T.ambient : T.skyHorizon, T.floor, hemiI);
    this.sun = new THREE.DirectionalLight(T.sun, Math.max(0.45, litTarget - ambI - hemiI) * Math.min(1.1, Math.max(0.9, T.sunIntensity / 1.4)));
    const sd = new THREE.Vector3(T.sunDir.x, T.sunDir.y, T.sunDir.z).normalize();
    const R = Math.max(layout.halfX, layout.depth) + 6;
    this.sun.position.copy(sd.clone().multiplyScalar(R * 2.2));
    this.sun.target.position.set(0, 0, 0);
    this.sun.castShadow = opts.shadows;
    if (opts.shadows) {
      const s = this.sun.shadow;
      s.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
      const cam = s.camera as THREE.OrthographicCamera;
      cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R; cam.near = 1; cam.far = R * 5;
      s.bias = -0.0006; s.normalBias = 0.03; s.radius = 1.5;
    }
    this.group.add(this.ambient, this.hemi, this.sun, this.sun.target);
    toonGlobals.uRimLightColor.value.set(T.sun).lerp(new THREE.Color(T.accent), 0.3);

    // kutular
    const table = styleTable(def.id, def);
    const matCache = new Map<string, THREE.Material>();
    const outlineMat = opts.outlines ? createOutlineMaterial({ color: night ? '#06060c' : '#2a2430', width: 1.6, refDistance: 14 }) : null;
    const unitBox = new THREE.BoxGeometry(2, 2, 2);
    const matFor = (b: ArenaBox): THREE.Material => {
      const st = (table[b.tag] ?? (() => defaultStyle(def, b.tag)))(b);
      const key = JSON.stringify(st);
      const cached = matCache.get(key);
      if (cached) return cached;
      {
        const m = createToonMaterial({
          color: st.color, kind: st.kind ?? 'env', surface: st.pattern,
          emissive: st.emissive ?? 0x000000, emissiveIntensity: st.emissiveIntensity ?? 1,
          transparent: st.transparent !== undefined, opacity: st.transparent ?? 1,
        });
        matCache.set(key, m);
        return m;
      }
    };
    const addBox = (b: ArenaBox, mover = false): THREE.Object3D[] => {
      const mesh = new THREE.Mesh(unitBox, matFor(b));
      mesh.position.set(b.c.x, b.c.y, b.c.z);
      mesh.rotation.set(b.rotX ?? 0, b.rotY ?? 0, b.rotZ ?? 0);
      mesh.scale.set(b.h.x, b.h.y, b.h.z);
      mesh.castShadow = opts.shadows && b.tag !== 'floor' && b.tag !== 'ice';
      mesh.receiveShadow = true;
      const objs: THREE.Object3D[] = [mesh];
      this.group.add(mesh);
      // dış duvarlar ve zemin anahat almaz (çok büyük); engeller ve platformlar alır
      if (outlineMat && b.tag !== 'floor' && b.tag !== 'ice' && b.tag !== 'wall' && b.tag !== 'glass') {
        const o = new THREE.Mesh(outlineBoxGeometry(), outlineMat);
        o.position.copy(mesh.position); o.rotation.copy(mesh.rotation); o.scale.copy(mesh.scale);
        this.group.add(o);
        objs.push(o);
      }
      mesh.updateMatrixWorld(true);
      this.solid.push({ box: b, m: mesh.matrixWorld.clone(), inv: mesh.matrixWorld.clone().invert(), mover });
      return objs;
    };
    for (const b of layout.boxes) this.boxMeshes.set(b.id, addBox(b));
    for (const m of layout.movers) this.movers.push({ mesh: addBox(m.box, true), m });

    this.buildCourtMarkings();
    this.buildHazards();
    this.decor = buildDecor(this.group, layout, def, { detail: opts.decorDetail, outlines: opts.outlines });
    this.weather = opts.weather && T.weather !== 'none' ? new Weather(this.group, T.weather, def) : null;
    // daralan alan duvarları
    for (let i = 0; i < 4; i++) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), createFieldMaterial('#ff3d6e', 1, 1, 1.2));
      (w.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = 0.8;
      w.visible = false;
      this.group.add(w);
      this.zoneWalls.push(w);
    }
    if (opts.barrier && !opts.ffa) {
      const bw = new THREE.Mesh(new THREE.PlaneGeometry(layout.halfX * 2, layout.wallHeight), createFieldMaterial('#ffffff', 1, 1, 0.9));
      (bw.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = 0.18;
      bw.position.set(0, layout.wallHeight / 2, 0);
      this.barrier = bw;
      this.group.add(bw);
    }
  }

  private buildCourtMarkings(): void {
    const L = this.layout, T = this.def.theme;
    if (this.def.id === 'parkour_lab') return;
    const lineMat = createNeonMaterial(this.def.id === 'sky_temple' ? '#ffd77a' : this.def.id === 'frozen_kingdom' ? '#7fd8ff' : '#ffffff', this.def.id === 'sky_temple' ? 1.4 : 2.2);
    const y = 0.012;
    const mk = (w: number, d: number, x: number, z: number, mat: THREE.Material) => {
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.renderOrder = 1;
      (m.material as THREE.Material).polygonOffset = true; (m.material as THREE.Material).polygonOffsetFactor = -1;
      this.group.add(m);
      return m;
    };
    if (!this.opts.ffa) {
      mk(L.halfX * 2, 0.14, 0, 0, lineMat);
      // takım yarıları: hafif renkli örtü
      for (let t = 0; t < 2; t++) {
        const col = TEAM_COLORS[t]!.clone();
        const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.07, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
        mk(L.halfX * 2 - 0.4, L.depth - 0.4, 0, (t === 0 ? -1 : 1) * (L.depth / 2), mat);
        // köşe hatları
        mk(L.halfX * 2, 0.08, 0, (t === 0 ? -1 : 1) * (L.depth - 0.15), lineMat);
      }
    }
    // merkez daire
    const ring = new THREE.RingGeometry(2.3, 2.42, 64); ring.rotateX(-Math.PI / 2);
    const rm = new THREE.Mesh(ring, lineMat); rm.position.y = y; this.group.add(rm);
    const ring2 = new THREE.RingGeometry(0.0, 0.5, 6); ring2.rotateX(-Math.PI / 2);
    const rm2 = new THREE.Mesh(ring2, createNeonMaterial(T.accent, 2)); rm2.position.y = y; this.group.add(rm2);
    for (const s of [-1, 1]) mk(0.08, L.depth * 2, s * (L.halfX - 0.15), 0, lineMat);
  }

  private buildHazards(): void {
    for (const hz of this.layout.hazards) {
      switch (hz.type) {
        case 'lava': {
          const mat = createLavaMaterial(this.def.theme.accent2, this.def.theme.accent);
          this.lavaMats.push(mat);
          const g = new THREE.PlaneGeometry(hz.h.x * 2, hz.h.z * 2, 1, 1); g.rotateX(-Math.PI / 2);
          const m = new THREE.Mesh(g, mat);
          m.position.set(hz.c.x, hz.c.y + hz.h.y - 0.02, hz.c.z);
          this.group.add(m);
          this.hazardFx.push({ hz, obj: m, update: () => undefined });
          break;
        }
        case 'jumppad': {
          const g = new THREE.CylinderGeometry(Math.min(hz.h.x, hz.h.z), Math.min(hz.h.x, hz.h.z) * 1.1, 0.12, 24);
          const base = new THREE.Mesh(g, createToonMaterial({ color: '#2a2f45', kind: 'metal' }));
          const glow = new THREE.Mesh(new THREE.RingGeometry(Math.min(hz.h.x, hz.h.z) * 0.55, Math.min(hz.h.x, hz.h.z) * 0.9, 32).rotateX(-Math.PI / 2), createNeonMaterial(this.def.theme.accent2, 3));
          glow.position.y = 0.07;
          const grp = new THREE.Group(); grp.add(base, glow);
          grp.position.set(hz.c.x, hz.c.y - hz.h.y + 0.06, hz.c.z);
          this.group.add(grp);
          const arrows: THREE.Mesh[] = [];
          for (let i = 0; i < 3; i++) {
            const a = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.3, 4, 1, true), createNeonMaterial(this.def.theme.accent2, 2));
            grp.add(a); arrows.push(a);
          }
          this.hazardFx.push({ hz, obj: grp, update: (t) => arrows.forEach((a, i) => { const k = (t * 0.9 + i / 3) % 1; a.position.y = 0.3 + k * 2.2; a.scale.setScalar(1 - k * 0.6); (a.material as THREE.MeshBasicMaterial).opacity = 1 - k; (a.material as THREE.MeshBasicMaterial).transparent = true; }) });
          break;
        }
        case 'updraft': {
          const r = Math.min(hz.h.x, hz.h.z);
          const col = new THREE.Mesh(new THREE.CylinderGeometry(r, r, hz.h.y * 2, 24, 1, true), createFieldMaterial(this.def.theme.accent2, 0, 2));
          (col.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = 0.25;
          col.position.set(hz.c.x, hz.c.y, hz.c.z);
          this.group.add(col);
          this.hazardFx.push({ hz, obj: col, update: (t) => { col.rotation.y = t * 0.8; } });
          break;
        }
        case 'steam': {
          const vent = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(hz.h.x, hz.h.z) * 0.8, Math.min(hz.h.x, hz.h.z), 0.25, 8), createToonMaterial({ color: '#3a3430', kind: 'metal' }));
          vent.position.set(hz.c.x, hz.c.y - hz.h.y + 0.12, hz.c.z);
          this.group.add(vent);
          this.hazardFx.push({ hz, obj: vent, update: () => undefined });
          break;
        }
        case 'snowdrift': {
          const g = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
          const m = new THREE.Mesh(g, createToonMaterial({ color: '#f2f7ff', kind: 'env', shade: '#b8c8f0' }));
          m.scale.set(hz.h.x, Math.max(0.25, hz.h.y), hz.h.z);
          m.position.set(hz.c.x, hz.c.y - hz.h.y, hz.c.z);
          m.receiveShadow = true;
          this.group.add(m);
          this.hazardFx.push({ hz, obj: m, update: () => undefined });
          break;
        }
        default: break; // void ve ice: geometri/yüzey ile ifade edilir
      }
    }
  }

  /** Buhar çıkışlarının aktif olup olmadığı (periyodik) — efekt sistemi duman üretir. */
  steamActive(hz: Hazard, timeSec: number): boolean {
    const period = hz.period ?? 3;
    const ph = ((timeSec + (hz.phase ?? 0)) % period) / period;
    return ph < 0.4;
  }

  get hazards(): Hazard[] { return this.layout.hazards; }

  /** @param timeSec sunucu zamanı (tick·DT) — hareketli platformlar simülasyonla aynı konumda olur */
  update(dt: number, timeSec: number, broken: number[], zone: { halfX: number; minZ: number; maxZ: number; active: boolean } | null, camPos: THREE.Vector3): void {
    for (const lm of this.lavaMats) lm.uniforms.uTime!.value = timeSec;
    (this.sky.material as THREE.ShaderMaterial).uniforms.uTime!.value = timeSec;
    this.sky.position.copy(camPos);
    if (this.barrier) {
      // orta bariyer yalnızca yaklaşınca belirginleşir (uzaktan hafif bir parıltı)
      const near = 1 - Math.min(1, Math.max(0, (Math.abs(camPos.z) - 1.5) / 6));
      (this.barrier.material as THREE.ShaderMaterial).uniforms.uIntensity!.value = 0.05 + 0.2 * near;
    }
    for (const mv of this.movers) {
      const p = moverPosition(mv.m.path, timeSec);
      for (const o of mv.mesh) o.position.set(p.x, p.y, p.z);
    }
    // kırılabilir nesneler
    if (broken.length !== this.brokenSet.size || broken.some((id) => !this.brokenSet.has(id))) {
      const now = new Set(broken);
      for (const id of now) if (!this.brokenSet.has(id)) {
        const objs = this.boxMeshes.get(id);
        objs?.forEach((o) => (o.visible = false));
        const b = this.layout.boxes.find((x) => x.id === id);
        if (b) this.onBreak?.(new THREE.Vector3(b.c.x, b.c.y, b.c.z), b);
      }
      for (const id of this.brokenSet) if (!now.has(id)) this.boxMeshes.get(id)?.forEach((o) => (o.visible = true));
      this.brokenSet = now;
    }
    for (const h of this.hazardFx) h.update(timeSec, dt);
    this.decor.update(timeSec, dt, camPos);
    this.weather?.update(dt, camPos);
    // alan daralması
    const zv = !!zone?.active;
    for (const w of this.zoneWalls) w.visible = zv;
    if (zone && zv) {
      const H = this.layout.wallHeight + 2;
      const [a, b, cc, d] = this.zoneWalls as [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh];
      const w = zone.halfX * 2, depth = zone.maxZ - zone.minZ, cz = (zone.maxZ + zone.minZ) / 2;
      a.scale.set(w, H, 1); a.position.set(0, H / 2, zone.minZ); a.rotation.set(0, 0, 0);
      b.scale.set(w, H, 1); b.position.set(0, H / 2, zone.maxZ); b.rotation.set(0, Math.PI, 0);
      cc.scale.set(depth, H, 1); cc.position.set(-zone.halfX, H / 2, cz); cc.rotation.set(0, Math.PI / 2, 0);
      d.scale.set(depth, H, 1); d.position.set(zone.halfX, H / 2, cz); d.rotation.set(0, -Math.PI / 2, 0);
    }
  }

  /** (x,z) noktasında y'nin altındaki en yüksek yüzey. */
  groundAt(x: number, z: number, y: number): number {
    let best = -1e9;
    const p = new THREE.Vector3();
    for (const s of this.solid) {
      if (s.mover || this.brokenSet.has(s.box.id)) continue;
      // yerel uzayda üst yüz (birim kutu ±1)
      p.set(x, y + 0.3, z).applyMatrix4(s.inv);
      if (Math.abs(p.x) > 1 || Math.abs(p.z) > 1) continue;
      // yerel üst yüzün dünya y'si (eğimli rampalarda doğru)
      const top = new THREE.Vector3(p.x, 1, p.z).applyMatrix4(s.m).y;
      if (top <= y + 0.35 && top > best) best = top;
    }
    return best > -1e8 ? best : this.layout.killY;
  }

  /** Kamera çarpışması için ışın — en yakın kutu kesişim mesafesi (yoksa maxDist). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, pad = 0.25): number {
    let best = maxDist;
    const o = new THREE.Vector3(), d = new THREE.Vector3(), m3 = new THREE.Matrix3();
    for (const s of this.solid) {
      if (this.brokenSet.has(s.box.id)) continue;
      const b = s.box;
      if (b.tag === 'glass' || b.tag === 'floor' && origin.y > b.c.y + b.h.y + 0.1 && dir.y >= 0) continue;
      // Birim kutu yerel uzayı: nokta o, yön dirLocal = M⁻¹·dir (normalize edilmez → t dünya mesafesidir)
      o.copy(origin).applyMatrix4(s.inv);
      const dirLocal = d.copy(dir).applyMatrix3(m3.setFromMatrix4(s.inv));
      const ex = 1 + pad / Math.max(0.05, b.h.x), ey = 1 + pad / Math.max(0.05, b.h.y), ez = 1 + pad / Math.max(0.05, b.h.z);
      let tmin = 0, tmax = best;
      const slab = (oo: number, dd: number, e: number): boolean => {
        if (Math.abs(dd) < 1e-9) return Math.abs(oo) <= e;
        let t1 = (-e - oo) / dd, t2 = (e - oo) / dd;
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        return tmin <= tmax;
      };
      if (slab(o.x, dirLocal.x, ex) && slab(o.y, dirLocal.y, ey) && slab(o.z, dirLocal.z, ez) && tmin < best) best = tmin;
    }
    return best;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.Points).isPoints) {
        m.geometry?.dispose();
        const mm = m.material; (Array.isArray(mm) ? mm : [mm]).forEach((x) => x?.dispose());
      }
    });
    this.group.removeFromParent();
    if (this.scene.fog === this.fog) this.scene.fog = null;
  }
}
