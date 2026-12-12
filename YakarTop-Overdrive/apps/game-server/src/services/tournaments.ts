import { matchMaker } from '@colyseus/core';
import { exec, one, query, json, parseJson, type Row } from '../db/pool';
import { COMPETITIVE_ARENAS, type ArenaId, type MatchResult, type TeamSize } from '@yt/shared';
import { notifyUser } from '../bus';
import { getMmr } from './progression';
import type { MatchRecordPlayer } from './progression';

export class TournamentError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export interface BracketMatch { key: string; a: number | null; b: number | null; winner: number | null; roomId?: string; code?: string; score?: number[]; status: 'waiting' | 'ready' | 'live' | 'done' }
export interface Bracket { rounds: BracketMatch[][] }

export async function listTournaments(includeDraft = false) {
  const rows = await query<Row>(`SELECT * FROM tournaments ${includeDraft ? '' : "WHERE status <> 'draft'"} ORDER BY created_at DESC LIMIT 50`);
  return rows.map((r) => ({ ...r, arena_pool: parseJson(r.arena_pool, []), bracket: parseJson<Bracket | null>(r.bracket, null) }));
}

export interface TournamentTeam { id: number; tournament_id: number; name: string; captain_id: number; members: number[]; seed: number | null }
export interface TournamentFull {
  id: number; name: string; team_size: TeamSize; max_teams: number; status: 'draft' | 'registration' | 'running' | 'finished' | 'cancelled';
  arena_pool: ArenaId[]; bracket: Bracket | null; starts_at: Date | null; created_at: Date; teams: TournamentTeam[];
}
export async function getTournament(id: number): Promise<TournamentFull | null> {
  const t = await one<Row>('SELECT * FROM tournaments WHERE id = ?', [id]);
  if (!t) return null;
  const teams = await query<Row>('SELECT * FROM tournament_teams WHERE tournament_id = ? ORDER BY seed, id', [id]);
  return {
    id: t.id, name: t.name, team_size: t.team_size, max_teams: t.max_teams, status: t.status, starts_at: t.starts_at, created_at: t.created_at,
    arena_pool: parseJson<ArenaId[]>(t.arena_pool, []), bracket: parseJson<Bracket | null>(t.bracket, null),
    teams: teams.map((x) => ({ id: x.id, tournament_id: x.tournament_id, name: x.name, captain_id: x.captain_id, seed: x.seed, members: parseJson<number[]>(x.members, []) })),
  };
}

