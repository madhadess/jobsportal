import { ARENA_SCALE } from './rules';
import type { TeamSize } from './types';
import { Rng, type Vec3 } from './math';

export type ArenaId = 'neon_tokyo' | 'sky_temple' | 'volcanic_core' | 'frozen_kingdom' | 'overdrive_stadium' | 'parkour_lab';

export type SurfaceTag = 'floor' | 'wall' | 'platform' | 'cover' | 'cover_tall' | 'ramp' | 'ice' | 'metal' | 'stone' | 'glass' | 'neon' | 'bridge' | 'roof' | 'gate' | 'target';

export interface ArenaBox {
  id: number;
  c: Vec3;            // merkez
  h: Vec3;            // yarı boyutlar
  rotX?: number;      // rampalar için X ekseni etrafında eğim (radyan)
  rotZ?: number;
  rotY?: number;
  tag: SurfaceTag;
  breakable?: { hp: number };
  team?: number;      // takım renklendirmesi için
}

export type MoverPath =
  | { type: 'pingpong'; a: Vec3; b: Vec3; period: number; phase: number }
  | { type: 'rise'; down: Vec3; up: Vec3; period: number; phase: number; hold: number };

export interface Mover { id: number; box: ArenaBox; path: MoverPath }

export type HazardType = 'lava' | 'jumppad' | 'updraft' | 'ice' | 'steam' | 'void' | 'snowdrift';
export interface Hazard {
  id: number; type: HazardType; c: Vec3; h: Vec3;
  /** jumppad/updraft: dikey hız; lava: saniyelik hasar; steam: periyot */
  power: number; period?: number; phase?: number;
}

export interface DecorItem { kind: string; pos: Vec3; rotY: number; scale: Vec3; seed: number; team?: number; color?: string }
export interface TacticalPoint { pos: Vec3; kind: 'cover' | 'high' | 'flank' | 'center' | 'back'; team: number }

export interface ArenaLayout {
  arenaId: ArenaId;
  teamSize: TeamSize;
  halfX: number;
  depth: number;
  wallHeight: number;
  boxes: ArenaBox[];
  movers: Mover[];
  hazards: Hazard[];
  ballSpawns: Vec3[];
  spawns: [Vec3[], Vec3[]];
  tactical: TacticalPoint[];
  decor: DecorItem[];
  checkpoints?: { pos: Vec3; r: number }[]; // parkur
  targets?: Vec3[];                           // parkur hedefleri
  killY: number;
}

export interface ArenaTheme {
  skyTop: string; skyHorizon: string; skyBottom: string; fog: string; fogDensity: number;
  ambient: string; ambientIntensity: number; sun: string; sunIntensity: number; sunDir: Vec3;
  accent: string; accent2: string; floor: string; floor2: string; wall: string; music: string; ambience: string;
  weather: 'rain' | 'snow' | 'embers' | 'clouds' | 'confetti' | 'none';
}

export interface ArenaDef { id: ArenaId; name: string; subtitle: string; lore: string; features: string[]; theme: ArenaTheme; enabled: boolean }

