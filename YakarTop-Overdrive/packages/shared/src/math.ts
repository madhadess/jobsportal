export interface Vec3 { x: number; y: number; z: number }
export interface Vec2 { x: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clone3 = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const set3 = (o: Vec3, x: number, y: number, z: number): Vec3 => { o.x = x; o.y = y; o.z = z; return o; };
export const copy3 = (o: Vec3, a: Vec3): Vec3 => { o.x = a.x; o.y = a.y; o.z = a.z; return o; };
export const add3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale3 = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const addScaled3 = (o: Vec3, a: Vec3, s: number): Vec3 => { o.x += a.x * s; o.y += a.y * s; o.z += a.z * s; return o; };
export const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const len3 = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const lenSq3 = (a: Vec3): number => a.x * a.x + a.y * a.y + a.z * a.z;
export const dist3 = (a: Vec3, b: Vec3): number => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
export const distXZ = (a: Vec3 | Vec2, b: Vec3 | Vec2): number => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
export const norm3 = (a: Vec3): Vec3 => { const l = len3(a); return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 }; };
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const smoothstep = (e0: number, e1: number, x: number): number => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
export const wrapAngle = (a: number): number => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;
export const DEG = Math.PI / 180;

/** Yaw 0 = +Z yönüne bakış. */
export const forwardFromYaw = (yaw: number): Vec3 => ({ x: Math.sin(yaw), y: 0, z: Math.cos(yaw) });
export const dirFromYawPitch = (yaw: number, pitch: number): Vec3 => {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
};
export const yawFromDir = (d: Vec3 | Vec2): number => Math.atan2(d.x, d.z);

/** Segment (p0->p1) ile segment (q0->q1) arası en yakın noktalar parametreleri. */
export function closestSegSeg(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3): { s: number; t: number; distSq: number } {
  const d1 = sub3(p1, p0), d2 = sub3(q1, q0), r = sub3(p0, q0);
  const a = dot3(d1, d1), e = dot3(d2, d2), f = dot3(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-9 && e <= 1e-9) { s = 0; t = 0; }
  else if (a <= 1e-9) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot3(d1, r);
    if (e <= 1e-9) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot3(d1, d2), den = a * e - b * b;
      s = den !== 0 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const cp = add3(p0, scale3(d1, s)), cq = add3(q0, scale3(d2, t));
  return { s, t, distSq: lenSq3(sub3(cp, cq)) };
}

export function pointSegDistSq(p: Vec3, a: Vec3, b: Vec3): { t: number; distSq: number } {
  const ab = sub3(b, a); const l = lenSq3(ab);
  const t = l > 1e-9 ? clamp01(dot3(sub3(p, a), ab) / l) : 0;
  const c = add3(a, scale3(ab, t));
  return { t, distSq: lenSq3(sub3(p, c)) };
}

/** Deterministik tohumlu RNG (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0 || 1; }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(a: number, b: number): number { return Math.floor(this.range(a, b + 1)); }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]!; }
  gauss(): number { const u = Math.max(1e-9, this.next()), v = this.next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  get state(): number { return this.s; }
}

export const q100 = (v: number): number => Math.round(v * 100);
export const q1000 = (v: number): number => Math.round(v * 1000);
