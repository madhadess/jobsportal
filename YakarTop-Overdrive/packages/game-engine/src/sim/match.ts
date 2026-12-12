import {
  Action, BallState, Btn, DT, PHYS, Phase, Rng, StatusType, TICK_RATE, ULT, ENERGY, buildArenaLayout, emptyInput, emptyStats, getCharacter,
  secToTicks, pointInBox, lerp, clamp01, distXZ, type ArenaId, type ArenaLayout, type InputFrame, type MatchKind, type MatchResult, type MatchRules,
  type PlayerInfo, type SimEvent, type Snapshot, type SelfState, type TeamSize, type Vec3, type Highlight, PFlag,
} from '@yt/shared';
import { ArenaPhysics, initPhysics, type Rapier } from '@yt/physics';
import { computeMoveMods, isIFrame, newMoveState, stepMovement, startAction, type MoveEvent } from './movement';
import type { SimBall, SimClone, SimPlayer, SimWall, SimZone } from './state';
import { combatPreMove, handleBallEvents, ballPlayerInteractions, updateBalls, spawnBall, resetBallToSpawn, processPendingHits, dropHeldBall, applyDamage, updateHeldBalls } from './combat';
import { updateAbilities, updateZones, updateWalls, updateClones } from './abilities';
import { BotBrain } from './bots';

export interface MatchConfig {
  matchId: string;
  arenaId: ArenaId;
  teamSize: TeamSize;
  kind: MatchKind;
  rules: MatchRules;
  seed: number;
  players: PlayerInfo[];
}

/** Girdi açlığında oyuncunun bekletileceği en uzun süre (tick) ve ek girdi işlemeye başlanacak kuyruk eşiği */
const STARVE_HOLD_TICKS = 10;
const CATCHUP_QUEUE = 3;

export class MatchSim {
  readonly R: Rapier;
  readonly cfg: MatchConfig;
  readonly layout: ArenaLayout;
  readonly phys: ArenaPhysics;
  readonly rules: MatchRules;
  readonly rng: Rng;
  readonly eventQueue: InstanceType<Rapier['EventQueue']>;
  readonly numTeams: number;
  readonly ffa: boolean;
  tick = 0;
  phase: Phase = Phase.Warmup;
  phaseTicks = 0;
  round = 0;
  roundTick = 0;
  score: number[];
  suddenDeath = false;
  zoneActive = false;
  zoneHalfX: number;
  zoneMinZ: number;
  zoneMaxZ: number;
  players: SimPlayer[] = [];
  balls: SimBall[] = [];
  zones: SimZone[] = [];
  walls: SimWall[] = [];
  clones: SimClone[] = [];
  breakableHp = new Map<number, number>();
  broken: number[] = [];
  events: SimEvent[] = [];
  nextId = 1000;
  winner = -1;
  roundHistory: { winner: number; reason: string; ticks: number }[] = [];
  highlights: Highlight[] = [];
  startedAt = Date.now();
  endedAt = 0;
  bots = new Map<number, BotBrain>();
  tickTimeMs = 0;
  onTick?: (sim: MatchSim) => void;
  trainingMode: boolean;
  parkourMode: boolean;

  static async create(cfg: MatchConfig): Promise<MatchSim> {
    const R = await initPhysics();
    return new MatchSim(R, cfg);
  }

  constructor(R: Rapier, cfg: MatchConfig) {
    this.R = R;
    this.cfg = cfg;
    this.rules = cfg.rules;
    this.rng = new Rng(cfg.seed);
    this.ffa = cfg.kind === 'ffa';
    this.trainingMode = cfg.kind === 'training';
    this.parkourMode = cfg.kind === 'parkour';
    this.layout = buildArenaLayout(this.parkourMode ? 'parkour_lab' : cfg.arenaId, cfg.teamSize, this.parkourMode ? 3 : cfg.rules.ballsPerTeamSize[cfg.teamSize]);
    this.phys = new ArenaPhysics(R, this.layout, { barrier: cfg.rules.barrier && !this.ffa && !this.parkourMode, gravity: PHYS.ballGravity });
    this.eventQueue = new R.EventQueue(true);
    this.numTeams = this.ffa ? cfg.players.length : 2;
    this.score = new Array(this.numTeams).fill(0);
    this.zoneHalfX = this.layout.halfX;
    this.zoneMinZ = -this.layout.depth;
    this.zoneMaxZ = this.layout.depth;
    for (const b of this.layout.boxes) if (b.breakable) this.breakableHp.set(b.id, b.breakable.hp);

    cfg.players.forEach((info, i) => this.addPlayer({ ...info, idx: i, team: this.ffa ? i : info.team }));
    this.layout.ballSpawns.forEach((sp) => spawnBall(this, sp));
  }

