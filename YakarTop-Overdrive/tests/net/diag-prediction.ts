/**
 * Tahmin hatası teşhisi: süreç içi LocalMatchTransport + NetBotInput ile maç oynatır,
 * her uzlaştırma düzeltmesinde (>2 cm) bağlamı kaydeder ve nedenlere göre gruplar.
 * Kullanım: npx tsx tests/net/diag-prediction.ts [saniye]
 */
import { initPhysics } from '@yt/physics';
import { LocalMatchTransport, GameSession } from '@yt/network';
import { NetBotInput } from './netbot';

const secs = Number(process.argv[2] ?? 40);
await initPhysics();
const players = [0, 1].map((i) => ({ userId: i + 1, name: `P${i}`, team: i, characterId: i === 0 ? 'rai' : 'kaen', isBot: i !== 0, botLevel: 'normal' as const }));
const t = new LocalMatchTransport({ arenaId: 'neon_tokyo', teamSize: 1, kind: 'unranked', players, you: 0, snapshotEvery: 2, seed: 7 });
const bot = new NetBotInput(3);
const s = new GameSession(t, bot);
bot.session = s;
const groups = new Map<string, { n: number; sum: number; max: number }>();
const pred = s.predictor as unknown as { reconcile: (...a: unknown[]) => void; ms: { pos: { x: number; y: number; z: number }; action: number; grounded: boolean }; pendingCount: number };
const orig = pred.reconcile.bind(pred);
pred.reconcile = (snap: unknown, me: { action: number; statuses: unknown[]; flags: number; heldBall: number; castSlot: number }, self: unknown, locked: boolean) => {
  const before = { ...pred.ms.pos };
  const act = pred.ms.action, gr = pred.ms.grounded;
  orig(snap, me, self, locked);
  const err = Math.hypot(pred.ms.pos.x - before.x, pred.ms.pos.y - before.y, pred.ms.pos.z - before.z);
  if (err > 0.02 && err < 3) {
    const key = `act:${act}->${me.action} st:${(me.statuses as { kind?: string; id?: string }[]).map((x) => JSON.stringify(x).slice(0, 30)).join('|') || '-'} cast:${me.castSlot} hold:${me.heldBall >= 0 ? 1 : 0} gr:${gr ? 1 : 0}`;
    const g = groups.get(key) ?? { n: 0, sum: 0, max: 0 };
    g.n++; g.sum += err; g.max = Math.max(g.max, err); groups.set(key, g);
  }
};
// Girdi bazlı ilk sapma analizi: tahmin edilen durum (seq) ile sunucunun aynı seq sonrası durumu
const predicted = new Map<number, { pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number }; action: number; grounded: boolean; buttons: number; mx: number; mz: number }>();
const p2 = s.predictor as unknown as { step: (i: { seq: number; buttons: number; mx: number; mz: number }, t: number, ev?: unknown[]) => void; ms: { pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number }; action: number; grounded: boolean } };
const origStep = p2.step.bind(p2);
p2.step = (i, t, ev) => { origStep(i, t, ev); predicted.set(i.seq, { pos: { ...p2.ms.pos }, vel: { ...p2.ms.vel }, action: p2.ms.action, grounded: p2.ms.grounded, buttons: i.buttons, mx: i.mx, mz: i.mz }); };
const firstDiv = new Map<string, number>();
let compared = 0, diverged = 0;
const origRec2 = pred.reconcile;
pred.reconcile = (snap: unknown, me: { ack: number; pos: { x: number; y: number; z: number }; vel: { x: number; y: number; z: number }; action: number; flags: number }, self: unknown, locked: boolean) => {
  const c = predicted.get(me.ack);
  if (c) {
    compared++;
    const d = Math.hypot(c.pos.x - me.pos.x, c.pos.y - me.pos.y, c.pos.z - me.pos.z);
    if (d > 0.01) {
      diverged++;
      const k = `predAct:${c.action} srvAct:${me.action} gr:${c.grounded ? 1 : 0}/${(me.flags & 1) ? 1 : 0} btn:${c.buttons} vdiff:${Math.hypot(c.vel.x - me.vel.x, c.vel.z - me.vel.z).toFixed(1)}`;
      firstDiv.set(k, (firstDiv.get(k) ?? 0) + 1);
      if (c.buttons === 0 && me.action === 0 && Math.hypot(c.vel.x - me.vel.x, c.vel.z - me.vel.z) > 2) console.log('S', me.ack, 'pred', JSON.stringify(c), 'srv', JSON.stringify({ pos: me.pos, vel: me.vel, action: me.action, flags: me.flags }), 'prev', JSON.stringify(predicted.get(me.ack - 1)));
    }
  }
  (origRec2 as (...a: unknown[]) => void)(snap, me, self, locked);
};
await t.start();
const t0 = performance.now();
await new Promise<void>((res) => {
  const iv = setInterval(() => { s.update(); if (performance.now() - t0 > secs * 1000) { clearInterval(iv); res(); } }, 8);
});
const st = s.stats();
console.log('stats', JSON.stringify(st));
const arr = [...groups.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25);
for (const [k, g] of arr) console.log(String(g.n).padStart(4), (g.sum / g.n).toFixed(3), g.max.toFixed(3), k);
console.log('ack karşılaştırma', compared, 'sapma', diverged);
for (const [k, n] of [...firstDiv.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(String(n).padStart(4), k);
await s.close();
process.exit(0);