export const ARENAS: ArenaDef[] = [
  {
    id: 'neon_tokyo', name: 'NEON TOKYO', subtitle: 'Gece Çatı Kortu — Sektör 9',
    lore: '2189 Neo-Tokyo\'sunun gökdelen çatılarına kurulmuş yağmurlu bir kort. Holografik reklamlar, hava trafiği ve yüz metre aşağıdaki neon sokaklar maçın arka planını oluşturur.',
    features: ['Çatı platformları', 'Holografik reklam panoları', 'Yükseltilmiş yollar', 'Hareketli hover platformlar', 'Yağmur ve yansımalar'],
    theme: { skyTop: '#05030f', skyHorizon: '#3a0d5c', skyBottom: '#120428', fog: '#1a0a33', fogDensity: 0.012, ambient: '#5a4bff', ambientIntensity: 0.55, sun: '#b9a6ff', sunIntensity: 1.1, sunDir: { x: -0.4, y: 0.8, z: 0.3 }, accent: '#ff2fb4', accent2: '#2ff3ff', floor: '#1b1d2b', floor2: '#2a2e45', wall: '#232338', music: 'arena_neon', ambience: 'rain_city', weather: 'rain' },
    enabled: true,
  },
  {
    id: 'sky_temple', name: 'SKY TEMPLE', subtitle: 'Bulutların Üstündeki Mabet',
    lore: 'Gökyüzü manastırının bulutların üzerinde süzülen antik avlusu. Kopuk taş adalar, asma köprüler ve rüzgâr akımları savaşçıları dikey bir mücadeleye zorlar.',
    features: ['Asılı köprüler', 'Uçurumlar', 'Rüzgâr akımları', 'Zıplama platformları', 'Yüzen taş adalar'],
    theme: { skyTop: '#3d7fe0', skyHorizon: '#ffd9b0', skyBottom: '#f6f2ff', fog: '#e2d9f5', fogDensity: 0.0045, ambient: '#ffe6cc', ambientIntensity: 0.75, sun: '#fff1d6', sunIntensity: 2.0, sunDir: { x: 0.5, y: 0.9, z: -0.2 }, accent: '#ffcf5a', accent2: '#5ad1ff', floor: '#c2b59c', floor2: '#9a8b72', wall: '#c9bda5', music: 'arena_sky', ambience: 'wind_high', weather: 'clouds' },
    enabled: true,
  },
  {
    id: 'volcanic_core', name: 'VOLCANIC CORE', subtitle: 'Kızıl Dökümhane Arenası',
    lore: 'Aktif bir volkanın kalbine inşa edilmiş enerji tesisinin bakım arenası. Lav kanalları, buhar çıkışları ve devasa mekanik kapılar her an savaş alanını değiştirir.',
    features: ['Lav kanalları', 'Isı dalgaları', 'Mekanik kapılar', 'Hareketli metal platformlar', 'Buhar çıkışları'],
    theme: { skyTop: '#140302', skyHorizon: '#7a1a05', skyBottom: '#2a0a04', fog: '#3a1206', fogDensity: 0.016, ambient: '#ff7a3d', ambientIntensity: 0.6, sun: '#ffb070', sunIntensity: 1.3, sunDir: { x: 0.2, y: 1, z: 0.4 }, accent: '#ff5a1f', accent2: '#ffd23f', floor: '#2b2420', floor2: '#4a3a2e', wall: '#3a302a', music: 'arena_volcanic', ambience: 'lava_rumble', weather: 'embers' },
    enabled: true,
  },
  {
    id: 'frozen_kingdom', name: 'FROZEN KINGDOM', subtitle: 'Kristal Sarayın Buz Avlusu',
    lore: 'Kuzey Kristal Hanedanı\'nın donmuş sarayı. Kaygan zeminler, buz tünelleri ve kar fırtınası arasında kırılabilir buz kütleleri taktiksel siperler sunar.',
    features: ['Kaygan zeminler', 'Buz tünelleri', 'Kırılabilir buz engelleri', 'Kar fırtınası', 'Dikey platformlar'],
    theme: { skyTop: '#1b2a52', skyHorizon: '#9fc4ff', skyBottom: '#e6f2ff', fog: '#a9c4ea', fogDensity: 0.0065, ambient: '#bcd6ff', ambientIntensity: 0.8, sun: '#e9f4ff', sunIntensity: 1.5, sunDir: { x: -0.3, y: 0.7, z: -0.5 }, accent: '#7fd8ff', accent2: '#b9a4ff', floor: '#c9dcf0', floor2: '#98b8de', wall: '#a8c4e6', music: 'arena_frozen', ambience: 'blizzard', weather: 'snow' },
    enabled: true,
  },
  {
    id: 'overdrive_stadium', name: 'OVERDRIVE STADIUM', subtitle: 'Lig Final Arenası',
    lore: 'Overdrive Ligi\'nin 120.000 kişilik amiral stadyumu. Dev holografik skor ekranları, takım renklerine bürünen ışıklar ve yükselip alçalan bariyerler profesyonel karşılaşmaların sahnesi.',
    features: ['Dev holografik skor ekranları', 'Animasyonlu seyirciler', 'Dinamik arena ışıkları', 'Hareketli bariyerler', 'Takım renklerine göre değişen atmosfer'],
    theme: { skyTop: '#04060f', skyHorizon: '#1a2140', skyBottom: '#0a0d1c', fog: '#0c1226', fogDensity: 0.006, ambient: '#8fa4ff', ambientIntensity: 0.6, sun: '#ffffff', sunIntensity: 1.6, sunDir: { x: 0.1, y: 1, z: 0.25 }, accent: '#ffd23f', accent2: '#ff3d6e', floor: '#20283f', floor2: '#2f3a5c', wall: '#1a2036', music: 'arena_stadium', ambience: 'crowd', weather: 'confetti' },
    enabled: true,
  },
  {
    id: 'parkour_lab', name: 'OVERDRIVE LAB', subtitle: 'Tek Oyunculu Yetenek Parkuru',
    lore: 'Lig çaylaklarının hareket ve atış becerilerini sınadığı antrenman laboratuvarı.',
    features: ['Kontrol noktaları', 'Hedef panoları', 'Duvar sıçrama koridorları', 'Zıplama pedleri'],
    theme: { skyTop: '#0b1020', skyHorizon: '#2a3a66', skyBottom: '#101830', fog: '#141c33', fogDensity: 0.01, ambient: '#9ab0ff', ambientIntensity: 0.7, sun: '#ffffff', sunIntensity: 1.4, sunDir: { x: 0.3, y: 1, z: 0.2 }, accent: '#45f0ff', accent2: '#ffd23f', floor: '#252c44', floor2: '#323b5c', wall: '#1e2438', music: 'training', ambience: 'lab_hum', weather: 'none' },
    enabled: true,
  },
];

