import { ABILITY_MAP, BallState, Element, PFlag, ThrowKind, Action, type SimEvent, type SnapPlayer, type SnapBall, type ArenaId } from '@yt/shared';
import type { AudioEngine, Handle, V3 } from './engine';

const EL_NAME: Record<number, string> = {
  [Element.None]: 'none', [Element.Lightning]: 'lightning', [Element.Fire]: 'fire', [Element.Ice]: 'ice', [Element.Shadow]: 'shadow',
  [Element.Light]: 'light', [Element.Gravity]: 'gravity', [Element.Wind]: 'wind', [Element.Time]: 'time', [Element.Tech]: 'tech',
  [Element.Spirit]: 'spirit', [Element.Blood]: 'blood', [Element.Water]: 'water',
};

export const ARENA_AUDIO: Record<ArenaId, { music: string; ambience: string; step: string }> = {
  neon_tokyo: { music: 'neon_tokyo', ambience: 'amb_rain_city', step: 'footstep' },
  sky_temple: { music: 'sky_temple', ambience: 'amb_wind_high', step: 'footstep' },
  volcanic_core: { music: 'volcanic_core', ambience: 'amb_lava_rumble', step: 'footstep_metal' },
  frozen_kingdom: { music: 'frozen_kingdom', ambience: 'amb_blizzard', step: 'footstep_snow' },
  overdrive_stadium: { music: 'overdrive_stadium', ambience: 'amb_crowd', step: 'footstep' },
  parkour_lab: { music: 'training', ambience: 'amb_lab_hum', step: 'footstep_metal' },
};

export interface GameAudioFrame {
  players: SnapPlayer[];
  balls: SnapBall[];
  you: number;
  listener: { pos: V3; fwd: V3 };
}

/**
 * Simülasyon olaylarını ve oyuncu durumlarını sese çevirir: atış, isabet, yakalama, hareket, yetenekler,
 * ayak sesleri (hız ve zemine göre), yaklaşan top ıslığı, şarj sesi, seslendirme ve maç akışı.
 */
export class GameAudio {
  private chars = new Map<number, string>();
  private names = new Map<number, string>();
  private teams = new Map<number, number>();
  private lastPos = new Map<number, V3>();
  private stepAcc = new Map<number, number>();
  private charge: Handle | null = null;
  private flyby = new Map<number, number>();
  private arena: ArenaId = 'neon_tokyo';
  private you = -1;
  private players: SnapPlayer[] = [];

  constructor(readonly engine: AudioEngine) {}

  setup(arena: ArenaId, roster: { idx: number; characterId: string; name: string; team: number }[], you: number): void {
    this.arena = arena;
    this.you = you;
    this.chars.clear(); this.names.clear(); this.teams.clear();
    for (const r of roster) { this.chars.set(r.idx, r.characterId); this.names.set(r.idx, r.name); this.teams.set(r.idx, r.team); }
    const A = ARENA_AUDIO[arena];
    void this.engine.playMusic(A.music, 2.5);
    void this.engine.playAmbience(A.ambience, 3);
    void this.engine.preloadAll(['sfx']);
  }

  stop(): void {
    this.charge?.stop(0.1); this.charge = null;
    void this.engine.playAmbience(null, 1.5);
  }

  private pos(i: number): V3 | null {
    const p = this.players.find((q) => q.idx === i);
    return p ? { x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z } : null;
  }

  /** Yerel oyuncunun sesleri dinleyiciye "yapışık" çalınır (uzamsal değil) */
  private at(i: number): V3 | null { return i === this.you ? null : this.pos(i); }