  private addPlayer(info: PlayerInfo): SimPlayer {
    const char = getCharacter(info.characterId);
    const spawn = this.spawnPointFor(info.idx, info.team);
    const yaw = this.ffa ? Math.atan2(-spawn.x, -spawn.z) : info.team === 0 ? 0 : Math.PI;
    const collider = this.phys.createPlayerCollider(info.idx, spawn);
    const p: SimPlayer = {
      idx: info.idx, info, char, team: info.team, ms: newMoveState(spawn, yaw), collider,
      hp: this.rules.startHp, energy: 50, ult: 0, alive: true, heldBall: -1, holdT: 0, chargeT: 0, charging: false, catchCd: 0, catchStamp: -999,
      cds: [0, 0, 0, 0], castSlot: -1, castAim: { x: 0, y: 0, z: 0 }, castDir: { x: 0, y: 0, z: 1 }, castFired: false, pendingEffects: [],
      statuses: [], shield: 0, shieldT: 0, empower: null, passEmpower: null, counterT: 0, counterStanceT: 0, counterMod: null, staticCharge: 0,
      dashEndThrow: null, dashContact: null,
      input: { ...emptyInput(0), yaw }, inputQueue: [], starve: 0, stepsThisTick: 1, lastSeq: 0, lastInputTick: 0, history: [], lastDamagers: [], lastPasser: null,
      stats: emptyStats(), afkT: 0, wentAfk: false, pendingHits: [], rttTicks: 0, respawnT: 0, dodgedBalls: new Set(), roundDamage: 0,
      checkpoint: 0, parkourStart: 0, parkourTargets: 0,
    };
    this.players.push(p);
    if (info.isBot) this.bots.set(info.idx, new BotBrain(this, p, info.botLevel ?? 'normal', this.trainingMode));
    return p;
  }

  spawnPointFor(idx: number, team: number): Vec3 {
    if (this.parkourMode) return { ...this.layout.spawns[0][0]! };
    if (this.ffa) {
      const n = this.cfg.players.length;
      const a = (idx / n) * Math.PI * 2;
      return { x: Math.sin(a) * this.layout.halfX * 0.7, y: 0.05, z: Math.cos(a) * this.layout.depth * 0.7 };
    }
    const list = this.layout.spawns[team] ?? this.layout.spawns[0];
    const teamIdx = this.players.filter((p) => p.team === team && p.idx < idx).length + (this.players.find((p) => p.idx === idx) ? 0 : 0);
    const ofTeam = this.cfg.players.filter((p, i) => (this.ffa ? i : p.team) === team);
    const k = Math.max(0, ofTeam.findIndex((p) => p === this.cfg.players[idx]));
    return { ...(list[(k >= 0 ? k : teamIdx) % list.length] ?? list[0]!) };
  }

  emit(e: SimEvent): void { this.events.push(e); }
  newId(): number { return this.nextId++; }
  isEnemy(a: SimPlayer, team: number): boolean { return a.team !== team; }

  // ─────────────── Girdiler ───────────────
  pushInput(idx: number, input: InputFrame): void {
    const p = this.players[idx];
    if (!p || p.info.isBot) return;
    if (input.seq <= p.lastSeq) return;
    if (p.inputQueue.some((q) => q.seq === input.seq)) return;
    // AFK nedeniyle devralan yedek bot: oyuncu yeniden aktif girdi gönderirse kontrolü geri ver
    const sb = this.bots.get(idx);
    if (sb?.standIn && p.info.connected && (input.buttons !== 0 || Math.abs(input.mx) + Math.abs(input.mz) > 0.2)) { this.bots.delete(idx); p.afkT = 0; }
    p.inputQueue.push(input);
    p.inputQueue.sort((a, b) => a.seq - b.seq);
    if (p.inputQueue.length > 20) p.inputQueue.splice(0, p.inputQueue.length - 20);
  }

  setRtt(idx: number, rttMs: number): void {
    const p = this.players[idx];
    if (p) p.rttTicks = Math.min(secToTicks(this.rules.maxLagCompMs / 1000), Math.round((rttMs / 2 / 1000) * TICK_RATE));
  }