export const ARENA_MAP: Record<string, ArenaDef> = Object.fromEntries(ARENAS.map((a) => [a.id, a]));
export const COMPETITIVE_ARENAS: ArenaId[] = ['neon_tokyo', 'sky_temple', 'volcanic_core', 'frozen_kingdom', 'overdrive_stadium'];

// ───────────────────────── Yerleşim üretimi ─────────────────────────

class LayoutBuilder {
  boxes: ArenaBox[] = [];
  movers: Mover[] = [];
  hazards: Hazard[] = [];
  decor: DecorItem[] = [];
  tactical: TacticalPoint[] = [];
  private nextId = 1;
  box(c: Vec3, h: Vec3, tag: SurfaceTag, extra: Partial<ArenaBox> = {}): ArenaBox {
    const b: ArenaBox = { id: this.nextId++, c, h, tag, ...extra };
    this.boxes.push(b);
    return b;
  }
  mover(box: Omit<ArenaBox, 'id'>, path: MoverPath): Mover {
    const m: Mover = { id: this.nextId++, box: { ...box, id: this.nextId++ }, path };
    this.movers.push(m);
    return m;
  }
  hazard(type: HazardType, c: Vec3, h: Vec3, power: number, period?: number, phase?: number): Hazard {
    const hz: Hazard = { id: this.nextId++, type, c, h, power, period, phase };
    this.hazards.push(hz);
    return hz;
  }
  /** Takım 0 yarısında tanımlanan nesneyi her iki yarı için (z aynalanarak) ekler. */
  mirrorBox(c: Vec3, h: Vec3, tag: SurfaceTag, extra: Partial<ArenaBox> = {}): void {
    this.box(c, h, tag, { ...extra, team: 0 });
    this.box({ x: c.x, y: c.y, z: -c.z }, h, tag, { ...extra, team: 1, rotX: extra.rotX !== undefined ? -extra.rotX : undefined });
  }
  mirrorHazard(type: HazardType, c: Vec3, h: Vec3, power: number, period?: number, phase = 0): void {
    this.hazard(type, c, h, power, period, phase);
    this.hazard(type, { x: c.x, y: c.y, z: -c.z }, h, power, period, phase);
  }
  mirrorMover(box: Omit<ArenaBox, 'id'>, path: MoverPath): void {
    this.mover({ ...box, team: 0 }, path);
    const mz = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: -v.z });
    const p2: MoverPath = path.type === 'pingpong' ? { ...path, a: mz(path.a), b: mz(path.b) } : { ...path, down: mz(path.down), up: mz(path.up) };
    this.mover({ ...box, c: mz(box.c), team: 1 }, p2);
  }
  mirrorDecor(kind: string, pos: Vec3, rotY: number, scale: Vec3, seed: number, color?: string): void {
    this.decor.push({ kind, pos, rotY, scale, seed, team: 0, color });
    this.decor.push({ kind, pos: { x: pos.x, y: pos.y, z: -pos.z }, rotY: Math.PI - rotY, scale, seed: seed + 1, team: 1, color });
  }
  mirrorTactical(pos: Vec3, kind: TacticalPoint['kind']): void {
    this.tactical.push({ pos, kind, team: 0 });
    this.tactical.push({ pos: { x: pos.x, y: pos.y, z: -pos.z }, kind, team: 1 });
  }
}

/** Rampa: (x, z0..z1) arasında y0'dan y1'e yükselen eğik kutu. */
function ramp(b: LayoutBuilder, x: number, halfW: number, z0: number, z1: number, y0: number, y1: number, tag: SurfaceTag = 'ramp'): void {
  const dz = z1 - z0, dy = y1 - y0;
  const len = Math.sqrt(dz * dz + dy * dy);
  // X ekseni etrafında sağ el kuralı: yerel +z -> (z: cosθ, y: -sinθ), yerel +y -> (y: cosθ, z: sinθ)
  const th = 0.25;
  const ang = Math.atan(-dy / dz);
  const cy = (y0 + y1) / 2 - th * Math.cos(ang);
  const cz = (z0 + z1) / 2 - th * Math.sin(ang);
  b.mirrorBox({ x, y: cy, z: cz }, { x: halfW, y: th, z: len / 2 }, tag, { rotX: ang });
}

