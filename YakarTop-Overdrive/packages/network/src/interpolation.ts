import { lerp, wrapAngle, type Snapshot, type SnapPlayer, type SnapBall, type Vec3 } from '@yt/shared';

const lerpV = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
const lerpAngle = (a: number, b: number, t: number) => a + wrapAngle(b - a) * t;

export interface InterpolatedView {
  tick: number;            // kesirli görüntü tick'i
  base: Snapshot;          // ayrık alanlar için (eski olan)
  players: SnapPlayer[];
  balls: SnapBall[];
}

/** Anlık görüntü arabelleği ve zaman tabanlı enterpolasyon. */
export class SnapshotBuffer {
  private snaps: Snapshot[] = [];
  latest: Snapshot | null = null;

  push(s: Snapshot): void {
    if (this.latest && s.tick <= this.latest.tick) {
      // Sıra dışı (TCP'de olmaz ama yeniden bağlanmada olabilir)
      if (this.snaps.some((x) => x.tick === s.tick)) return;
      this.snaps.push(s); this.snaps.sort((a, b) => a.tick - b.tick);
    } else { this.snaps.push(s); this.latest = s; }
    while (this.snaps.length > 2 && this.snaps[0]!.tick < this.latest.tick - 180) this.snaps.shift();
  }

  clear(): void { this.snaps = []; this.latest = null; }
  get size(): number { return this.snaps.length; }
  get newestTick(): number { return this.latest?.tick ?? 0; }

  /** renderTick anındaki görünüm. Arabellek ilerisindeyse en fazla maxExtrap tick ileri tahmin edilir. */
  sample(renderTick: number, maxExtrap = 6): InterpolatedView | null {
    const s = this.snaps;
    if (!s.length) return null;
    if (renderTick <= s[0]!.tick) return { tick: renderTick, base: s[0]!, players: s[0]!.players, balls: s[0]!.balls };
    for (let i = s.length - 1; i >= 0; i--) {
      const a = s[i]!;
      if (a.tick <= renderTick) {
        const b = s[i + 1];
        if (b) {
          const t = (renderTick - a.tick) / (b.tick - a.tick);
          return { tick: renderTick, base: a, players: interpPlayers(a, b, t), balls: interpBalls(a, b, t) };
        }
        // Ekstrapolasyon (sınırlı)
        const dtTicks = Math.min(maxExtrap, renderTick - a.tick);
        const dt = dtTicks / 60;
        return {
          tick: renderTick, base: a,
          players: a.players.map((p) => ({ ...p, pos: { x: p.pos.x + p.vel.x * dt, y: p.pos.y + Math.max(-1, p.vel.y * dt), z: p.pos.z + p.vel.z * dt } })),
          balls: a.balls.map((bl) => (bl.state === 2 || bl.state === 3 ? { ...bl, pos: { x: bl.pos.x + bl.vel.x * dt, y: bl.pos.y + bl.vel.y * dt, z: bl.pos.z + bl.vel.z * dt } } : bl)),
        };
      }
    }
    return null;
  }
}

function interpPlayers(a: Snapshot, b: Snapshot, t: number): SnapPlayer[] {
  return a.players.map((pa) => {
    const pb = b.players.find((x) => x.idx === pa.idx);
    if (!pb) return pa;
    // Işınlanma (yeniden doğma/blink) ise enterpolasyon yapma
    const jump = Math.hypot(pb.pos.x - pa.pos.x, pb.pos.y - pa.pos.y, pb.pos.z - pa.pos.z) > 4;
    const src = t < 0.5 ? pa : pb;
    return {
      ...src,
      pos: jump ? (t < 0.5 ? pa.pos : pb.pos) : lerpV(pa.pos, pb.pos, t),
      vel: lerpV(pa.vel, pb.vel, t),
      yaw: lerpAngle(pa.yaw, pb.yaw, t), pitch: lerp(pa.pitch, pb.pitch, t),
      hp: lerp(pa.hp, pb.hp, t), energy: lerp(pa.energy, pb.energy, t), ult: lerp(pa.ult, pb.ult, t),
      actionT: pa.action === pb.action ? lerp(pa.actionT, pb.actionT, t) : src.actionT,
      chargeT: lerp(pa.chargeT, pb.chargeT, t),
    };
  });
}

function interpBalls(a: Snapshot, b: Snapshot, t: number): SnapBall[] {
  const out: SnapBall[] = [];
  for (const ba of a.balls) {
    const bb = b.balls.find((x) => x.id === ba.id);
    if (!bb) { if (t < 0.5) out.push(ba); continue; }
    const jump = Math.hypot(bb.pos.x - ba.pos.x, bb.pos.y - ba.pos.y, bb.pos.z - ba.pos.z) > 6;
    out.push({ ...(t < 0.5 ? ba : bb), pos: jump ? (t < 0.5 ? ba.pos : bb.pos) : lerpV(ba.pos, bb.pos, t), vel: lerpV(ba.vel, bb.vel, t) });
  }
  for (const bb of b.balls) if (!a.balls.some((x) => x.id === bb.id) && t >= 0.5) out.push(bb);
  return out;
}