  setConnected(idx: number, connected: boolean): void {
    const p = this.players[idx];
    if (!p) return;
    p.info.connected = connected;
    if (!connected && !this.bots.has(idx)) this.bots.set(idx, new BotBrain(this, p, 'normal', false, true));
    if (connected && this.bots.get(idx)?.standIn) { this.bots.delete(idx); p.inputQueue = []; }
  }

  /**
   * Bu tick oyuncu için kaç girdi adımı işleneceğine karar verir ve ilkini tüketir.
   * - Kuyruk kısa süre boşsa (ağ titremesi / TCP yeniden iletimi) oyuncu bekletilir (0 adım): sunucu, istemcinin
   *   tahmin ettiği girdi dizisinden sapmaz; girdiler gelince kaldığı yerden işlenir.
   * - Uzun açlıkta son girdi tekrarlanır (eski davranış).
   * - Kuyruk birikmişse tick başına bir ek girdi işlenir (gecikme birikmesin, girdi düşürülmesin).
   */
  private planInputs(p: SimPlayer, playing: boolean): number {
    const bot = this.bots.get(p.idx);
    if (bot || p.info.isBot) { this.consumeInput(p); return 1; }
    if (p.inputQueue.length === 0) {
      p.starve++;
      if (playing && p.info.connected && p.starve <= STARVE_HOLD_TICKS) return 0;
      return 1; // önceki girdi tekrarlanır
    }
    p.starve = 0;
    const n = p.inputQueue.length > CATCHUP_QUEUE ? 2 : 1;
    this.consumeInput(p);
    return n;
  }

  private consumeInput(p: SimPlayer): void {
    const bot = this.bots.get(p.idx);
    if (bot) { p.input = bot.think(); return; }
    const next = p.inputQueue.shift();
    if (next) {
      // Hareket girdisindeki değişiklik AFK sayacını sıfırlar
      if (next.buttons !== p.input.buttons || Math.abs(next.mx - p.input.mx) > 0.1 || Math.abs(next.mz - p.input.mz) > 0.1 || Math.abs(next.yaw - p.input.yaw) > 0.05) p.afkT = 0;
      p.input = next; p.lastSeq = next.seq; p.lastInputTick = this.tick;
    }
  }

  // ─────────────── Maç akışı ───────────────
  startMatch(): void {
    this.round = 0;
    this.startedAt = Date.now();
    this.beginRound();
  }

  private setPhase(ph: Phase, sec: number): void {
    this.phase = ph;
    this.phaseTicks = secToTicks(sec);
  }

  private beginRound(): void {
    this.round++;
    this.roundTick = 0;
    this.suddenDeath = false;
    this.zoneActive = false;
    this.zoneHalfX = this.layout.halfX; this.zoneMinZ = -this.layout.depth; this.zoneMaxZ = this.layout.depth;
    // Alanları, duvarları, kopyaları temizle
    for (const w of this.walls) this.phys.removeWall(w.id);
    this.walls = []; this.zones = []; this.clones = [];
    for (const [id, hp] of [...this.breakableHp.keys()].map((k) => [k, this.layout.boxes.find((b) => b.id === k)!.breakable!.hp] as const)) {
      this.breakableHp.set(id, hp); this.phys.setBreakableEnabled(id, true);
    }
    this.broken = [];
    // Topları sıfırla (geçici topları kaldır)
    for (const b of [...this.balls]) {
      if (b.temp) { this.phys.removeBall(b.body, b.collider); this.balls.splice(this.balls.indexOf(b), 1); continue; }
      resetBallToSpawn(this, b);
    }
    for (const p of this.players) {
      const sp = this.spawnPointFor(p.idx, p.team);
      const yaw = this.ffa ? Math.atan2(-sp.x, -sp.z) : p.team === 0 ? 0 : Math.PI;
      const ult = p.ult;
      p.ms = newMoveState(sp, yaw);
      p.collider.setTranslation({ x: sp.x, y: sp.y + 0.9, z: sp.z });
      p.hp = this.rules.startHp; p.energy = 50; p.ult = ult; p.alive = true; p.heldBall = -1; p.holdT = 0; p.chargeT = 0; p.charging = false;
      p.catchCd = 0; p.cds = [0, 0, 0, 0]; p.castSlot = -1; p.pendingEffects = []; p.statuses = []; p.shield = 0; p.empower = null; p.passEmpower = null;
      p.counterT = 0; p.counterStanceT = 0; p.counterMod = null; p.dashEndThrow = null; p.dashContact = null; p.history = []; p.lastDamagers = [];
      p.pendingHits = []; p.roundDamage = 0; p.dodgedBalls.clear();
      p.input = { ...p.input, buttons: 0, mx: 0, mz: 0, yaw };
      startAction(p.ms, Action.Intro, 0);
    }
    if (this.round === 1 && this.rules.introSec > 0) this.setPhase(Phase.Intro, this.rules.introSec);
    else if (this.rules.countdownSec > 0) this.setPhase(Phase.Countdown, this.rules.countdownSec);
    else this.startPlaying();
    for (const b of this.bots.values()) b.onRoundStart();
  }