export function buildArenaLayout(arenaId: ArenaId, teamSize: TeamSize, ballCount?: number): ArenaLayout {
  if (arenaId === 'parkour_lab') return buildParkour();
  const sc = ARENA_SCALE[teamSize];
  const X = sc.halfX, D = sc.depth, L = sc.layers;
  const rng = new Rng(hash(arenaId) * 7 + teamSize);
  const b = new LayoutBuilder();
  const wallH = arenaId === 'overdrive_stadium' ? 9 : 8;
  const voidFloor = arenaId === 'sky_temple';

  // Zemin
  if (!voidFloor) {
    b.box({ x: 0, y: -0.5, z: 0 }, { x: X, y: 0.5, z: D }, arenaId === 'frozen_kingdom' ? 'ice' : 'floor');
  } else {
    // Sky Temple: merkez avlu + yan kopuk adalar, aralarda uçurum
    const coreX = X * 0.62;
    b.box({ x: 0, y: -0.5, z: 0 }, { x: coreX, y: 0.5, z: D }, 'stone');
    const sideW = (X - coreX - 2.2) / 2;
    if (sideW > 0.8) {
      const sx = coreX + 2.2 + sideW;
      b.mirrorBox({ x: sx, y: -0.5, z: -D * 0.62 }, { x: sideW, y: 0.5, z: D * 0.36 }, 'stone');
      b.mirrorBox({ x: -sx, y: -0.5, z: -D * 0.62 }, { x: sideW, y: 0.5, z: D * 0.36 }, 'stone');
      // asma köprüler
      b.mirrorBox({ x: coreX + 1.1, y: -0.15, z: -D * 0.62 }, { x: 1.2, y: 0.15, z: 0.8 }, 'bridge');
      b.mirrorBox({ x: -coreX - 1.1, y: -0.15, z: -D * 0.62 }, { x: 1.2, y: 0.15, z: 0.8 }, 'bridge');
      b.mirrorHazard('void', { x: coreX + 1.1, y: -6, z: -D * 0.25 }, { x: 1.1, y: 5, z: D * 0.25 }, 0);
      b.mirrorHazard('void', { x: -coreX - 1.1, y: -6, z: -D * 0.25 }, { x: 1.1, y: 5, z: D * 0.25 }, 0);
    }
    b.hazard('void', { x: 0, y: -14, z: 0 }, { x: X + 30, y: 4, z: D + 30 }, 0);
  }

  // Çevre duvarları (görünmez üst kısım dahil yüksek)
  const wt = 0.5;
  b.box({ x: X + wt, y: wallH / 2 - 0.5, z: 0 }, { x: wt, y: wallH / 2 + 0.5, z: D + 2 * wt }, 'wall');
  b.box({ x: -X - wt, y: wallH / 2 - 0.5, z: 0 }, { x: wt, y: wallH / 2 + 0.5, z: D + 2 * wt }, 'wall');
  b.box({ x: 0, y: wallH / 2 - 0.5, z: D + wt }, { x: X, y: wallH / 2 + 0.5, z: wt }, 'wall', { team: 1 });
  b.box({ x: 0, y: wallH / 2 - 0.5, z: -D - wt }, { x: X, y: wallH / 2 + 0.5, z: wt }, 'wall', { team: 0 });

  // Arka yüksek platform (katman >= 2)
  const backH = 2.0;
  if (L >= 2) {
    const pw = X * 0.55;
    b.mirrorBox({ x: 0, y: backH / 2, z: -D + 1.6 }, { x: pw, y: backH / 2, z: 1.6 }, 'platform');
    ramp(b, pw + 1.1, 1.1, -D + 3.2 + 3.4, -D + 3.2, 0, backH);
    ramp(b, -pw - 1.1, 1.1, -D + 3.2 + 3.4, -D + 3.2, 0, backH);
    b.mirrorTactical({ x: 0, y: backH, z: -D + 1.8 }, 'high');
  }
  // Yan geçitler (katman >= 3)
  if (L >= 3) {
    const cwH = 3.4, cwZ0 = -D + 3.4, cwZ1 = -D * 0.32;
    for (const sx of [-1, 1]) {
      b.mirrorBox({ x: sx * (X - 1.3), y: cwH - 0.2, z: (cwZ0 + cwZ1) / 2 }, { x: 1.3, y: 0.2, z: (cwZ1 - cwZ0) / 2 }, 'bridge');
      b.mirrorHazard('jumppad', { x: sx * (X - 3.8), y: 0.05, z: (cwZ0 + cwZ1) / 2 }, { x: 0.8, y: 0.3, z: 0.8 }, 14.5);
      b.mirrorTactical({ x: sx * (X - 1.3), y: cwH, z: (cwZ0 + cwZ1) / 2 }, 'flank');
    }
  }

  // Siperler: kademeli dizilim
  const coverRows = L === 1 ? 1 : L === 2 ? 2 : 3;
  for (let r = 0; r < coverRows; r++) {
    const z = -D * (0.28 + r * (0.42 / Math.max(1, coverRows - 1 || 1)));
    const nCols = 1 + Math.floor((X - 6) / 5) + (r % 2);
    for (let c = 0; c < nCols; c++) {
      const t = nCols === 1 ? (r % 2 === 0 ? 0.42 : -0.42) : -0.7 + (1.4 * c) / (nCols - 1);
      const x = t * X + rng.range(-0.6, 0.6);
      const tall = (r + c) % 3 === 1;
      const h = tall ? 1.35 : 0.6;
      const w = tall ? rng.range(0.55, 0.8) : rng.range(1.0, 1.6);
      const tag: SurfaceTag = tall ? 'cover_tall' : 'cover';
      if (arenaId === 'frozen_kingdom' && !tall && c % 2 === 0) {
        b.mirrorBox({ x, y: h, z }, { x: w, y: h, z: 0.45 }, 'ice', { breakable: { hp: 40 } });
      } else {
        b.mirrorBox({ x, y: h, z }, { x: w, y: h, z: tall ? w : 0.45 }, tag);
      }
      b.mirrorTactical({ x, y: 0, z: z - 1.1 }, 'cover');
    }
  }
  b.mirrorTactical({ x: 0, y: 0, z: -1.2 }, 'center');
  b.mirrorTactical({ x: -X * 0.6, y: 0, z: -1.4 }, 'flank');
  b.mirrorTactical({ x: X * 0.6, y: 0, z: -1.4 }, 'flank');
  b.mirrorTactical({ x: 0, y: 0, z: -D * 0.8 }, 'back');

  // ─── Arenaya özgü özellikler ───
  switch (arenaId) {
    case 'neon_tokyo': {
      // Holografik pano siperleri (uzun ince panolar)
      b.mirrorBox({ x: -X * 0.82, y: 1.6, z: -D * 0.5 }, { x: 0.15, y: 1.6, z: 1.4 }, 'neon');
      b.mirrorBox({ x: X * 0.82, y: 1.6, z: -D * 0.5 }, { x: 0.15, y: 1.6, z: 1.4 }, 'neon');
      // Hover platformları: yanlarda ileri-geri hareket eden
      if (L >= 2) {
        b.mirrorMover({ c: { x: -X * 0.45, y: 1.4, z: -D * 0.62 }, h: { x: 1.4, y: 0.18, z: 1.1 }, tag: 'metal' },
          { type: 'pingpong', a: { x: -X * 0.7, y: 1.4, z: -D * 0.62 }, b: { x: -X * 0.15, y: 1.4, z: -D * 0.62 }, period: 7, phase: 0 });
      }
      for (let i = 0; i < 26; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        b.decor.push({ kind: 'skyscraper', pos: { x: side * (X + 8 + rng.range(0, 40)), y: -rng.range(30, 90), z: rng.range(-D - 40, D + 40) }, rotY: rng.range(0, 6.28), scale: { x: rng.range(6, 14), y: rng.range(60, 160), z: rng.range(6, 14) }, seed: i });
      }
      for (let i = 0; i < 14; i++) b.decor.push({ kind: 'skyscraper', pos: { x: rng.range(-X - 40, X + 40), y: -rng.range(30, 90), z: (i % 2 ? 1 : -1) * (D + 10 + rng.range(0, 40)) }, rotY: 0, scale: { x: rng.range(6, 14), y: rng.range(60, 160), z: rng.range(6, 14) }, seed: 100 + i });
      b.mirrorDecor('holo_billboard', { x: 0, y: wallH + 3.5, z: -D - 1.5 }, 0, { x: X * 0.9, y: 3.2, z: 1 }, 7);
      b.mirrorDecor('neon_sign', { x: -X - 0.6, y: 4.5, z: -D * 0.3 }, Math.PI / 2, { x: 2.2, y: 1.2, z: 1 }, 11);
      b.mirrorDecor('neon_sign', { x: X + 0.6, y: 3.6, z: -D * 0.7 }, -Math.PI / 2, { x: 2.4, y: 1.0, z: 1 }, 12);
      b.decor.push({ kind: 'hover_traffic', pos: { x: 0, y: 12, z: 0 }, rotY: 0, scale: { x: X + 30, y: 1, z: D + 30 }, seed: 3 });
      break;
    }
    case 'sky_temple': {
      // Yüzen taş adalar (yavaş yükselip alçalan) ve rüzgâr akımları
      b.mirrorMover({ c: { x: 0, y: 2.6, z: -D * 0.55 }, h: { x: 1.6, y: 0.35, z: 1.6 }, tag: 'stone' },
        { type: 'pingpong', a: { x: 0, y: 1.6, z: -D * 0.55 }, b: { x: 0, y: 3.4, z: -D * 0.55 }, period: 6, phase: 0.25 });
      b.mirrorHazard('updraft', { x: -X * 0.38, y: 2, z: -D * 0.7 }, { x: 1.0, y: 2.5, z: 1.0 }, 15);
      b.mirrorHazard('updraft', { x: X * 0.38, y: 2, z: -D * 0.7 }, { x: 1.0, y: 2.5, z: 1.0 }, 15);
      b.mirrorBox({ x: -X * 0.38, y: 4.0, z: -D * 0.86 }, { x: 1.4, y: 0.3, z: 1.2 }, 'stone');
      b.mirrorBox({ x: X * 0.38, y: 4.0, z: -D * 0.86 }, { x: 1.4, y: 0.3, z: 1.2 }, 'stone');
      b.mirrorTactical({ x: X * 0.38, y: 4.3, z: -D * 0.86 }, 'high');
      b.mirrorTactical({ x: -X * 0.38, y: 4.3, z: -D * 0.86 }, 'high');
      for (let i = 0; i < 18; i++) b.decor.push({ kind: 'floating_rock', pos: { x: rng.range(-X - 50, X + 50), y: rng.range(-25, 25), z: rng.range(-D - 50, D + 50) }, rotY: rng.range(0, 6.28), scale: { x: rng.range(2, 9), y: rng.range(2, 6), z: rng.range(2, 9) }, seed: i });
      b.mirrorDecor('torii_gate', { x: 0, y: 0, z: -D - 0.2 }, 0, { x: X * 0.5, y: 6, z: 1 }, 2);
      b.mirrorDecor('lantern', { x: -X * 0.6, y: 0, z: -D * 0.15 }, 0, { x: 1, y: 1, z: 1 }, 3);
      b.mirrorDecor('lantern', { x: X * 0.6, y: 0, z: -D * 0.15 }, 0, { x: 1, y: 1, z: 1 }, 4);
      b.decor.push({ kind: 'cloud_sea', pos: { x: 0, y: -18, z: 0 }, rotY: 0, scale: { x: 400, y: 1, z: 400 }, seed: 1 });
      break;
    }
    case 'volcanic_core': {
      // Lav kanalı (X boyunca), üzerinde metal köprü
      const lz = -D * 0.56;
      const half = X;
      b.mirrorHazard('lava', { x: -half * 0.55, y: 0.0, z: lz }, { x: half * 0.42, y: 0.35, z: 0.9 }, 24);
      b.mirrorHazard('lava', { x: half * 0.55, y: 0.0, z: lz }, { x: half * 0.42, y: 0.35, z: 0.9 }, 24);
      b.mirrorDecor('lava_channel', { x: 0, y: 0.02, z: lz }, 0, { x: half, y: 1, z: 0.9 }, 5);
      b.mirrorBox({ x: 0, y: 0.12, z: lz }, { x: half * 0.13, y: 0.12, z: 1.3 }, 'metal');
      // Buhar çıkışları
      b.mirrorHazard('steam', { x: -X * 0.7, y: 0.1, z: -D * 0.2 }, { x: 0.7, y: 0.4, z: 0.7 }, 13, 4, 0);
      b.mirrorHazard('steam', { x: X * 0.7, y: 0.1, z: -D * 0.2 }, { x: 0.7, y: 0.4, z: 0.7 }, 13, 4, 0.5);
      // Mekanik kapılar (yükselip alçalan duvarlar)
      b.mirrorMover({ c: { x: -X * 0.25, y: -0.9, z: -D * 0.38 }, h: { x: 1.6, y: 1.0, z: 0.25 }, tag: 'gate' },
        { type: 'rise', down: { x: -X * 0.25, y: -0.95, z: -D * 0.38 }, up: { x: -X * 0.25, y: 1.0, z: -D * 0.38 }, period: 10, phase: 0, hold: 0.4 });
      b.mirrorMover({ c: { x: X * 0.25, y: -0.9, z: -D * 0.38 }, h: { x: 1.6, y: 1.0, z: 0.25 }, tag: 'gate' },
        { type: 'rise', down: { x: X * 0.25, y: -0.95, z: -D * 0.38 }, up: { x: X * 0.25, y: 1.0, z: -D * 0.38 }, period: 10, phase: 0.5, hold: 0.4 });
      if (L >= 2) {
        b.mirrorMover({ c: { x: 0, y: 1.6, z: -D * 0.78 }, h: { x: 1.3, y: 0.2, z: 1.0 }, tag: 'metal' },
          { type: 'pingpong', a: { x: -X * 0.5, y: 1.6, z: -D * 0.78 }, b: { x: X * 0.5, y: 1.6, z: -D * 0.78 }, period: 8, phase: 0 });
      }
      for (let i = 0; i < 12; i++) b.decor.push({ kind: 'pipe_stack', pos: { x: (i % 2 ? 1 : -1) * (X + 2 + rng.range(0, 6)), y: 0, z: rng.range(-D, D) }, rotY: rng.range(0, 6.28), scale: { x: rng.range(1, 2.5), y: rng.range(6, 18), z: rng.range(1, 2.5) }, seed: i });
      b.decor.push({ kind: 'volcano_walls', pos: { x: 0, y: 0, z: 0 }, rotY: 0, scale: { x: X + 14, y: 50, z: D + 14 }, seed: 9 });
      break;
    }
    case 'frozen_kingdom': {
      // Kaygan buz alanları
      b.mirrorHazard('ice', { x: 0, y: 0.05, z: -D * 0.45 }, { x: X * 0.5, y: 0.3, z: D * 0.2 }, 0);
      // Buz tüneli: iki duvar + çatı
      const tz = -D * 0.72, tl = 2.2;
      b.mirrorBox({ x: -X * 0.55 - 1.2, y: 1.2, z: tz }, { x: 0.3, y: 1.2, z: tl }, 'ice');
      b.mirrorBox({ x: -X * 0.55 + 1.2, y: 1.2, z: tz }, { x: 0.3, y: 1.2, z: tl }, 'ice');
      b.mirrorBox({ x: -X * 0.55, y: 2.6, z: tz }, { x: 1.5, y: 0.2, z: tl }, 'roof');
      b.mirrorTactical({ x: -X * 0.55, y: 0, z: tz }, 'cover');
      // Dikey buz sütunları (basamaklı)
      b.mirrorBox({ x: X * 0.6, y: 0.9, z: -D * 0.75 }, { x: 0.9, y: 0.9, z: 0.9 }, 'ice');
      b.mirrorBox({ x: X * 0.6 + 1.6, y: 1.8, z: -D * 0.86 }, { x: 0.8, y: 1.8, z: 0.8 }, 'ice');
      b.mirrorTactical({ x: X * 0.6 + 1.6, y: 3.6, z: -D * 0.86 }, 'high');
      b.mirrorHazard('snowdrift', { x: -X * 0.2, y: 0.05, z: -D * 0.9 }, { x: 2.5, y: 0.3, z: 1.5 }, 0);
      for (let i = 0; i < 16; i++) b.decor.push({ kind: 'ice_spire', pos: { x: (i % 2 ? 1 : -1) * (X + 3 + rng.range(0, 25)), y: 0, z: rng.range(-D - 20, D + 20) }, rotY: rng.range(0, 6.28), scale: { x: rng.range(1.5, 4), y: rng.range(8, 30), z: rng.range(1.5, 4) }, seed: i });
      b.mirrorDecor('ice_palace', { x: 0, y: 0, z: -D - 18 }, 0, { x: 30, y: 40, z: 10 }, 3);
      break;
    }
    case 'overdrive_stadium': {
      // Hareketli bariyerler (yükselip alçalan siperler)
      const n = Math.max(2, Math.floor(X / 5));
      for (let i = 0; i < n; i++) {
        const x = -X * 0.6 + (1.2 * X * i) / (n - 1);
        b.mirrorMover({ c: { x, y: -0.6, z: -D * 0.18 }, h: { x: 1.1, y: 0.65, z: 0.3 }, tag: 'gate' },
          { type: 'rise', down: { x, y: -0.65, z: -D * 0.18 }, up: { x, y: 0.65, z: -D * 0.18 }, period: 9, phase: i / n, hold: 0.35 });
      }
      b.decor.push({ kind: 'stadium_stands', pos: { x: 0, y: 0, z: 0 }, rotY: 0, scale: { x: X + 4, y: 22, z: D + 4 }, seed: 1 });
      b.mirrorDecor('holo_scoreboard', { x: 0, y: wallH + 7, z: -D - 3 }, 0, { x: 9, y: 5, z: 1 }, 2);
      b.decor.push({ kind: 'stadium_lights', pos: { x: 0, y: 30, z: 0 }, rotY: 0, scale: { x: X + 10, y: 1, z: D + 10 }, seed: 4 });
      break;
    }
  }

  // Top doğma noktaları
  const nBalls = ballCount ?? [0, 3, 4, 5, 6, 7][teamSize]!;
  const balls: Vec3[] = [];
  const nCenter = nBalls % 2 === 1 ? Math.min(3, nBalls) : 2;
  for (let i = 0; i < nCenter; i++) balls.push({ x: nCenter === 1 ? 0 : -X * 0.5 + (X * i) / (nCenter - 1), y: 0.5, z: 0 });
  const rest = nBalls - nCenter;
  for (let i = 0; i < rest / 2; i++) {
    const x = rest / 2 === 1 ? 0 : -X * 0.4 + (0.8 * X * i) / (rest / 2 - 1);
    balls.push({ x, y: 0.5, z: -D * 0.45 });
    balls.push({ x, y: 0.5, z: D * 0.45 });
  }

  // Takım doğma noktaları
  const spawns: [Vec3[], Vec3[]] = [[], []];
  for (let i = 0; i < teamSize; i++) {
    const x = teamSize === 1 ? 0 : -X * 0.55 + (1.1 * X * i) / (teamSize - 1);
    const z = -D + (L >= 2 ? 4.4 : 2.2);
    spawns[0].push({ x, y: 0.05, z });
    spawns[1].push({ x, y: 0.05, z: -z });
  }

  return {
    arenaId, teamSize, halfX: X, depth: D, wallHeight: wallH,
    boxes: b.boxes, movers: b.movers, hazards: b.hazards, ballSpawns: balls, spawns, tactical: b.tactical, decor: b.decor,
    killY: voidFloor ? -9 : -20,
  };
}

