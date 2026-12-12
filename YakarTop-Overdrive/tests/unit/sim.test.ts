import { describe, it, expect, beforeAll } from 'vitest';
import { MatchSim, giveBall, doThrow } from '@yt/game-engine/sim';
import { initPhysics } from '@yt/physics';
import {
  Btn, BallState, Phase, rulesFor, emptyInput, encodeSnapshot, decodeSnapshot, encodeInput, decodeInput, computeMmrDelta, rankFromMmr,
  buildArenaLayout, COMPETITIVE_ARENAS, CHARACTERS, TEAM_SIZES, Action, type PlayerInfo, type InputFrame, type SimEvent,
} from '@yt/shared';

beforeAll(async () => { await initPhysics(); });

async function duel(opts: { chars?: [string, string]; teamSize?: 1 | 2; extra?: PlayerInfo[] } = {}) {
  const chars = opts.chars ?? ['rai', 'kaen'];
  const players: PlayerInfo[] = [
    { idx: 0, name: 'A', team: 0, characterId: chars[0], isBot: false, connected: true },
    { idx: 1, name: 'B', team: 1, characterId: chars[1], isBot: false, connected: true },
    ...(opts.extra ?? []),
  ];
  const sim = await MatchSim.create({
    matchId: 't', arenaId: 'overdrive_stadium', teamSize: opts.teamSize ?? 1, kind: 'custom', seed: 5, players,
    rules: rulesFor('custom', opts.teamSize ?? 1, { introSec: 0, countdownSec: 0 }),
  });
  sim.startMatch();
  // Topları uzağa koy ki otomatik alma testleri bozmasın
  for (const b of sim.balls) { b.body.setTranslation({ x: 0, y: -40, z: 0 }, true); b.respawnT = 99999; b.state = BallState.Dead; b.pos = { x: 0, y: -40, z: 0 }; }
  return sim;
}

function place(sim: MatchSim, idx: number, x: number, z: number, yaw: number) {
  const p = sim.players[idx]!;
  p.ms.pos = { x, y: 0.02, z }; p.ms.vel = { x: 0, y: 0, z: 0 }; p.ms.yaw = yaw;
  p.collider.setTranslation({ x, y: 0.92, z });
  p.input = { ...emptyInput(p.input.seq), yaw };
}

let seq = 100;
function input(sim: MatchSim, idx: number, buttons: number, yaw: number, pitch = 0, extra: Partial<InputFrame> = {}) {
  sim.pushInput(idx, { seq: ++seq, tick: sim.tick + 1, mx: 0, mz: 0, yaw, pitch, buttons, target: -1, ...extra });
}

function stepCollect(sim: MatchSim, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) { sim.step(); out.push(...sim.events); sim.events = []; }
  return out;
}

function armBall(sim: MatchSim, idx: number) {
  const b = sim.balls[0]!;
  b.respawnT = 0; b.body.setEnabled(true);
  giveBall(sim, sim.players[idx]!, b);
  return b;
}

describe('Arena yerleşimleri', () => {
  it('her arena ve takım büyüklüğü için geçerli yerleşim üretir', () => {
    for (const a of COMPETITIVE_ARENAS) for (const ts of TEAM_SIZES) {
      const L = buildArenaLayout(a, ts);
      expect(L.spawns[0].length).toBe(ts);
      expect(L.spawns[1].length).toBe(ts);
      expect(L.ballSpawns.length).toBe([0, 3, 4, 5, 6, 7][ts]);
      expect(L.boxes.length).toBeGreaterThan(5);
      // Takım doğma noktaları kendi yarısında
      for (const s of L.spawns[0]) expect(s.z).toBeLessThan(0);
      for (const s of L.spawns[1]) expect(s.z).toBeGreaterThan(0);
    }
  });
  it('arena boyutu takım büyüklüğüyle büyür', () => {
    const a = buildArenaLayout('neon_tokyo', 1), b = buildArenaLayout('neon_tokyo', 5);
    expect(b.halfX * b.depth).toBeGreaterThan(a.halfX * a.depth * 3);
  });
});

describe('Karakter verileri', () => {
  it('12 karakter, her biri 1 pasif + 4 yetenek (3 aktif + ultimate)', () => {
    expect(CHARACTERS.length).toBe(12);
    for (const c of CHARACTERS) {
      expect(c.passive.name.length).toBeGreaterThan(2);
      expect(c.abilities.map((a) => a.slot)).toEqual([0, 1, 2, 3]);
      for (const a of c.abilities) {
        expect(a.effects.length).toBeGreaterThan(0);
        expect(a.counters.length).toBeGreaterThan(5);
        if (a.slot < 3) expect(a.cooldownSec).toBeGreaterThan(0);
      }
    }
    // Animasyon stilleri karakterler arasında farklı
    expect(new Set(CHARACTERS.map((c) => c.anim.throw)).size).toBe(12);
    expect(new Set(CHARACTERS.map((c) => c.anim.victory)).size).toBe(12);
  });
});