  private startPlaying(): void {
    this.setPhase(Phase.Playing, this.rules.roundTimeSec);
    for (const p of this.players) { if (p.ms.action === Action.Intro) { p.ms.action = Action.None; p.ms.actionDur = 0; } p.parkourStart = this.tick; }
    this.emit({ t: 'round_start', r: this.round });
  }

  private endRound(winner: number, reason: 'elimination' | 'time' | 'sudden_death' | 'forfeit'): void {
    if (winner >= 0) this.score[winner] = (this.score[winner] ?? 0) + 1;
    this.roundHistory.push({ winner, reason, ticks: this.roundTick });
    this.emit({ t: 'round_end', r: this.round, win: winner, reason });
    for (const p of this.players) {
      p.charging = false;
      if (p.alive && p.team === winner) { startAction(p.ms, Action.Victory, 0); if (this.rng.next() < 0.5) this.emit({ t: 'voice', p: p.idx, line: 'victory' }); }
    }
    const maxScore = Math.max(...this.score);
    if (maxScore >= this.rules.roundsToWin) {
      this.winner = this.score.indexOf(maxScore);
      this.setPhase(Phase.MatchEnd, 9999);
      this.endedAt = Date.now();
      this.emit({ t: 'match_end', win: this.winner });
      for (const p of this.players) {
        startAction(p.ms, p.team === this.winner ? Action.Victory : Action.None, 0);
        this.emit({ t: 'voice', p: p.idx, line: p.team === this.winner ? 'victory' : 'defeat' });
      }
    } else {
      this.setPhase(Phase.RoundEnd, this.rules.roundEndSec);
    }
  }

  forfeit(team: number): void {
    if (this.phase === Phase.MatchEnd) return;
    const other = this.ffa ? -1 : 1 - team;
    this.score[other] = this.rules.roundsToWin - 1;
    this.endRound(other, 'forfeit');
  }

  aliveByTeam(): number[] {
    const a = new Array(this.numTeams).fill(0);
    for (const p of this.players) if (p.alive) a[p.team]++;
    return a;
  }

  private checkRoundEnd(): void {
    if (this.phase !== Phase.Playing || this.trainingMode || this.parkourMode) return;
    const alive = this.aliveByTeam();
    const teamsAlive = alive.filter((n) => n > 0).length;
    if (teamsAlive <= 1) {
      const w = alive.findIndex((n) => n > 0);
      if (w >= 0) { this.endRound(w, this.suddenDeath ? 'sudden_death' : 'elimination'); return; }
      // Herkes aynı anda elendi: tur hasarına göre
      const dmg = new Array(this.numTeams).fill(0);
      for (const p of this.players) dmg[p.team] += p.roundDamage;
      this.endRound(dmg.indexOf(Math.max(...dmg)), 'elimination');
      return;
    }
    if (this.phaseTicks <= 0) {
      if (!this.suddenDeath) {
        // Süre doldu: hayatta kalan sayısı, sonra toplam can
        const best = Math.max(...alive);
        const top = alive.map((n, i) => (n === best ? i : -1)).filter((i) => i >= 0);
        if (top.length === 1) { this.endRound(top[0]!, 'time'); return; }
        const hp = new Array(this.numTeams).fill(0);
        for (const p of this.players) if (p.alive) hp[p.team] += p.hp;
        const bestHp = Math.max(...top.map((t) => hp[t]));
        const topHp = top.filter((t) => Math.abs(hp[t] - bestHp) < 0.5);
        if (topHp.length === 1) { this.endRound(topHp[0]!, 'time'); return; }
        this.suddenDeath = true;
        this.phaseTicks = secToTicks(this.rules.suddenDeathSec);
        this.emit({ t: 'sudden_death' });
      } else {
        const hp = new Array(this.numTeams).fill(0);
        const dmg = new Array(this.numTeams).fill(0);
        for (const p of this.players) { if (p.alive) hp[p.team] += p.hp; dmg[p.team] += p.roundDamage; }
        const bestHp = Math.max(...hp);
        const tops = hp.map((h, i) => (Math.abs(h - bestHp) < 0.5 ? i : -1)).filter((i) => i >= 0);
        const w = tops.length === 1 ? tops[0]! : tops.reduce((a, b) => (dmg[b] > dmg[a] ? b : a), tops[0]!);
        this.endRound(w, 'sudden_death');
      }
    }
  }