/** Tek oyunculu parkur: kontrol noktaları, duvar sıçrama koridoru, hedefler. */
function buildParkour(): ArenaLayout {
  const b = new LayoutBuilder();
  const X = 12, D = 60;
  b.box({ x: 0, y: -0.5, z: -D + 8 }, { x: X, y: 0.5, z: 8 }, 'floor');
  // Bölüm 1: basamaklar
  for (let i = 0; i < 5; i++) b.box({ x: 0, y: 0.4 + i * 0.6, z: -D + 18 + i * 3 }, { x: 3, y: 0.4 + i * 0.6, z: 1.5 }, 'platform');
  // Bölüm 2: boşluk ve hareketli platform
  b.mover({ c: { x: 0, y: 3, z: -D + 38 }, h: { x: 1.8, y: 0.25, z: 1.8 }, tag: 'metal' }, { type: 'pingpong', a: { x: -6, y: 3, z: -D + 38 }, b: { x: 6, y: 3, z: -D + 38 }, period: 5, phase: 0 });
  b.box({ x: 0, y: 2.8, z: -D + 46 }, { x: 4, y: 0.3, z: 3 }, 'platform');
  // Bölüm 3: duvar sıçrama koridoru
  b.box({ x: -2.2, y: 6, z: -D + 56 }, { x: 0.4, y: 6, z: 5 }, 'wall');
  b.box({ x: 2.2, y: 6, z: -D + 56 }, { x: 0.4, y: 6, z: 5 }, 'wall');
  b.box({ x: 0, y: 2.8, z: -D + 52 }, { x: 1.8, y: 0.3, z: 1 }, 'platform');
  b.box({ x: 0, y: 8.8, z: -D + 63 }, { x: 4, y: 0.3, z: 3 }, 'platform');
  // Bölüm 4: zıplama pedi ve hedef galerisi
  b.hazard('jumppad', { x: 0, y: 9.2, z: -D + 64 }, { x: 0.9, y: 0.3, z: 0.9 }, 15);
  b.box({ x: 0, y: 12.6, z: -D + 74 }, { x: 8, y: 0.4, z: 6 }, 'platform');
  b.box({ x: 0, y: 16, z: -D + 81 }, { x: 8, y: 3.2, z: 0.4 }, 'wall');
  b.hazard('void', { x: 0, y: -12, z: 0 }, { x: 200, y: 4, z: 200 }, 0);
  const targets: Vec3[] = [
    { x: -5, y: 15, z: -D + 80.4 }, { x: 0, y: 17.5, z: -D + 80.4 }, { x: 5, y: 15, z: -D + 80.4 }, { x: -2.5, y: 14, z: -D + 80.4 }, { x: 2.5, y: 18, z: -D + 80.4 },
  ];
  for (const t of targets) b.box({ x: t.x, y: t.y, z: t.z }, { x: 0.6, y: 0.6, z: 0.1 }, 'target', { breakable: { hp: 1 } });
  const checkpoints = [
    { pos: { x: 0, y: 0, z: -D + 4 }, r: 2 }, { pos: { x: 0, y: 3, z: -D + 30 }, r: 2.2 }, { pos: { x: 0, y: 3.1, z: -D + 46 }, r: 2.5 },
    { pos: { x: 0, y: 9.1, z: -D + 63 }, r: 2.5 }, { pos: { x: 0, y: 13, z: -D + 72 }, r: 3 },
  ];
  const balls = [{ x: -3, y: 13.4, z: -D + 72 }, { x: 0, y: 13.4, z: -D + 71 }, { x: 3, y: 13.4, z: -D + 72 }];
  return {
    arenaId: 'parkour_lab', teamSize: 1, halfX: X, depth: D, wallHeight: 0, boxes: b.boxes, movers: b.movers, hazards: b.hazards,
    ballSpawns: balls, spawns: [[{ x: 0, y: 0.05, z: -D + 4 }], [{ x: 0, y: 0.05, z: -D + 6 }]], tactical: [], decor: [], checkpoints, targets, killY: -9,
  };
}