describe('Atış ve yakalama', () => {
  it('normal atış rakibe isabet eder ve hasar verir', async () => {
    const sim = await duel();
    place(sim, 0, 0, -5, 0); place(sim, 1, 0, 5, Math.PI);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02);
    const ev = stepCollect(sim, 40);
    expect(ev.some((e) => e.t === 'throw')).toBe(true);
    const hit = ev.find((e) => e.t === 'hit');
    expect(hit).toBeTruthy();
    expect(sim.players[1]!.hp).toBeLessThan(100);
    expect(sim.players[1]!.hp).toBeGreaterThan(70);
  });

  it('zamanında basılan yakalama topu yakalar; erken basış (pencere içinde) mükemmel sayılır', async () => {
    const sim = await duel();
    place(sim, 0, 0, -5, 0); place(sim, 1, 0, 5, Math.PI);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02); stepCollect(sim, 1);
    // ~10 m / 28 m/s ≈ 21 tick. 16. tick'te yakala
    const evs: SimEvent[] = [];
    for (let i = 0; i < 40; i++) {
      if (i === 15) input(sim, 1, Btn.Catch, Math.PI);
      else if (i === 16) input(sim, 1, 0, Math.PI);
      evs.push(...stepCollect(sim, 1));
    }
    const c = evs.find((e) => e.t === 'catch');
    expect(c, JSON.stringify(evs.map((e) => e.t))).toBeTruthy();
    expect(sim.players[1]!.hp).toBe(100);
    expect(sim.players[1]!.heldBall).toBeGreaterThan(0);
    expect((c as { perfect: boolean }).perfect).toBe(true);
    expect(sim.players[1]!.counterT).toBeGreaterThan(0);
  });

  it('çok geç yakalama denemesi isabet olarak sayılır', async () => {
    const sim = await duel();
    place(sim, 0, 0, -5, 0); place(sim, 1, 0, 5, Math.PI);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02);
    const evs = stepCollect(sim, 40);
    expect(evs.some((e) => e.t === 'hit')).toBe(true);
    expect(evs.some((e) => e.t === 'catch')).toBe(false);
  });

  it('şarjlı atış normalden daha hızlı ve daha güçlüdür', async () => {
    const sim = await duel();
    place(sim, 0, 0, -6, 0); place(sim, 1, 0, 6, Math.PI);
    const b = armBall(sim, 0);
    for (let i = 0; i < 70; i++) { input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1); }
    input(sim, 0, 0, 0, 0.02); stepCollect(sim, 1);
    const spd = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
    expect(spd).toBeGreaterThan(38);
    const evs = stepCollect(sim, 40);
    const hit = evs.find((e) => e.t === 'hit') as { dmg: number } | undefined;
    expect(hit && hit.dmg).toBeGreaterThan(25);
  });

  it('yüksek hızlı top duvarın içinden geçmez (CCD)', async () => {
    const sim = await duel();
    const b = sim.balls[0]!;
    b.respawnT = 0; b.body.setEnabled(true); b.state = BallState.Loose;
    const L = sim.layout;
    // Arka duvara doğru 150 m/s
    b.body.setTranslation({ x: 0, y: 2, z: L.depth - 4 }, true);
    b.body.setLinvel({ x: 0, y: 0, z: 150 }, true);
    b.body.setGravityScale(0, true);
    for (let i = 0; i < 30; i++) { sim.step(); sim.events = []; }
    const t = b.body.translation();
    expect(t.z).toBeLessThan(L.depth);
  });

  it('yüksek hızlı top oyuncunun içinden geçmez (süpürülmüş test)', async () => {
    const sim = await duel();
    place(sim, 0, 0, -8, 0); place(sim, 1, 0, 6, Math.PI);
    const b = armBall(sim, 0);
    doThrow(sim, sim.players[0]!, { power: 1, speed: 140, mod: { speedMul: 1 } });
    const evs = stepCollect(sim, 20);
    expect(evs.some((e) => e.t === 'hit' && e.p === 1)).toBe(true);
    void b;
  });

  it('aynı anda iki oyuncu yakalamaya çalışırsa yalnızca biri (en yakın) kazanır', async () => {
    const sim = await duel({ teamSize: 2, extra: [
      { idx: 2, name: 'C', team: 0, characterId: 'yuki', isBot: false, connected: true },
      { idx: 3, name: 'D', team: 1, characterId: 'goran', isBot: false, connected: true },
    ] });
    place(sim, 0, 0, -6, 0); place(sim, 1, -0.3, 5, Math.PI); place(sim, 3, 0.35, 5.1, Math.PI); place(sim, 2, 5, -6, 0);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02); stepCollect(sim, 1);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 40; i++) {
      if (i === 14) { input(sim, 1, Btn.Catch, Math.PI); input(sim, 3, Btn.Catch, Math.PI); }
      else if (i === 15) { input(sim, 1, 0, Math.PI); input(sim, 3, 0, Math.PI); }
      evs.push(...stepCollect(sim, 1));
    }
    const catches = evs.filter((e) => e.t === 'catch');
    expect(catches.length).toBe(1);
    const holders = [1, 3].filter((i) => sim.players[i]!.heldBall >= 0);
    expect(holders.length).toBe(1);
  });

  it('dodge roll dokunulmazlık karesinde top isabet etmez', async () => {
    const sim = await duel();
    place(sim, 0, 0, -5, 0); place(sim, 1, 0, 5, Math.PI);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 40; i++) {
      if (i === 14) input(sim, 1, Btn.Dodge, Math.PI, 0, { mx: 0, mz: 0 });
      else input(sim, 1, 0, Math.PI);
      evs.push(...stepCollect(sim, 1));
    }
    expect(evs.some((e) => e.t === 'dodge')).toBe(true);
    expect(sim.players[1]!.hp).toBe(100);
  });

  it('pas takım arkadaşına ulaşır ve otomatik yakalanır', async () => {
    const sim = await duel({ teamSize: 2, extra: [
      { idx: 2, name: 'C', team: 0, characterId: 'akari', isBot: false, connected: true },
      { idx: 3, name: 'D', team: 1, characterId: 'goran', isBot: false, connected: true },
    ] });
    place(sim, 0, -4, -6, 0); place(sim, 2, 4, -6, 0); place(sim, 1, 0, 8, Math.PI); place(sim, 3, 3, 8, Math.PI);
    armBall(sim, 0);
    input(sim, 0, Btn.Pass, Math.PI / 2, 0, { target: 2 });
    const evs = stepCollect(sim, 1);
    input(sim, 0, 0, Math.PI / 2);
    evs.push(...stepCollect(sim, 60));
    expect(evs.some((e) => e.t === 'pass')).toBe(true);
    expect(sim.players[2]!.heldBall).toBeGreaterThan(0);
  });
});