  private updateZoneShrink(): void {
    if (this.phase !== Phase.Playing || this.trainingMode || this.parkourMode) return;
    const total = secToTicks(this.rules.roundTimeSec);
    const frac = this.roundTick / total;
    let t = 0;
    if (this.suddenDeath) {
      const sdTotal = secToTicks(this.rules.suddenDeathSec);
      t = clamp01(1 - this.phaseTicks / sdTotal + 0.6);
    } else if (frac >= this.rules.shrinkStartFrac) {
      t = clamp01((frac - this.rules.shrinkStartFrac) / (this.rules.shrinkEndFrac - this.rules.shrinkStartFrac));
    }
    if (t > 0 && !this.zoneActive) { this.zoneActive = true; this.emit({ t: 'zone_shrink' }); }
    this.zoneHalfX = lerp(this.layout.halfX, Math.min(this.layout.halfX, this.rules.shrinkMinHalfX), t);
    this.zoneMinZ = lerp(-this.layout.depth, -Math.min(this.layout.depth, this.rules.shrinkMinDepth), t);
    this.zoneMaxZ = -this.zoneMinZ;
  }

  outsideZone(pos: Vec3): boolean {
    return this.zoneActive && (Math.abs(pos.x) > this.zoneHalfX || pos.z < this.zoneMinZ || pos.z > this.zoneMaxZ);
  }

  // ─────────────── Ana adım ───────────────
  step(): void {
    const t0 = performance.now();
    this.tick++;
    // Faz zamanlayıcıları
    if (this.phase !== Phase.Warmup && this.phase !== Phase.MatchEnd) this.phaseTicks--;
    if (this.phase === Phase.Intro && this.phaseTicks <= 0) this.setPhase(Phase.Countdown, this.rules.countdownSec);
    else if (this.phase === Phase.Countdown && this.phaseTicks <= 0) this.startPlaying();
    else if (this.phase === Phase.RoundEnd && this.phaseTicks <= 0) this.beginRound();
    const playing = this.phase === Phase.Playing;
    if (playing) this.roundTick++;

    // Girdiler
    for (const p of this.players) p.stepsThisTick = this.planInputs(p, playing);

    // Hareketli platformlar + fizik adımı (toplar, CCD)
    this.phys.updateMovers(this.tick * DT);
    for (const b of this.balls) b.prevPos = { ...b.pos };
    this.phys.world.step(this.eventQueue);
    handleBallEvents(this);

    // Savaş girdileri (atış, yakalama, pas, yetenekler)
    if (playing) for (const p of this.players) if (p.alive && p.stepsThisTick > 0) combatPreMove(this, p);
    if (playing) updateAbilities(this);

    // Oyuncu hareketi (paylaşılan deterministik hareket kodu)
    const locked = !playing;
    for (const p of this.players) {
      for (let k = 0; k < p.stepsThisTick; k++) {
        if (k > 0) {
          // birikmiş ek girdi: aynı tick içinde ikinci adım
          this.consumeInput(p);
          if (playing && p.alive) combatPreMove(this, p);
        }
        const mods = computeMoveMods({ statuses: p.statuses, characterId: p.char.id, charging: p.charging, action: p.ms.action, castSlot: p.castSlot, alive: p.alive }, locked && p.ms.action !== Action.Victory);
        if (this.phase === Phase.RoundEnd || this.phase === Phase.MatchEnd) mods.locked = true;
        const evs: MoveEvent[] = [];
        stepMovement(p.ms, p.input, this.phys, p.collider, this.tick, mods, evs);
        for (const e of evs) this.onMoveEvent(p, e);
      }
      p.history.push({ ...p.ms.pos });
      if (p.history.length > 150) p.history.shift();
    }

    updateHeldBalls(this);
    if (playing) {
      ballPlayerInteractions(this);
      processPendingHits(this);
      updateZones(this);
      updateWalls(this);
      updateClones(this);
      this.updatePlayersPost();
      this.updateZoneShrink();
      this.checkRoundEnd();
    }
    updateBalls(this);
    for (const b of this.bots.values()) b.observe();
    this.onTick?.(this);
    this.tickTimeMs = performance.now() - t0;
  }

