// Uygulama simgeleri: assets/ui/icon.svg (arayüzdeki LogoMark ile aynı geometri) → PNG boyutları + Windows .ico.
// Kullanım: node tools/asset-generation/ui/app_icons.mjs   (Playwright Chromium + ImageMagick convert)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const svgPath = resolve(root, 'assets/ui/icon.svg');
const out = resolve(root, 'assets/ui/app');
mkdirSync(out, { recursive: true });

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<!-- YAKAR TOP: OVERDRIVE uygulama simgesi — tools/asset-generation/ui/app_icons.mjs tarafından üretildi (proje için özgün çizim) -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b1442"/><stop offset="1" stop-color="#070814"/></linearGradient>
    <radialGradient id="ball" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#ffd23f"/><stop offset=".8" stop-color="#ff5a1f"/><stop offset="1" stop-color="#b3122e"/></radialGradient>
    <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ff3d8a" stop-opacity=".45"/><stop offset="1" stop-color="#ff3d8a" stop-opacity="0"/></radialGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="52" fill="url(#bg)"/>
  <rect x="8" y="8" width="240" height="240" rx="52" fill="none" stroke="#45f0ff" stroke-opacity=".55" stroke-width="4"/>
  <circle cx="146" cy="128" r="96" fill="url(#glow)"/>
  <g transform="translate(22 46) scale(1.0)">
    <path d="M8 62h44M0 82h52M10 102h40" stroke="#45f0ff" stroke-width="9" stroke-linecap="round"/>
    <path d="M8 62h44M0 82h52M10 102h40" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="124" cy="82" r="64" fill="#0a0420"/>
    <circle cx="124" cy="82" r="56" fill="url(#ball)"/>
    <path d="M74 66c30 10 70 10 100 0M74 98c30-10 70-10 100 0" fill="none" stroke="#0a0420" stroke-width="6"/>
    <path d="M124 26c-14 18-14 94 0 112" fill="none" stroke="#0a0420" stroke-width="6"/>
    <path d="M140 18l-16 52h18l-12 46" fill="none" stroke="#ffffff" stroke-width="5" stroke-linejoin="round" opacity=".9"/>
  </g>
</svg>
`;
writeFileSync(svgPath, svg);

const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const browser = await chromium.launch();
const page = await browser.newPage();
const files = [];
for (const s of sizes) {
  await page.setViewportSize({ width: s, height: s });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${s}" height="${s}" style="display:block"></body></html>`);
  await page.waitForFunction(() => document.images[0]?.complete);
  const f = resolve(out, `icon-${s}.png`);
  await page.screenshot({ path: f, omitBackground: true, clip: { x: 0, y: 0, width: s, height: s } });
  files.push(f);
}
await browser.close();
// Windows .ico (16–256)
execFileSync('convert', [...files.filter((f) => /icon-(16|24|32|48|64|128|256)\.png$/.test(f)), resolve(out, 'icon.ico')]);
writeFileSync(resolve(out, 'icon.png'), readFileSync(resolve(out, 'icon-1024.png')));
console.log('simgeler:', sizes.join(', '), '+ icon.ico');
