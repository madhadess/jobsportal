/**
 * Otomatik pilot girdisi: gerçek oyuncu gibi yalnızca istemciye gelen (gecikmeli, enterpolasyonlu) görüntüyü
 * kullanarak girdi üretir. Çok istemcili ağ testleri, görsel testler ve oyun içi çekimlerde (fragman) kullanılır.
 */
import { BallState, Btn, PFlag, Phase, CHARACTERS, getCharacter, wrapAngle, type SnapPlayer } from '@yt/shared';
import type { GameSession, InputSample, InputSource } from './session';

export class AutoPilotInput implements InputSource {
  session!: GameSession;
  private throwHold = 0;
  private holdTarget = 0;
  private catchArmed = new Set<number>();
  private strafe = 1;
  private strafeT = 0;
  private abilityT = 0;
  private rnd: () => number;
  stats = { throws: 0, catchPresses: 0, abilities: 0, dodges: 0 };
  constructor(seed: number) {
    let s = seed >>> 0 || 1;
    this.rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  }

  sample(): InputSample {
    const out: InputSample = { mx: 0, mz: 0, yaw: 0, pitch: 0, buttons: 0, target: -1 };
    const v = this.session?.view();
    if (!v || v.you < 0 || !v.local) return out;
    const me = v.local;
    out.yaw = me.yaw;
    if (!(me.flags & PFlag.Alive) || v.latest.phase !== Phase.Playing) return out;
    const myTeam = this.session.welcome!.players[v.you]!.team;
    const ffa = this.session.welcome!.kind === 'ffa';
    const enemies = v.players.filter((p) => p.idx !== v.you && (p.flags & PFlag.Alive) && !(p.flags & PFlag.Hidden) && (ffa || this.session.welcome!.players[p.idx]!.team !== myTeam));
    const target = nearest(me, enemies);
    const holding = me.heldBall >= 0;
    // Gelen tehdit: bize doğru gelen canlı rakip topu → yakala/kaç
    for (const b of v.balls) {
      if (b.state !== BallState.Live || b.team === myTeam) continue;
      const dx = me.pos.x - b.pos.x, dz = me.pos.z - b.pos.z;
      const dist = Math.hypot(dx, dz);
      const sp = Math.hypot(b.vel.x, b.vel.z);
      if (sp < 5 || dist > 14) continue;
      const toward = (b.vel.x * dx + b.vel.z * dz) / (sp * dist + 1e-6);
      if (toward < 0.85 || this.catchArmed.has(b.id)) continue;
      this.catchArmed.add(b.id);
      const tti = dist / sp;
      if (!holding && this.rnd() < 0.55 && tti < 0.5) { out.buttons |= Btn.Catch; this.stats.catchPresses++; }
      else if (this.rnd() < 0.4) { out.buttons |= Btn.Dodge; out.mx = -dz / dist; out.mz = dx / dist; this.stats.dodges++; return out; }
    }
    if (this.catchArmed.size > 64) this.catchArmed.clear();
    if (target) {
      const dx = target.pos.x - me.pos.x, dz = target.pos.z - me.pos.z;
      out.yaw = Math.atan2(dx, dz) + (this.rnd() - 0.5) * 0.06;
      const d = Math.hypot(dx, dz);
      out.pitch = Math.min(0.35, d * 0.012);
    }
    if (holding) {
      if (this.holdTarget === 0) this.holdTarget = 2 + Math.floor(this.rnd() * 50);
      if (this.throwHold < this.holdTarget) { out.buttons |= Btn.Throw; this.throwHold++; }
      else { this.throwHold = 0; this.holdTarget = 0; this.stats.throws++; }
      if (--this.strafeT <= 0) { this.strafe = this.rnd() < 0.5 ? -1 : 1; this.strafeT = 30 + Math.floor(this.rnd() * 60); }
      out.mx = this.strafe * Math.cos(out.yaw); out.mz = -this.strafe * Math.sin(out.yaw);
    } else {
      this.throwHold = 0;
      // En yakın serbest top (kendi yarısında)
      let best: { x: number; z: number } | null = null, bd = 1e9;
      for (const b of v.balls) {
        if (b.state !== BallState.Loose) continue;
        if (!ffa && (myTeam === 0 ? b.pos.z > 0.8 : b.pos.z < -0.8)) continue;
        const d = Math.hypot(b.pos.x - me.pos.x, b.pos.z - me.pos.z);
        if (d < bd) { bd = d; best = b.pos; }
      }
      if (best) {
        const dx = best.x - me.pos.x, dz = best.z - me.pos.z, l = Math.hypot(dx, dz) || 1;
        out.mx = dx / l; out.mz = dz / l;
        if (l > 6) out.buttons |= Btn.Sprint;
      } else if (target) {
        if (--this.strafeT <= 0) { this.strafe = this.rnd() < 0.5 ? -1 : 1; this.strafeT = 30 + Math.floor(this.rnd() * 60); }
        out.mx = this.strafe * 0.8;
        out.mz = ffa ? 0 : (myTeam === 0 ? -1 : 1) * (Math.abs(me.pos.z) < 3 ? 0.6 : -0.2);
      }
    }
    // Orta çizgi
    if (!ffa) { const nz = me.pos.z + out.mz * 0.5; if ((myTeam === 0 && nz > -0.3) || (myTeam === 1 && nz < 0.3)) out.mz = myTeam === 0 ? -0.5 : 0.5; }
    // Yetenekler: hazır olanı arada bir kullan
    if (++this.abilityT > 90 && target) {
      this.abilityT = 0;
      const slot = Math.floor(this.rnd() * 3);
      if (me.cds[slot] === 0) { out.buttons |= [Btn.Ab1, Btn.Ab2, Btn.Ab3][slot]!; this.stats.abilities++; }
      else if (me.ult >= 100) { out.buttons |= Btn.Ult; this.stats.abilities++; }
    }
    if (this.rnd() < 0.004) out.buttons |= Btn.Jump;
    return out;
  }
}

function nearest(me: SnapPlayer, list: SnapPlayer[]): SnapPlayer | null {
  let b: SnapPlayer | null = null, bd = 1e9;
  for (const p of list) { const d = Math.hypot(p.pos.x - me.pos.x, p.pos.z - me.pos.z); if (d < bd) { bd = d; b = p; } }
  return b;
}

export const randomCharacter = (i: number): string => CHARACTERS[i % CHARACTERS.length]!.id;
void getCharacter; void wrapAngle;
