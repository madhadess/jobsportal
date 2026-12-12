import type { Vec3 } from './math';

export type TeamSize = 1 | 2 | 3 | 4 | 5;
export const TEAM_SIZES: TeamSize[] = [1, 2, 3, 4, 5];
export const TEAM_SIZE_LABEL: Record<TeamSize, string> = {
  1: '1v1 Düello', 2: '2v2 İkili Mücadele', 3: '3v3 Taktik Arena', 4: '4v4 Takım Savaşı', 5: '5v5 OVERDRIVE Ligi',
};

export type MatchKind = 'ranked' | 'unranked' | 'custom' | 'bots' | 'training' | 'ffa' | 'tournament' | 'parkour';

export enum Phase { Warmup = 0, Intro = 1, Countdown = 2, Playing = 3, RoundEnd = 4, MatchEnd = 5 }
export const PHASE_NAME = ['Isınma', 'Giriş', 'Geri Sayım', 'Oyunda', 'Tur Sonu', 'Maç Sonu'];

export enum Action {
  None = 0, Dash = 1, Roll = 2, Slide = 3, AirDash = 4, Throw = 5, Pass = 6, CatchStance = 7, Parry = 8,
  Cast = 9, Hitstun = 10, Stunned = 11, Pickup = 12, Fake = 13, Eliminated = 14, Caught = 15, WallJump = 16, Victory = 17, Intro = 18,
}

export enum BallState { Loose = 0, Held = 1, Live = 2, Pass = 3, Dead = 4 }

export enum ThrowKind { Normal = 0, Charged = 1, Jump = 2, Bounce = 3, Curve = 4, Ability = 5, Counter = 6, Pass = 7 }
export const THROW_KIND_NAME = ['Normal', 'Şarjlı', 'Havadan', 'Sektirme', 'Falso', 'Yetenek', 'Karşı Atış', 'Pas'];

export enum Element { None = 0, Lightning = 1, Fire = 2, Ice = 3, Shadow = 4, Light = 5, Gravity = 6, Wind = 7, Time = 8, Tech = 9, Spirit = 10, Blood = 11, Water = 12 }
export const ELEMENT_COLORS: Record<Element, [string, string]> = {
  [Element.None]: ['#ffffff', '#ffd25a'],
  [Element.Lightning]: ['#7ff3ff', '#fff36b'],
  [Element.Fire]: ['#ff5a1f', '#ffd23f'],
  [Element.Ice]: ['#9fe8ff', '#e9fbff'],
  [Element.Shadow]: ['#8a3dff', '#ff3dd8'],
  [Element.Light]: ['#fff4c2', '#ff9ed8'],
  [Element.Gravity]: ['#7b5cff', '#2b1d66'],
  [Element.Wind]: ['#8dffc8', '#e8fff6'],
  [Element.Time]: ['#3de0d0', '#c9d6ff'],
  [Element.Tech]: ['#ff4fa8', '#45f0ff'],
  [Element.Spirit]: ['#ffb347', '#7dffb0'],
  [Element.Blood]: ['#ff2340', '#2a0008'],
  [Element.Water]: ['#2fa8ff', '#9ef7ff'],
};

export enum StatusType { Slow = 0, Root = 1, Stun = 2, Burn = 3, Shield = 4, Armor = 5, Haste = 6, Marked = 7, Silence = 8, Float = 9, Exposed = 10, Stealth = 11, Wet = 12, Focus = 13, CooldownHaste = 14, Rampage = 15, Disarmed = 16 }
export const STATUS_NAME: Record<StatusType, string> = {
  [StatusType.Slow]: 'Yavaşlama', [StatusType.Root]: 'Donma', [StatusType.Stun]: 'Sersemleme', [StatusType.Burn]: 'Yanma',
  [StatusType.Shield]: 'Kalkan', [StatusType.Armor]: 'Zırh', [StatusType.Haste]: 'Hız', [StatusType.Marked]: 'İşaretli',
  [StatusType.Silence]: 'Susturma', [StatusType.Float]: 'Süzülme', [StatusType.Exposed]: 'Savunmasız', [StatusType.Stealth]: 'Gölge',
  [StatusType.Wet]: 'Islak', [StatusType.Focus]: 'Odak', [StatusType.CooldownHaste]: 'Hızlı Bekleme', [StatusType.Rampage]: 'Öfke', [StatusType.Disarmed]: 'Silahsız',
};

export interface StatusSpec { type: StatusType; ticks: number; magnitude?: number }

export interface InputFrame {
  seq: number;
  /** İstemcinin tahmin ettiği sunucu tick'i (gecikme telafisi için, sunucuda sınırlandırılır). */
  tick: number;
  mx: number; // dünya uzayı hareket yönü x (-1..1)
  mz: number; // dünya uzayı hareket yönü z (-1..1)
  yaw: number;
  pitch: number;
  buttons: number;
  /** Pas / hedefli yetenek için hedef oyuncu indeksi (-1 = otomatik). */
  target: number;
}

