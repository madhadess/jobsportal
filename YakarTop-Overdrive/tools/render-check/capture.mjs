// Gerçek oyun istemcisinden ekran görüntüleri + konsol hataları + render istatistikleri.
// Kullanım:
//   node tools/render-check/capture.mjs <url> <out-prefix> [--wait 6] [--shots 1] [--interval 2]
//        [--size 1280x720] [--eval "js; hazır olduktan sonra sayfada çalışır"] [--each "js; her çekimden önce"] [--transparent]
// Çıktı: <out-prefix>.png (tek çekim) veya <out-prefix>_0.png, _1.png ...
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const url = args[0], out = args[1];
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const wait = +opt('wait', '6'), shots = +opt('shots', '1'), interval = +opt('interval', '2');
const [w, h] = opt('size', '1280x720').split('x').map(Number);
const gpu = opt('gpu', 'swiftshader');
const flags = gpu === 'swiftshader' ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--ignore-gpu-blocklist', '--enable-gpu'];
const browser = await chromium.launch({ args: flags });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}`));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
const t0 = Date.now();
await page.waitForFunction(() => window.__yt?.ready?.(), null, { timeout: 240000 }).catch(() => errors.push('[timeout] hazır olmadı'));
console.log('hazır süresi (s):', ((Date.now() - t0) / 1000).toFixed(1));
const ev = opt('eval', null);
if (ev) await page.evaluate(ev).catch((e) => errors.push(`[eval] ${e.message}`));
await page.waitForTimeout(wait * 1000);
const each = opt('each', null);
for (let i = 0; i < shots; i++) {
  if (each) await page.evaluate(each.replaceAll('$i', String(i))).catch((e) => errors.push(`[each] ${e.message}`));
  if (each) await page.waitForTimeout(300);
  const file = shots === 1 ? `${out}.png` : `${out}_${i}.png`;
  await page.screenshot({ path: file, omitBackground: process.argv.includes('--transparent') });
  const stats = await page.evaluate(() => window.__yt?.stats?.()).catch(() => null);
  console.log(file, JSON.stringify(stats?.render ?? null));
  if (i < shots - 1) await page.waitForTimeout(interval * 1000);
}
const stats = await page.evaluate(() => window.__yt?.stats?.()).catch(() => null);
console.log('net:', JSON.stringify(stats?.net ?? null));
const uniq = [...new Set(errors)];
for (const e of uniq.slice(0, 30)) console.log(e);
await browser.close();
