/**
 * Eşleştirme: mod + takım büyüklüğü + bölge başına kuyruk.
 *  - MMR penceresi bekleme süresiyle genişler (ranked'te üst sınırlı).
 *  - Partiler bölünmez; takımlar MMR toplamı dengelenecek şekilde kurulur.
 *  - Derecesiz modda yeterli oyuncu yoksa belirli bir süreden sonra botlarla doldurulur. Derecelide asla bot yok.
 * Saf mantık (Colyseus'tan bağımsız) — birim testlenebilir.
 */
import type { QueueMode, TeamSize } from '@yt/shared';

export interface Ticket {
  id: string;
  mode: QueueMode;
  teamSize: TeamSize;
  region: string;
  members: { userId: number; name: string; mmr: number }[];
  partyId?: string;
  since: number;        // ms
}

export interface FormedMatch {
  mode: QueueMode;
  teamSize: TeamSize;
  region: string;
  teams: Ticket[][];     // ffa: her bilet ayrı takım
  fillBots: boolean;
  avgMmr: number;
  spread: number;
}

export interface MatchmakerParams { baseWindow: number; widenPerSec: number; maxMmrWindow: number; botFillSec: number; ffaPlayers: number }

const ticketMmr = (t: Ticket) => t.members.reduce((s, m) => s + m.mmr, 0) / t.members.length;
const size = (t: Ticket) => t.members.length;

export class Matchmaker {
  private queues = new Map<string, Ticket[]>();
  constructor(public params: MatchmakerParams) {}

  static key(mode: QueueMode, teamSize: number, region: string): string { return `${mode}:${teamSize}:${region}`; }

  add(t: Ticket): void {
    this.remove(t.id);
    const k = Matchmaker.key(t.mode, t.teamSize, t.region);
    if (!this.queues.has(k)) this.queues.set(k, []);
    this.queues.get(k)!.push(t);
  }
  remove(id: string): Ticket | null {
    for (const [k, q] of this.queues) {
      const i = q.findIndex((t) => t.id === id);
      if (i >= 0) { const [t] = q.splice(i, 1); if (!q.length) this.queues.delete(k); return t!; }
    }
    return null;
  }
  removeUser(userId: number): Ticket | null {
    for (const q of this.queues.values()) { const t = q.find((x) => x.members.some((m) => m.userId === userId)); if (t) return this.remove(t.id); }
    return null;
  }
  find(userId: number): Ticket | null {
    for (const q of this.queues.values()) { const t = q.find((x) => x.members.some((m) => m.userId === userId)); if (t) return t; }
    return null;
  }
  count(mode?: QueueMode, teamSize?: number): number {
    let n = 0;
    for (const [k, q] of this.queues) { const [m, ts] = k.split(':'); if ((!mode || m === mode) && (!teamSize || Number(ts) === teamSize)) n += q.reduce((s, t) => s + size(t), 0); }
    return n;
  }
  window(t: Ticket, now: number): number {
    const w = this.params.baseWindow + ((now - t.since) / 1000) * this.params.widenPerSec;
    return t.mode === 'ranked' ? Math.min(this.params.maxMmrWindow, w) : Math.min(this.params.maxMmrWindow * 3, w * 1.5);
  }
  allTickets(): Ticket[] { return [...this.queues.values()].flat(); }