export async function createTournament(o: { name: string; teamSize: TeamSize; maxTeams: number; arenaPool?: ArenaId[]; startsAt?: string | null; adminId: number }): Promise<number> {
  const pool = (o.arenaPool ?? []).filter((a) => (COMPETITIVE_ARENAS as string[]).includes(a));
  const r = await exec('INSERT INTO tournaments (name, team_size, max_teams, arena_pool, starts_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [o.name, o.teamSize, o.maxTeams, json(pool.length ? pool : COMPETITIVE_ARENAS), o.startsAt ?? null, o.adminId]);
  return r.insertId;
}

export async function setStatus(id: number, status: 'draft' | 'registration' | 'cancelled'): Promise<void> {
  await exec('UPDATE tournaments SET status = ? WHERE id = ? AND status IN (\'draft\', \'registration\')', [status, id]);
}

export async function registerTeam(tournamentId: number, captainId: number, name: string, memberIds: number[]): Promise<number> {
  const t = await getTournament(tournamentId);
  if (!t) throw new TournamentError('Turnuva bulunamadı', 404);
  if (t.status !== 'registration') throw new TournamentError('Kayıtlar açık değil');
  const members = [...new Set([captainId, ...memberIds])];
  if (members.length !== t.team_size) throw new TournamentError(`Takım tam ${t.team_size} oyuncudan oluşmalı`);
  if (t.teams.length >= t.max_teams) throw new TournamentError('Turnuva dolu');
  const users = await query<Row>(`SELECT id FROM users WHERE id IN (${members.map(() => '?').join(',')}) AND is_guest = 0 AND deleted = 0`, members);
  if (users.length !== members.length) throw new TournamentError('Tüm üyeler kayıtlı hesap olmalı');
  for (const team of t.teams) if (team.members.some((m) => members.includes(m))) throw new TournamentError('Bir oyuncu zaten başka bir takımda');
  const r = await exec('INSERT INTO tournament_teams (tournament_id, name, captain_id, members) VALUES (?, ?, ?, ?)', [tournamentId, name, captainId, json(members)]);
  return r.insertId;
}

/** Tek eleme braketi: MMR ortalamasına göre tohumlama, 2'nin kuvvetine tamamlanmamışsa üst tohumlara bay. */
export async function startTournament(id: number): Promise<Bracket> {
  const t = await getTournament(id);
  if (!t) throw new TournamentError('Turnuva bulunamadı', 404);
  if (t.status !== 'registration') throw new TournamentError('Turnuva kayıt aşamasında değil');
  if (t.teams.length < 2) throw new TournamentError('En az 2 takım gerekli');
  const strength: { id: number; avg: number }[] = [];
  for (const team of t.teams) {
    let sum = 0;
    for (const m of team.members as number[]) sum += (await getMmr(m, t.team_size)).mmr;
    strength.push({ id: team.id, avg: sum / team.members.length });
  }
  strength.sort((a, b) => b.avg - a.avg);
  for (let i = 0; i < strength.length; i++) await exec('UPDATE tournament_teams SET seed = ? WHERE id = ?', [i + 1, strength[i]!.id]);
  let size = 2;
  while (size < strength.length) size *= 2;
  // Standart tohum sıralaması (1-8, 4-5, 2-7, 3-6 ...)
  let order = [1];
  while (order.length < size) order = order.flatMap((s) => [s, order.length * 2 + 1 - s]);
  const seedTeam = (s: number) => strength[s - 1]?.id ?? null;
  const rounds: BracketMatch[][] = [];
  const first: BracketMatch[] = [];
  for (let i = 0; i < size; i += 2) first.push({ key: `r0m${i / 2}`, a: seedTeam(order[i]!), b: seedTeam(order[i + 1]!), winner: null, status: 'waiting' });
  rounds.push(first);
  for (let r = 1, n = size / 4; n >= 1; r++, n /= 2) rounds.push(Array.from({ length: n }, (_, m) => ({ key: `r${r}m${m}`, a: null, b: null, winner: null, status: 'waiting' as const })));
  const bracket: Bracket = { rounds };
  resolveByes(bracket);
  await exec(`UPDATE tournaments SET status = 'running', bracket = ? WHERE id = ?`, [json(bracket), id]);
  return bracket;
}

function resolveByes(b: Bracket): void {
  for (let r = 0; r < b.rounds.length; r++) {
    for (const m of b.rounds[r]!) {
      if (m.winner !== null) continue;
      const prevDone = r === 0 || b.rounds[r - 1]!.filter((x) => x.key === feederKey(r, m, 0) || x.key === feederKey(r, m, 1)).every((x) => x.status === 'done');
      if (r === 0 || prevDone) {
        if (m.a !== null && m.b === null && (r === 0 || prevDone)) { m.winner = m.a; m.status = 'done'; advance(b, r, m); }
        else if (m.b !== null && m.a === null && (r === 0 || prevDone)) { m.winner = m.b; m.status = 'done'; advance(b, r, m); }
        else if (m.a !== null && m.b !== null && m.status === 'waiting') m.status = 'ready';
      }
    }
  }
}
const feederKey = (r: number, m: BracketMatch, side: 0 | 1) => `r${r - 1}m${Number(m.key.split('m')[1]) * 2 + side}`;
function advance(b: Bracket, r: number, m: BracketMatch): void {
  const next = b.rounds[r + 1];
  if (!next) return;
  const mi = Number(m.key.split('m')[1]);
  const nm = next[Math.floor(mi / 2)]!;
  if (mi % 2 === 0) nm.a = m.winner; else nm.b = m.winner;
}

/** Hazır bir braket maçı için turnuva odası açar ve oyunculara bildirir. */
export async function launchMatch(id: number, key: string): Promise<{ roomId: string }> {
  const t = await getTournament(id);
  if (!t || t.status !== 'running' || !t.bracket) throw new TournamentError('Turnuva çalışmıyor');
  const m = t.bracket.rounds.flat().find((x) => x.key === key);
  if (!m || m.status !== 'ready' || m.a === null || m.b === null) throw new TournamentError('Maç hazır değil');
  const ta = t.teams.find((x) => x.id === m.a)!, tb = t.teams.find((x) => x.id === m.b)!;
  const names = await query<Row>(`SELECT id, username FROM users WHERE id IN (${[...ta.members, ...tb.members].map(() => '?').join(',')})`, [...ta.members, ...tb.members]);
  const nameOf = (uid: number) => names.find((n) => n.id === uid)?.username ?? `#${uid}`;
  const pool = t.arena_pool.length ? t.arena_pool : COMPETITIVE_ARENAS;
  const roster = [...ta.members.map((u: number) => ({ userId: u, name: nameOf(u), team: 0 })), ...tb.members.map((u: number) => ({ userId: u, name: nameOf(u), team: 1 }))];
  const room = await matchMaker.createRoom('match', { kind: 'tournament', teamSize: t.team_size, arenaId: pool[Math.floor(Math.random() * pool.length)], roster, tournament: { id, matchKey: key }, fillBots: false });
  m.roomId = room.roomId; m.status = 'live';
  await exec('UPDATE tournaments SET bracket = ? WHERE id = ?', [json(t.bracket), id]);
  for (const r of roster) notifyUser(r.userId, 'tournament_match', { tournamentId: id, name: t.name, key, roomId: room.roomId, opponent: r.team === 0 ? tb.name : ta.name });
  return { roomId: room.roomId };
}

export async function reportTournamentResult(id: number, key: string, res: MatchResult, players: MatchRecordPlayer[]): Promise<void> {
  const t = await getTournament(id);
  if (!t || !t.bracket) return;
  const m = t.bracket.rounds.flat().find((x) => x.key === key);
  if (!m || m.status === 'done') return;
  // Kazanan takım: sonuçtaki takım 0 = braket a, takım 1 = braket b
  const winnerSide = res.winner;
  if (winnerSide !== 0 && winnerSide !== 1) { m.status = 'ready'; delete m.roomId; }
  else {
    m.winner = winnerSide === 0 ? m.a : m.b;
    m.score = res.score;
    m.status = 'done';
    const r = Number(key.slice(1).split('m')[0]);
    advance(t.bracket, r, m);
    resolveByes(t.bracket);
  }
  const final = t.bracket.rounds[t.bracket.rounds.length - 1]![0]!;
  await exec('UPDATE tournaments SET bracket = ?, status = ? WHERE id = ?', [json(t.bracket), final.status === 'done' ? 'finished' : 'running', id]);
  void players;
}