  event(e: SimEvent): void {
    const E = this.engine;
    switch (e.t) {
      case 'throw': {
        const heavy = e.k === ThrowKind.Charged || e.k === ThrowKind.Counter || e.pw > 0.85;
        E.play(e.k === ThrowKind.Curve ? 'throw_curve' : heavy ? 'throw_heavy' : 'throw_light', { pos: this.at(e.p) });
        if (e.el !== Element.None && e.k === ThrowKind.Ability) E.play(`cast_${EL_NAME[e.el]}`, { pos: this.at(e.p), volume: 0.6 });
        if (e.p === this.you) { this.charge?.stop(0.06); this.charge = null; }
        break;
      }
      case 'pass': E.play('pass', { pos: this.at(e.p) }); break;
      case 'pickup': E.play('pickup', { pos: this.at(e.p), volume: 0.8 }); break;
      case 'hit': {
        E.play(e.heavy ? 'hit_heavy' : 'hit_light', { pos: e.p === this.you ? null : e.pos, volume: e.p === this.you || e.by === this.you ? 1.1 : 0.9 });
        if (e.el !== Element.None) E.play(`impact_${EL_NAME[e.el]}`, { pos: e.pos, volume: 0.55 });
        break;
      }
      case 'catch':
        E.play(e.perfect ? 'perfect_catch' : 'catch', { pos: e.p === this.you ? null : e.pos });
        break;
      case 'parry': E.play('parry', { pos: e.pos }); break;
      case 'steal': E.play('steal', { pos: this.at(e.p) }); break;
      case 'shield': E.play('hit_shield', { pos: e.pos }); break;
      case 'bounce': if (e.spd > 3) E.play(e.wall ? 'bounce_wall' : 'bounce_floor', { pos: e.pos, volume: Math.min(1, 0.35 + e.spd / 30) }); break;
      case 'clash': E.play('clash', { pos: e.pos }); break;
      case 'explode': E.play(e.el !== Element.None ? `impact_${EL_NAME[e.el]}` : 'explode', { pos: e.pos, ref: 6 }); if (e.el !== Element.None) E.play('explode', { pos: e.pos, volume: 0.5 }); break;
      case 'chain': E.play('chain', { pos: e.to }); break;
      case 'blink': E.play('blink', { pos: e.p === this.you ? null : e.to }); break;
      case 'checkpoint': E.play('checkpoint'); break;
      case 'target': E.play('target_hit'); break;
      case 'parkour_done': E.play('parkour_done'); E.stinger('victory', 0.3); break;
      case 'dodge': E.play('dodge', { pos: this.at(e.p) }); break;
      case 'move': {
        const m = { dash: 'dash', airdash: 'dash', roll: 'roll', slide: 'slide', jump: 'jump', doublejump: 'air_jump', walljump: 'wall_jump', land: 'land' }[e.m];
        if (m) E.play(m, { pos: this.at(e.p), volume: e.p === this.you ? 0.8 : 0.9 });
        break;
      }
      case 'cast': {
        const ab = ABILITY_MAP[e.ab]?.ability;
        const el = EL_NAME[ab?.element ?? Element.None] ?? 'none';
        if (e.phase === 'start') {
          if (e.slot === 3) { E.play('ultimate_start', { pos: this.at(e.p), ref: 8 }); E.duckFor(1.6, 0.4); }
          else E.play(`cast_${el}`, { pos: this.at(e.p) });
        } else if (e.phase === 'fire') {
          E.play(e.slot === 3 ? 'ultimate_impact' : `impact_${el}`, { pos: this.at(e.p), ref: e.slot === 3 ? 10 : 4, volume: e.slot === 3 ? 1 : 0.8 });
        }
        break;
      }
      case 'zone': if (e.on) E.play('zone_on', { pos: e.pos, volume: 0.7 }); break;
      case 'heal': if (e.amt > 3) E.play('heal', { pos: this.at(e.p), volume: 0.7 }); break;
      case 'status':
        if (e.on && e.p === this.you) {
          const n = ({ 0: 'status_slow', 1: 'status_slow', 2: 'status_stun', 3: 'status_burn', 12: 'status_slow' } as Record<number, string>)[e.s as number];
          if (n) E.play(n, { volume: 0.7 });
        }
        break;
      case 'elim': {
        E.play('elim', { pos: e.p === this.you || e.by === this.you ? null : this.pos(e.p), ref: 8 });
        if (this.arena === 'overdrive_stadium') E.play('crowd_cheer', { volume: 0.6 });
        break;
      }
      case 'wall_break': E.play('wall_break', { pos: e.pos }); break;
      case 'round_start': E.play('round_start'); E.play('countdown_go', { volume: 0.7 }); break;
      case 'round_end': {
        const yt = this.teams.get(this.you);
        E.play('round_end');
        if (yt !== undefined && e.win >= 0) E.stinger(e.win === yt ? 'round_win' : 'round_lose', 0.3);
        if (this.arena === 'overdrive_stadium') E.play('crowd_cheer', { volume: 0.8 });
        break;
      }
      case 'sudden_death': E.play('sudden_death'); break;
      case 'zone_shrink': E.play('zone_shrink'); break;
      case 'match_end': {
        const yt = this.teams.get(this.you);
        void E.playMusic(null, 1.0);
        E.stinger(yt === undefined || yt === e.win || (e.win >= 100 && e.win - 100 === this.you) ? 'victory' : 'defeat', 0.0);
        break;
      }
      case 'counter_ready': if (e.p === this.you) E.play('counter_ready'); break;
      case 'feint': E.play('feint', { pos: this.at(e.p) }); break;
      case 'voice': {
        const cid = this.chars.get(e.p);
        if (cid) E.speak(cid, e.line, { pos: this.at(e.p), priority: e.line === 'ultimate' || e.line === 'victory' || e.line === 'defeat' ? 2 : 1, who: this.names.get(e.p) });
        break;
      }
    }
  }