  /** Bir eşleştirme turu: oluşturulan maçları döndürür ve biletleri kuyruktan çıkarır. */
  process(now = Date.now()): FormedMatch[] {
    const out: FormedMatch[] = [];
    for (const [k, q] of [...this.queues]) {
      let guard = 0;
      while (q.length && guard++ < 50) {
        const m = this.tryForm(q, now);
        if (!m) break;
        for (const t of m.teams.flat()) { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); }
        out.push(m);
      }
      if (!q.length) this.queues.delete(k);
    }
    return out;
  }

  private tryForm(q: Ticket[], now: number): FormedMatch | null {
    const sorted = [...q].sort((a, b) => a.since - b.since);
    const anchor = sorted[0]!;
    const { mode, teamSize, region } = anchor;
    const need = mode === 'ffa' ? this.params.ffaPlayers : teamSize * 2;
    const aw = this.window(anchor, now);
    const am = ticketMmr(anchor);
    // Simetrik pencere: aday hem çapanın penceresinde hem de çapa adayın penceresinde olmalı
    const cands = sorted.filter((t) => t === anchor || (Math.abs(ticketMmr(t) - am) <= aw && Math.abs(ticketMmr(t) - am) <= this.window(t, now)))
      .sort((a, b) => (a === anchor ? -1 : b === anchor ? 1 : Math.abs(ticketMmr(a) - am) - Math.abs(ticketMmr(b) - am)));
    const chosen: Ticket[] = [];
    let n = 0;
    for (const t of cands) {
      if (n + size(t) > need) continue;
      if (mode !== 'ffa' && size(t) > teamSize) continue;
      chosen.push(t); n += size(t);
      if (n === need) break;
    }
    const waited = (now - anchor.since) / 1000;
    const canFill = mode !== 'ranked' && waited >= this.params.botFillSec;
    if (n < need && !canFill) return null;
    if (mode === 'ffa') return this.mk(mode, teamSize, region, chosen.map((t) => [t]), n < need);
    const teams = this.split(chosen, teamSize);
    if (!teams) {
      // Parti boyutları bölünemiyorsa (ör. 2+2+2, 3v3): çapa ve en uyumlu alt küme ile tekrar dene
      if (n === need) {
        for (let drop = chosen.length - 1; drop > 0; drop--) {
          const sub = chosen.filter((_, i) => i !== drop);
          if (canFill) { const t2 = this.split(sub, teamSize); if (t2) return this.mk(mode, teamSize, region, t2, true); }
        }
      }
      return null;
    }
    return this.mk(mode, teamSize, region, teams, n < need);
  }

  /** Partileri bölmeden iki takıma ayır, MMR toplam farkını en aza indir (küçük n için kapsamlı arama). */
  split(tickets: Ticket[], teamSize: number): Ticket[][] | null {
    const n = tickets.length;
    let best: { a: Ticket[]; b: Ticket[]; diff: number } | null = null;
    const total = tickets.reduce((s, t) => s + size(t), 0);
    const perTeam = Math.ceil(total / 2);
    if (perTeam > teamSize) return null;
    for (let mask = 0; mask < 1 << n; mask++) {
      if (n > 0 && mask & 1) continue; // simetri: ilk bilet her zaman B'de değil A'da (mask bit 0 = 0 → A)
      const a: Ticket[] = [], b: Ticket[] = [];
      for (let i = 0; i < n; i++) ((mask >> i) & 1 ? b : a).push(tickets[i]!);
      const sa = a.reduce((s, t) => s + size(t), 0), sb = b.reduce((s, t) => s + size(t), 0);
      if (sa > teamSize || sb > teamSize) continue;
      if (Math.abs(sa - sb) > 1 && total === teamSize * 2) continue;
      const ma = a.reduce((s, t) => s + ticketMmr(t) * size(t), 0), mb = b.reduce((s, t) => s + ticketMmr(t) * size(t), 0);
      // Eksik koltuklar bot ile doldurulacaksa ortalama karşılaştır
      const diff = Math.abs((sa ? ma / sa : 0) - (sb ? mb / sb : 0)) + Math.abs(sa - sb) * 1000;
      if (!best || diff < best.diff) best = { a, b, diff };
    }
    return best ? [best.a, best.b] : null;
  }

  private mk(mode: QueueMode, teamSize: TeamSize, region: string, teams: Ticket[][], fillBots: boolean): FormedMatch {
    const all = teams.flat().flatMap((t) => t.members.map((m) => m.mmr));
    const avg = all.reduce((s, x) => s + x, 0) / Math.max(1, all.length);
    return { mode, teamSize, region, teams, fillBots, avgMmr: Math.round(avg), spread: all.length ? Math.max(...all) - Math.min(...all) : 0 };
  }

  estimateSec(t: Ticket): number {
    const n = this.count(t.mode, t.teamSize);
    const need = t.mode === 'ffa' ? this.params.ffaPlayers : t.teamSize * 2;
    if (n >= need) return 5;
    return t.mode === 'ranked' ? Math.round(30 + (need - n) * 15) : Math.min(this.params.botFillSec, 10 + (need - n) * 8);
  }
}