  private onMoveEvent(p: SimPlayer, e: MoveEvent): void {
    if (e === 'fell') {
      if (this.phase !== Phase.Playing) { this.respawnAtSpawn(p); return; }
      if (this.parkourMode) { this.respawnAtCheckpoint(p); return; }
      const dmg = this.trainingMode ? 0 : this.rules.fallDamage;
      if (dmg > 0) applyDamage(this, p, dmg, -1, null, { x: 0, y: 1, z: 0 });
      if (p.alive) this.respawnAtSpawn(p);
      return;
    }
    if (e === 'roll' || e === 'dash' || e === 'airdash' || e === 'slide' || e === 'jump' || e === 'walljump' || e === 'doublejump' || e === 'land') this.emit({ t: 'move', p: p.idx, m: e });
    if (e === 'roll' || e === 'dash' || e === 'airdash') { p.charging = false; }
  }

  respawnAtSpawn(p: SimPlayer): void {
    dropHeldBall(this, p, false);
    const sp = this.spawnPointFor(p.idx, p.team);
    p.ms.pos = { ...sp }; p.ms.vel = { x: 0, y: 0, z: 0 };
    p.collider.setTranslation({ x: sp.x, y: sp.y + 0.9, z: sp.z });
  }

  private respawnAtCheckpoint(p: SimPlayer): void {
    const cp = this.layout.checkpoints?.[p.checkpoint]?.pos ?? this.layout.spawns[0][0]!;
    p.ms.pos = { x: cp.x, y: cp.y + 0.1, z: cp.z }; p.ms.vel = { x: 0, y: 0, z: 0 };
    dropHeldBall(this, p, false);
  }

  /** Durumlar, enerji yenilenmesi, tehlike bölgeleri, alan hasarı, AFK. */
  private updatePlayersPost(): void {
    for (const p of this.players) {
      if (!p.alive) {
        if (this.trainingMode && p.info.isBot) { if (--p.respawnT <= 0) this.reviveForTraining(p); }
        continue;
      }
      // Durumlar
      const cdHaste = p.statuses.some((s) => s.type === StatusType.CooldownHaste);
      for (let i = p.statuses.length - 1; i >= 0; i--) {
        const s = p.statuses[i]!;
        if (s.type === StatusType.Burn && this.tick % 15 === 0) applyDamage(this, p, s.mag / 4, s.src, null, { x: 0, y: 0, z: 0 }, true);
        if (--s.ticks <= 0) { p.statuses.splice(i, 1); this.emit({ t: 'status', p: p.idx, s: s.type, on: false }); }
      }
      if (!p.alive) continue;
      const cdMul = this.trainingMode && !p.info.isBot ? 4 : 1;
      for (let s = 0; s < 4; s++) if (p.cds[s]! > 0) p.cds[s] = Math.max(0, p.cds[s]! - (cdHaste ? 2 : 1) * cdMul);
      if (p.catchCd > 0) p.catchCd--;
      if (p.shieldT > 0 && --p.shieldT <= 0) p.shield = 0;
      if (p.counterT > 0) p.counterT--;
      if (p.empower && --p.empower.ticks <= 0) p.empower = null;
      p.energy = Math.min(ENERGY.max, p.energy + (ENERGY.regenPerSec * p.char.stats.energyRegenMul * DT) * (this.trainingMode ? 3 : 1));
      p.ult = Math.min(ULT.max, p.ult + ULT.passivePerSec * DT * (this.trainingMode && !p.info.isBot ? 10 : 1));
      // Pasif: statik yük (hareketle dolar)
      const sc = p.char.passive.params.staticCharge;
      if (sc) {
        const sp = Math.hypot(p.ms.vel.x, p.ms.vel.z);
        if (sp > 3) p.staticCharge = Math.min(100, p.staticCharge + (100 / sc.ticksToFull) * Math.min(1.5, sp / 6));
      }
      // Tehlikeler
      for (const hz of this.layout.hazards) {
        if (hz.type === 'lava' && pointInBox(p.ms.pos, hz.c, hz.h, 0.15) && this.tick % 6 === 0) applyDamage(this, p, hz.power / 10, -1, null, { x: 0, y: 1, z: 0 }, true);
        if (hz.type === 'void' && pointInBox(p.ms.pos, hz.c, hz.h, 0)) this.onMoveEvent(p, 'fell');
      }
      if (this.outsideZone(p.ms.pos) && this.tick % 6 === 0) applyDamage(this, p, this.rules.zoneDps / 10, -1, null, { x: 0, y: 0, z: 0 }, true);
      // Top tutma limiti (oyalamayı önler): 10 sn
      if (p.heldBall >= 0) { p.holdT++; if (p.holdT > 600 && !this.trainingMode && !this.parkourMode) { dropHeldBall(this, p, true); this.emit({ t: 'feint', p: p.idx }); } } else p.holdT = 0;
      // AFK
      if (!p.info.isBot && !this.bots.has(p.idx)) {
        p.afkT++;
        if (p.afkT === secToTicks(this.rules.afkKickSec) && !this.trainingMode) {
          p.wentAfk = true;
          this.bots.set(p.idx, new BotBrain(this, p, 'normal', false, true));
        }
      }
      // Parkur: kontrol noktaları
      if (this.parkourMode && this.layout.checkpoints) {
        const nx = this.layout.checkpoints[p.checkpoint + 1];
        if (nx && distXZ(p.ms.pos, nx.pos) < nx.r && Math.abs(p.ms.pos.y - nx.pos.y) < 2.5) { p.checkpoint++; this.emit({ t: 'counter_ready', p: p.idx }); }
      }
      // Gölge (stealth) ve iframe görünürlüğü botlar tarafından okunur
      void isIFrame;
    }
  }