describe('Yetenekler (sunucu doğrulaması)', () => {
  it('bekleme süresi ve enerji sunucuda zorlanır', async () => {
    const sim = await duel({ chars: ['rai', 'kaen'] });
    place(sim, 0, 0, -5, 0); place(sim, 1, 0, 5, Math.PI);
    const p = sim.players[0]!;
    p.energy = 100;
    input(sim, 0, Btn.Ab1, 0); stepCollect(sim, 1);
    input(sim, 0, 0, 0); stepCollect(sim, 20);
    expect(p.cds[0]).toBeGreaterThan(0);
    const e1 = p.energy;
    // Bekleme süresi dolmadan tekrar dene: reddedilmeli
    input(sim, 0, Btn.Ab1, 0); const ev = stepCollect(sim, 1);
    expect(ev.filter((e) => e.t === 'cast').length).toBe(0);
    expect(p.energy).toBeGreaterThanOrEqual(e1);
    // Ultimate dolu değilken kullanılamaz
    input(sim, 0, Btn.Ult, 0); const ev2 = stepCollect(sim, 2);
    expect(ev2.filter((e) => e.t === 'cast').length).toBe(0);
  });

  it('Ice Wall topları engeller ve hasarla kırılır', async () => {
    const sim = await duel({ chars: ['rai', 'yuki'] });
    place(sim, 0, 0, -6, 0); place(sim, 1, 0, 8, Math.PI);
    const yuki = sim.players[1]!; yuki.energy = 100;
    input(sim, 1, Btn.Ab2, Math.PI, -0.3); stepCollect(sim, 1);
    input(sim, 1, 0, Math.PI, -0.3); stepCollect(sim, 30);
    expect(sim.walls.length).toBe(1);
    armBall(sim, 0);
    input(sim, 0, Btn.Throw, 0, 0.02); stepCollect(sim, 1);
    input(sim, 0, 0, 0, 0.02);
    stepCollect(sim, 40);
    expect(yuki.hp).toBe(100);
    expect(sim.walls[0]?.hp ?? 0).toBeLessThan(60);
  });
});

