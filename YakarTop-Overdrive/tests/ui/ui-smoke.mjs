// Arayüz uçtan uca duman testi (gerçek tarayıcı + gerçek sunucu).
// Kayıt → tüm menü ekranları → ayarlar (tuş atama) → sosyal → yerel antrenman maçı → sunucuda bot maçı → sonuç → replay izleme.
// Kullanım: node tests/ui/ui-smoke.mjs [--url http://localhost:4173] [--out tests/reports/ui] [--skip-match]
// Not: başsız Chromium'da WebGL, SwiftShader (CPU) ile çizilir; kare hızı gerçek donanımı temsil etmez.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173');
const OUT = resolve(arg('out', 'tests/reports/ui'));
const SKIP_MATCH = process.argv.includes('--skip-match');
mkdirSync(OUT, { recursive: true });

const steps = [];
const errors = [];
const t0 = Date.now();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push({ kind: 'pageerror', text: String(e.message ?? e), at: Date.now() - t0 }));
page.on('console', (m) => { if (m.type() === 'error') errors.push({ kind: 'console', text: m.text(), at: Date.now() - t0 }); });
page.on('response', (r) => { if (r.status() >= 500) errors.push({ kind: 'http', text: `${r.status()} ${r.url()}`, at: Date.now() - t0 }); });

async function step(name, fn) {
  const s = Date.now();
  try {
    await fn();
    steps.push({ name, ok: true, ms: Date.now() - s });
    console.log(`✔ ${name} (${Date.now() - s} ms)`);
  } catch (e) {
    steps.push({ name, ok: false, ms: Date.now() - s, error: String(e.message ?? e).split('\n')[0] });
    console.log(`✘ ${name}: ${String(e.message ?? e).split('\n')[0]}`);
    await page.screenshot({ path: resolve(OUT, `FAIL-${name.replace(/[^a-z0-9]+/gi, '_')}.png`) }).catch(() => undefined);
  }
}
const shot = (n) => page.screenshot({ path: resolve(OUT, `${n}.png`) });
const nav = (label) => page.locator('.nav button', { hasText: label }).click();
const noLoadError = async () => { if (await page.locator('.loadstate.err').count()) throw new Error(`yükleme hatası: ${await page.locator('.loadstate.err').first().innerText()}`); };

const user = `ui${Date.now().toString(36).slice(-7)}`;
const pass = 'uitest12345';

await step('giriş ekranı açılır', async () => {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Giriş yap' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  await shot('01-login');
});

await step('kayıt ol → ana sayfa', async () => {
  await page.getByRole('button', { name: 'Kayıt ol', exact: true }).click();
  await page.getByPlaceholder('Kullanıcı adı (3-16 karakter)').fill(user);
  await page.getByPlaceholder('Şifre', { exact: true }).fill(pass);
  await page.getByPlaceholder('Şifre (tekrar)').fill(pass);
  await page.getByRole('button', { name: 'Kayıt ol ve başla' }).click();
  await page.locator('.nav').waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  await shot('02-home');
});

for (const [label, file, check] of [
  ['Oyna', '03-play', 'Dereceli'], ['Karakterler', '04-collection', 'Hikâye'], ['Mağaza', '05-shop', null], ['Sezon Bileti', '06-pass', null],
  ['Sıralama', '07-leaderboard', '1v1'], ['Turnuvalar', '08-tournaments', 'Turnuva listesi'],
]) {
  await step(`ekran: ${label}`, async () => {
    await nav(label);
    await page.waitForTimeout(1800);
    await noLoadError();
    if (check) await page.getByText(check, { exact: false }).first().waitFor({ timeout: 8000 });
    await shot(file);
  });
}

await step('karakter koleksiyonu: yetenekler ve görünüm sekmeleri', async () => {
  await nav('Karakterler');
  await page.getByRole('tab', { name: 'Yetenekler' }).click();
  await page.waitForTimeout(600);
  await page.getByRole('tab', { name: 'Görünüm' }).click();
  await page.waitForTimeout(800);
  await noLoadError();
  await shot('04b-collection-cosmetics');
});

await step('profil', async () => {
  await page.locator('.userchip').click();
  await page.getByText('Dereceler (bu sezon)').waitFor({ timeout: 10000 });
  await noLoadError();
  await shot('09-profile');
});