  private reviveForTraining(p: SimPlayer): void {
    p.alive = true; p.hp = this.rules.startHp; p.ms.action = Action.None; p.ms.actionDur = 0;
    this.respawnAtSpawn(p);
  }

  addStatus(p: SimPlayer, type: StatusType, ticks: number, mag: number, src: number): void {
    if (!p.alive) return;
    const ex = p.statuses.find((s) => s.type === type);
    if (ex) { ex.ticks = Math.max(ex.ticks, ticks); ex.mag = Math.max(ex.mag, mag); ex.src = src; return; }
    p.statuses.push({ type, ticks, mag, src });
    this.emit({ t: 'status', p: p.idx, s: type, on: true });
    if (type === StatusType.Stun || type === StatusType.Root) {
      p.charging = false;
      if (type === StatusType.Stun) startAction(p.ms, Action.Stunned, ticks);
    }
  }
  hasStatus(p: SimPlayer, type: StatusType): boolean { return p.statuses.some((s) => s.type === type); }
  statusMag(p: SimPlayer, type: StatusType): number { let m = 0; for (const s of p.statuses) if (s.type === type) m = Math.max(m, s.mag); return m; }

  playerFlags(p: SimPlayer): number {
    let f = 0;
    if (p.ms.grounded) f |= PFlag.Grounded;
    if (p.alive) f |= PFlag.Alive;
    if (p.charging) f |= PFlag.Charging;
    if (p.ms.action === Action.CatchStance) f |= PFlag.Catching;
    if (p.ms.action === Action.Parry) f |= PFlag.Parry;
    if (isIFrame(p.ms, p.char.passive.params.rollIFrameMul ?? 1)) f |= PFlag.IFrames;
    if (p.ms.sprinting) f |= PFlag.Sprinting;
    if (this.hasStatus(p, StatusType.Stealth)) f |= PFlag.Stealth;
    if (p.counterT > 0) f |= PFlag.CounterReady;
    if (p.ms.wallT > 0 && !p.ms.grounded) f |= PFlag.WallSlide;
    if (this.hasStatus(p, StatusType.Float)) f |= PFlag.Floating;
    if (p.counterStanceT > 0) f |= PFlag.CounterStance;
    if (p.afkT > secToTicks(this.rules.afkWarnSec)) f |= PFlag.Afk;
    if (!p.info.connected && !p.info.isBot) f |= PFlag.Disconnected;
    if (p.ms.onIce) f |= PFlag.OnIce;
    return f;
  }

