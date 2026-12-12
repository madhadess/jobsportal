import { describe, it, expect } from 'vitest';
import { Matchmaker, type Ticket } from '../../apps/game-server/src/matchmaking/Matchmaker';

const P = { baseWindow: 60, widenPerSec: 12, maxMmrWindow: 450, botFillSec: 40, ffaPlayers: 6 };
let uid = 1;
function t(mode: Ticket['mode'], ts: number, mmrs: number[], since = 0, partyId?: string): Ticket {
  return { id: `t${uid}`, mode, teamSize: ts as Ticket['teamSize'], region: 'eu', since, partyId, members: mmrs.map((m) => ({ userId: uid++, name: `p${uid}`, mmr: m })) };
}

describe('Eşleştirici', () => {
  it('yakın MMR\'lı 2 oyuncuyu 1v1 eşleştirir', () => {
    const mm = new Matchmaker(P);
    mm.add(t('ranked', 1, [1500], 0)); mm.add(t('ranked', 1, [1530], 0));
    const out = mm.process(1000);
    expect(out.length).toBe(1);
    expect(out[0]!.teams.map((x) => x.length)).toEqual([1, 1]);
    expect(out[0]!.fillBots).toBe(false);
    expect(mm.count()).toBe(0);
  });

  it('uzak MMR başta eşleşmez, bekledikçe pencere genişler (ranked üst sınırlı)', () => {
    const mm = new Matchmaker(P);
    mm.add(t('ranked', 1, [1200], 0)); mm.add(t('ranked', 1, [1500], 0));
    expect(mm.process(1000).length).toBe(0);
    expect(mm.process(30_000).length).toBe(1); // 60 + 30*12 = 420 ≥ 300
    const mm2 = new Matchmaker(P);
    mm2.add(t('ranked', 1, [800], 0)); mm2.add(t('ranked', 1, [2000], 0));
    expect(mm2.process(600_000).length).toBe(0); // fark 1200 > üst sınır 450
  });

  it('ranked asla bot ile doldurmaz; unranked süre dolunca doldurur', () => {
    const r = new Matchmaker(P);
    r.add(t('ranked', 3, [1400], 0));
    expect(r.process(300_000).length).toBe(0);
    const u = new Matchmaker(P);
    u.add(t('unranked', 3, [1400], 0));
    expect(u.process(10_000).length).toBe(0);
    const out = u.process(41_000);
    expect(out.length).toBe(1);
    expect(out[0]!.fillBots).toBe(true);
  });

  it('partiler bölünmez ve takımlar MMR olarak dengelenir', () => {
    const mm = new Matchmaker(P);
    mm.add(t('unranked', 3, [1800, 1800], 0, 'partyA'));
    mm.add(t('unranked', 3, [1000], 0));
    mm.add(t('unranked', 3, [1300], 0));
    mm.add(t('unranked', 3, [1350], 0));
    mm.add(t('unranked', 3, [1600], 0));
    const out = mm.process(60_000);
    expect(out.length).toBe(1);
    const teams = out[0]!.teams;
    const party = teams.findIndex((tm) => tm.some((x) => x.partyId === 'partyA'));
    expect(teams[party]!.find((x) => x.partyId === 'partyA')!.members.length).toBe(2);
    const avg = (tm: Ticket[]) => tm.flatMap((x) => x.members.map((m) => m.mmr)).reduce((a, b) => a + b, 0) / tm.reduce((s, x) => s + x.members.length, 0);
    expect(Math.abs(avg(teams[0]!) - avg(teams[1]!))).toBeLessThan(250);
    expect(teams.map((tm) => tm.reduce((s, x) => s + x.members.length, 0))).toEqual([3, 3]);
  });

  it('bölünemeyen parti kombinasyonunu (2+2+2, 3v3) eşleştirmez', () => {
    const mm = new Matchmaker(P);
    mm.add(t('ranked', 3, [1500, 1500], 0, 'a'));
    mm.add(t('ranked', 3, [1500, 1500], 0, 'b'));
    mm.add(t('ranked', 3, [1500, 1500], 0, 'c'));
    expect(mm.process(5000).length).toBe(0);
  });

  it('FFA 6 oyuncu, her bilet ayrı takım', () => {
    const mm = new Matchmaker(P);
    for (let i = 0; i < 6; i++) mm.add(t('ffa', 3, [1400 + i * 10], 0));
    const out = mm.process(1000);
    expect(out.length).toBe(1);
    expect(out[0]!.teams.length).toBe(6);
  });

  it('kullanıcı sıradan çıkabilir', () => {
    const mm = new Matchmaker(P);
    const a = t('unranked', 1, [1500], 0);
    mm.add(a);
    expect(mm.find(a.members[0]!.userId)).toBeTruthy();
    mm.removeUser(a.members[0]!.userId);
    expect(mm.count()).toBe(0);
  });
});