await step('ayarlar: sekmeler + tuş atama', async () => {
  await page.getByRole('button', { name: 'Ayarlar' }).click();
  for (const t of ['Grafik', 'Ses', 'Oynanış', 'Hesap', 'Kontroller']) { await page.getByRole('tab', { name: t, exact: true }).click(); await page.waitForTimeout(300); }
  const row = page.locator('.bind-row', { hasText: 'Yetenek 1' });
  await row.locator('.bind-key').first().click();
  await page.waitForTimeout(150);
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(200);
  const txt = await row.locator('.bind-key').first().innerText();
  if (!txt.startsWith('P')) throw new Error(`atama uygulanmadı: "${txt}"`);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('yt.settings') ?? '{}')?.input?.bindings?.keys?.Ab1);
  if (!stored?.includes('KeyP')) throw new Error(`atama kaydedilmedi: ${JSON.stringify(stored)}`);
  await shot('10-settings-controls');
  await page.getByRole('button', { name: 'Varsayılan tuşlar' }).click();
});

await step('sosyal: oyuncu arama', async () => {
  await page.getByRole('button', { name: 'Arkadaşlar' }).first().click();
  await page.getByRole('tab', { name: 'Oyuncu ara' }).click();
  await page.getByPlaceholder('Kullanıcı adı yaz (en az 2 harf)').fill('ad');
  await page.waitForTimeout(1200);
  await shot('11-social-search');
});

if (!SKIP_MATCH) {
  await step('yerel antrenman maçı yüklenir (HUD görünür)', async () => {
    await nav('Oyna');
    await page.locator('.mode-card', { hasText: 'Antrenman' }).click();
    await page.getByRole('button', { name: 'Antrenmana başla' }).click();
    await page.getByRole('button', { name: 'Kilitle ve başla' }).click();
    await page.locator('.hud').first().waitFor({ timeout: 180000 });
    await page.waitForTimeout(4000);
    await shot('12-training-hud');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Maçtan çık' }).click({ timeout: 10000 });
    await page.locator('.nav').waitFor({ timeout: 15000 });
  });

  await step('sunucuda 1v1 bot maçı → sonuç ekranı', async () => {
    await nav('Oyna');
    await page.locator('.mode-card', { hasText: 'Botlara Karşı' }).click();
    await page.getByRole('button', { name: '1v1', exact: true }).click().catch(() => undefined);
    await page.getByRole('button', { name: 'Uzman' }).click().catch(() => undefined);
    await page.getByRole('button', { name: 'Maçı başlat' }).click();
    // lobi: hazır / başlat
    const start = page.getByRole('button', { name: /Maçı başlat|Hazırım|Hazır/ });
    await start.first().waitFor({ timeout: 30000 });
    await shot('13-bots-lobby');
    await start.first().click();
    await page.waitForTimeout(800);
    const startBtn = page.getByRole('button', { name: 'Maçı başlat' });
    if (await startBtn.count()) await startBtn.first().click().catch(() => undefined);
    await page.locator('.hud').first().waitFor({ timeout: 180000 });
    await page.waitForTimeout(3000);
    await shot('14-bots-hud');
    await page.locator('.results').waitFor({ timeout: 420000 });
    await page.waitForTimeout(1500);
    await shot('15-results');
  });

  await step('replay: kaydı indir ve oynat, sar, çık', async () => {
    await page.getByRole('button', { name: 'Tekrar izle' }).click();
    await page.getByRole('button', { name: 'Kaydı izle' }).click({ timeout: 20000 });
    await page.locator('.replay-bar').waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
    await shot('16-replay');
    const t1 = await page.locator('.replay-bar .small').first().innerText();
    await page.locator('.replay-track input[type=range]').evaluate((el) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, String(Math.round(Number(el.max) * 0.6))); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(2500);
    const t2 = await page.locator('.replay-bar .small').first().innerText();
    await shot('17-replay-seek');
    if (t1 === t2) throw new Error(`sarma sonrası zaman değişmedi (${t1})`);
    await page.getByRole('button', { name: "Replay'den çık" }).click();
    await page.getByText('Maç kaydı').waitFor({ timeout: 10000 });
  });
}

await browser.close();
const report = { date: new Date().toISOString(), url: URL, user, renderer: 'Chromium headless + SwiftShader (CPU WebGL)', durationSec: Math.round((Date.now() - t0) / 1000), steps, errors };
writeFileSync(resolve(OUT, 'ui-smoke.json'), JSON.stringify(report, null, 1));
const failed = steps.filter((s) => !s.ok).length;
console.log(`\n${steps.length - failed}/${steps.length} adım geçti · ${errors.length} konsol/sayfa hatası`);
for (const e of errors.slice(0, 20)) console.log(`  [${e.kind}] ${e.text.slice(0, 200)}`);
process.exit(failed ? 1 : 0);