export const emptyInput = (seq = 0): InputFrame => ({ seq, tick: 0, mx: 0, mz: 0, yaw: 0, pitch: 0, buttons: 0, target: -1 });

export type SimEvent =
  | { t: 'throw'; p: number; b: number; k: ThrowKind; pw: number; el: Element; ab?: string }
  | { t: 'pass'; p: number; to: number; b: number }
  | { t: 'pickup'; p: number; b: number }
  | { t: 'hit'; p: number; by: number; b: number; dmg: number; pos: Vec3; heavy: boolean; el: Element; k: ThrowKind }
  | { t: 'catch'; p: number; b: number; from: number; perfect: boolean; pos: Vec3 }
  | { t: 'parry'; p: number; b: number; pos: Vec3 }
  | { t: 'steal'; p: number; from: number; b: number }
  | { t: 'shield'; p: number; b: number; pos: Vec3 }
  | { t: 'bounce'; b: number; pos: Vec3; spd: number; wall: boolean; live: boolean }
  | { t: 'clash'; a: number; b: number; pos: Vec3 }
  | { t: 'explode'; pos: Vec3; r: number; el: Element; p: number }
  | { t: 'chain'; from: Vec3; to: Vec3; el: Element }
  | { t: 'blink'; p: number; from: Vec3; to: Vec3 }
  | { t: 'checkpoint'; p: number; n: number }
  | { t: 'target'; p: number; id: number; left: number }
  | { t: 'parkour_done'; p: number; ticks: number }
  | { t: 'dodge'; p: number; b: number }
  | { t: 'move'; p: number; m: 'dash' | 'roll' | 'slide' | 'airdash' | 'jump' | 'walljump' | 'doublejump' | 'land' }
  | { t: 'cast'; p: number; ab: string; slot: number; phase: 'start' | 'fire' | 'cancel'; pos: Vec3; dir: Vec3 }
  | { t: 'zone'; id: number; ab: string; pos: Vec3; r: number; team: number; on: boolean }
  | { t: 'heal'; p: number; amt: number }
  | { t: 'status'; p: number; s: StatusType; on: boolean }
  | { t: 'elim'; p: number; by: number; assist: number }
  | { t: 'wall_break'; id: number; pos: Vec3 }
  | { t: 'round_start'; r: number }
  | { t: 'round_end'; r: number; win: number; reason: 'elimination' | 'time' | 'sudden_death' | 'forfeit' }
  | { t: 'sudden_death' }
  | { t: 'zone_shrink' }
  | { t: 'match_end'; win: number }
  | { t: 'counter_ready'; p: number }
  | { t: 'feint'; p: number }
  | { t: 'voice'; p: number; line: VoiceLine };

export type VoiceLine = 'select' | 'throw' | 'charged' | 'hit' | 'catch' | 'perfect' | 'ability' | 'ultimate' | 'elim' | 'victory' | 'defeat' | 'taunt';

export interface PlayerInfo {
  idx: number;
  name: string;
  team: number;
  characterId: string;
  isBot: boolean;
  botLevel?: BotLevel;
  userId?: number;
  cosmetics?: LoadoutCosmetics;
  connected: boolean;
  platform?: 'web' | 'desktop' | 'bot';
}

export type BotLevel = 'easy' | 'normal' | 'hard' | 'pro';
export const BOT_LEVEL_NAME: Record<BotLevel, string> = { easy: 'Kolay', normal: 'Normal', hard: 'Zor', pro: 'Profesyonel' };

export interface LoadoutCosmetics { costume?: string; ballSkin?: string; trail?: string; throwFx?: string; victory?: string; card?: string; emote?: string; intro?: string; hair?: string }

export interface MatchResultPlayer {
  idx: number; userId?: number; name: string; team: number; characterId: string; isBot: boolean;
  stats: PlayerMatchStats; mvp: boolean; score: number;
}

export interface PlayerMatchStats {
  throws: number; hits: number; catches: number; perfectCatches: number; passes: number; damage: number; damageTaken: number;
  eliminations: number; assists: number; dodges: number; deaths: number; abilitiesUsed: number; ultsUsed: number; steals: number; parries: number;
}
export const emptyStats = (): PlayerMatchStats => ({ throws: 0, hits: 0, catches: 0, perfectCatches: 0, passes: 0, damage: 0, damageTaken: 0, eliminations: 0, assists: 0, dodges: 0, deaths: 0, abilitiesUsed: 0, ultsUsed: 0, steals: 0, parries: 0 });

export interface MatchResult {
  matchId: string; arenaId: string; teamSize: TeamSize; kind: MatchKind; winner: number; score: number[];
  rounds: { winner: number; reason: string; ticks: number }[];
  players: MatchResultPlayer[]; durationTicks: number; startedAt: number; endedAt: number; highlights: Highlight[];
}

export interface Highlight { tick: number; kind: 'multi_elim' | 'perfect_counter' | 'ultimate' | 'clutch' | 'wall_bank' | 'long_shot' | 'air_catch'; player: number; score: number; label: string }