  /** Yalnızca oyuncunun kendisine giden tam hareket durumu (istemci uzlaştırması için). */
  selfState(idx: number): SelfState | 0 {
    const p = this.players[idx];
    if (!p) return 0;
    const ms = p.ms, q = (v: number) => Math.round(v * 10000);
    return [ms.coyote, ms.jumpBuf, ms.wallT, Math.round(ms.wallN.x * 1000), Math.round(ms.wallN.z * 1000), ms.wallLock, ms.knockT, ms.groundMover, ms.prevButtons,
      ms.sprinting ? 1 : 0, ms.onIce ? 1 : 0, ms.airT, p.inputQueue.length, q(ms.pos.x), q(ms.pos.y), q(ms.pos.z), q(ms.vel.x), q(ms.vel.y), q(ms.vel.z), p.catchCd, p.charging ? 1 : 0, Math.round(p.energy * 100)];
  }

  snapshot(events: SimEvent[]): Snapshot {
    return {
      tick: this.tick, phase: this.phase, phaseTicks: Math.max(0, this.phaseTicks), round: this.round, score: [...this.score], suddenDeath: this.suddenDeath,
      zone: { halfX: this.zoneHalfX, minZ: this.zoneMinZ, maxZ: this.zoneMaxZ, active: this.zoneActive },
      players: this.players.map((p) => ({
        idx: p.idx, pos: p.ms.pos, vel: p.ms.vel, yaw: p.ms.yaw, pitch: p.ms.pitch, hp: p.hp, energy: p.energy, ult: p.ult,
        action: p.ms.action, actionT: p.ms.actionT, actionDur: p.ms.actionDur, actionDir: p.ms.actionDir, flags: this.playerFlags(p), heldBall: p.heldBall,
        chargeT: p.charging ? Math.round(p.chargeT) : 0, cds: [...p.cds] as [number, number, number, number], dashCd: p.ms.dashCd, rollCd: p.ms.rollCd,
        airJumps: p.ms.airJumps, airDash: p.ms.airDash, statuses: p.statuses.map((s) => ({ type: s.type, ticks: s.ticks, mag: s.mag })),
        shield: p.shield, empower: p.empower?.charges ?? 0, empowerAb: p.empower ? p.empower.slot + 1 : 0, ack: p.lastSeq, castSlot: p.castSlot,
        staticCharge: p.staticCharge, counterT: p.counterT,
      })),
      balls: this.balls.map((b) => ({
        id: b.id, pos: b.pos, vel: b.vel, state: b.state, owner: b.owner, team: b.team, el: b.el, kind: b.kind, size: b.size, temp: b.temp, spin: b.spin, perfectOnly: !!b.mod?.perfectOnly,
      })),
      zones: this.zones.map((z) => ({ id: z.id, ab: z.ability.id, pos: z.pos, r: z.radius, ticks: z.ticks, total: z.total, team: z.team, armed: z.armed })),
      walls: this.walls.map((w) => ({ id: w.id, pos: w.pos, yaw: w.yaw, w: w.w, h: w.h, t: w.t, hp: w.hp, maxHp: w.maxHp, team: w.team })),
      clones: this.clones.map((c) => ({ id: c.id, owner: c.owner, pos: c.pos, yaw: c.yaw, mode: c.mode === 'runner' ? 0 : 1, t: c.ticks })),
      broken: [...this.broken],
      events,
    };
  }

  /** Maç sonucu (yalnızca sunucu simülasyonundan üretilir; istemciye güvenilmez). */
  result(): MatchResult | null {
    if (this.phase !== Phase.MatchEnd) return null;
    const scores = this.players.map((p) => ({ p, s: scorePlayer(p) }));
    const mvp = scores.reduce((a, b) => (b.s > a.s ? b : a), scores[0]!);
    return {
      matchId: this.cfg.matchId, arenaId: this.cfg.arenaId, teamSize: this.cfg.teamSize, kind: this.cfg.kind, winner: this.winner, score: [...this.score],
      rounds: this.roundHistory, durationTicks: this.tick, startedAt: this.startedAt, endedAt: this.endedAt || Date.now(), highlights: this.highlights,
      players: scores.map(({ p, s }) => ({ idx: p.idx, userId: p.info.userId, name: p.info.name, team: p.team, characterId: p.char.id, isBot: p.info.isBot, stats: p.stats, mvp: p === mvp.p, score: Math.round(s) })),
    };
  }

  addHighlight(h: Highlight): void { this.highlights.push(h); }

  dispose(): void { this.phys.free(); }
}

export function scorePlayer(p: SimPlayer): number {
  const s = p.stats;
  return s.eliminations * 100 + s.assists * 45 + s.damage * 1.2 + s.catches * 30 + s.perfectCatches * 45 + s.passes * 8 + s.dodges * 12 + s.steals * 25 + s.parries * 20 - s.deaths * 25;
}

export { BallState, Btn };