/** Hareketli platform konumu (deterministik: yalnızca zamana bağlı). */
export function moverPosition(path: MoverPath, timeSec: number): Vec3 {
  if (path.type === 'pingpong') {
    const u = 0.5 - 0.5 * Math.cos(2 * Math.PI * (timeSec / path.period + path.phase));
    return { x: path.a.x + (path.b.x - path.a.x) * u, y: path.a.y + (path.b.y - path.a.y) * u, z: path.a.z + (path.b.z - path.a.z) * u };
  }
  // rise: aşağıda bekle -> yüksel -> yukarıda bekle -> alçal
  const ph = ((timeSec / path.period + path.phase) % 1 + 1) % 1;
  const hold = path.hold, tr = (1 - 2 * hold) / 2;
  let u: number;
  if (ph < hold) u = 0;
  else if (ph < hold + tr) u = smooth((ph - hold) / tr);
  else if (ph < 2 * hold + tr) u = 1;
  else u = 1 - smooth((ph - 2 * hold - tr) / tr);
  return { x: path.down.x + (path.up.x - path.down.x) * u, y: path.down.y + (path.up.y - path.down.y) * u, z: path.down.z + (path.up.z - path.down.z) * u };
}
const smooth = (t: number) => t * t * (3 - 2 * t);

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function pointInBox(p: Vec3, c: Vec3, h: Vec3, pad = 0): boolean {
  return Math.abs(p.x - c.x) <= h.x + pad && Math.abs(p.y - c.y) <= h.y + pad && Math.abs(p.z - c.z) <= h.z + pad;
}