  /** Her karede: dinleyici, ayak sesleri, şarj, yaklaşan top ıslığı. */
  frame(f: GameAudioFrame, dt: number): void {
    const E = this.engine;
    this.players = f.players;
    this.you = f.you;
    E.setListener(f.listener.pos, f.listener.fwd);
    const step = ARENA_AUDIO[this.arena].step;
    for (const p of f.players) {
      if (!(p.flags & PFlag.Alive)) continue;
      const grounded = !!(p.flags & PFlag.Grounded);
      const spd = Math.hypot(p.vel.x, p.vel.z);
      if (grounded && spd > 1.2 && p.action !== Action.Slide && p.action !== Action.Roll) {
        const rate = spd > 7 ? 3.4 : spd > 4 ? 2.6 : 1.8; // adım/sn
        const acc = (this.stepAcc.get(p.idx) ?? 0) + dt * rate;
        if (acc >= 1) {
          E.play(step, { pos: p.idx === this.you ? null : { x: p.pos.x, y: p.pos.y + 0.1, z: p.pos.z }, volume: p.idx === this.you ? 0.45 : 0.7, ref: 2.5, maxDist: 35, detune: 0.06 });
          this.stepAcc.set(p.idx, acc - 1);
        } else this.stepAcc.set(p.idx, acc);
      } else this.stepAcc.set(p.idx, 0.6);
      this.lastPos.set(p.idx, p.pos);
    }
    // yerel şarj sesi
    const me = f.players.find((p) => p.idx === f.you);
    if (me && me.chargeT > 6 && me.heldBall >= 0) {
      if (!this.charge || this.charge.ended) this.charge = E.play('charge', { volume: 0.55, detune: 0 });
    } else if (this.charge) { this.charge.stop(0.08); this.charge = null; }
    // yaklaşan top ıslığı: dinleyicinin 4 m yakınından hızla geçen canlı toplar
    const L = f.listener.pos;
    for (const b of f.balls) {
      if (b.state !== BallState.Live) continue;
      const v = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
      if (v < 14) continue;
      const dx = b.pos.x - L.x, dy = b.pos.y - L.y, dz = b.pos.z - L.z;
      const d = Math.hypot(dx, dy, dz);
      const closing = (dx * b.vel.x + dy * b.vel.y + dz * b.vel.z) < 0;
      const last = this.flyby.get(b.id) ?? 0;
      if (d < 5 && closing && performance.now() - last > 700) {
        this.flyby.set(b.id, performance.now());
        E.play('ball_flyby', { pos: { x: b.pos.x, y: b.pos.y, z: b.pos.z }, volume: Math.min(1, v / 30), ref: 2 });
      }
    }
  }
}