describe('Maç kuralları', () => {
  it('BO5: üç tur kazanan maçı kazanır; sonuç sunucuda hesaplanır', async () => {
    const sim = await duel();
    for (let r = 0; r < 3; r++) {
      // B oyuncusunu ele
      const p = sim.players[1]!;
      p.hp = 1;
      armBall(sim, 0);
      place(sim, 0, 0, -4, 0); place(sim, 1, 0, 4, Math.PI);
      input(sim, 0, Btn.Throw, 0, 0.03); stepCollect(sim, 1); input(sim, 0, 0, 0, 0.03);
      stepCollect(sim, 60);
      expect(sim.score[0]).toBe(r + 1);
      if (r < 2) { for (let i = 0; i < 400 && sim.phase !== Phase.Playing; i++) stepCollect(sim, 1); for (const b of sim.balls) { b.body.setTranslation({ x: 0, y: -40, z: 0 }, true); b.respawnT = 99999; b.state = BallState.Dead; } }
    }
    expect(sim.phase).toBe(Phase.MatchEnd);
    const res = sim.result()!;
    expect(res.winner).toBe(0);
    expect(res.score).toEqual([3, 0]);
    expect(res.players.find((x) => x.idx === 0)!.stats.eliminations).toBe(3);
  });

  it('süre dolunca hayatta kalan/can karşılaştırması, eşitlikte ani ölüm', async () => {
    const sim = await duel();
    sim.players[0]!.hp = 80; sim.players[1]!.hp = 80;
    sim.phaseTicks = 1;
    const ev = stepCollect(sim, 2);
    expect(ev.some((e) => e.t === 'sudden_death')).toBe(true);
    expect(sim.suddenDeath).toBe(true);
    sim.players[1]!.hp = 50; sim.phaseTicks = 1;
    const ev2 = stepCollect(sim, 2);
    const re = ev2.find((e) => e.t === 'round_end') as { win: number } | undefined;
    expect(re?.win).toBe(0);
  });

  it('istemci girdisi doğrulanır (geçersiz değerler reddedilir/sınırlanır)', () => {
    expect(decodeInput([1, 2, 'x', 0, 0, 0, 0, 0])).toBeNull();
    expect(decodeInput([1, 2, 3])).toBeNull();
    const i = decodeInput([5, 10, 127, 127, 0, 99999, 0xffffff, 99])!;
    expect(Math.hypot(i.mx, i.mz)).toBeLessThanOrEqual(1.0001);
    expect(i.pitch).toBeLessThanOrEqual(1.45);
    expect(i.buttons).toBeLessThanOrEqual(0xfff);
    const enc = encodeInput({ seq: 3, tick: 9, mx: 0.5, mz: -0.5, yaw: 1.234, pitch: -0.3, buttons: Btn.Throw | Btn.Jump, target: 2 });
    const dec = decodeInput(enc)!;
    expect(dec.buttons).toBe(Btn.Throw | Btn.Jump);
    expect(dec.yaw).toBeCloseTo(1.234, 3);
  });
});

describe('Protokol ve sıralama', () => {
  it('anlık görüntü kodlama/çözme gidiş-dönüş', async () => {
    const sim = await duel();
    stepCollect(sim, 5);
    const s = sim.snapshot([{ t: 'round_start', r: 1 }]);
    const d = decodeSnapshot(JSON.parse(JSON.stringify(encodeSnapshot(s))));
    expect(d.tick).toBe(s.tick);
    expect(d.players.length).toBe(2);
    expect(d.players[1]!.pos.z).toBeCloseTo(s.players[1]!.pos.z, 1);
    expect(d.players[0]!.ack).toBe(s.players[0]!.ack);
    expect(d.events[0]).toEqual({ t: 'round_start', r: 1 });
    expect(d.score).toEqual(s.score);
  });
  it('MMR: favori kazanırsa az, sürpriz kazanan çok puan alır; rütbeler doğru', () => {
    const fav = computeMmrDelta({ playerMmr: 1500, teamAvg: 1500, enemyAvg: 1300, won: true, gamesPlayed: 50, perfRank01: 0.5, roundDiff: 1 });
    const und = computeMmrDelta({ playerMmr: 1300, teamAvg: 1300, enemyAvg: 1500, won: true, gamesPlayed: 50, perfRank01: 0.5, roundDiff: 1 });
    expect(und).toBeGreaterThan(fav);
    expect(fav).toBeGreaterThan(0);
    expect(rankFromMmr(900).name).toBe('Bronze');
    expect(rankFromMmr(2300).name).toBe('OVERDRIVE LEGEND');
    expect(rankFromMmr(1650).name).toBe('Diamond');
  });
});

void Action;
