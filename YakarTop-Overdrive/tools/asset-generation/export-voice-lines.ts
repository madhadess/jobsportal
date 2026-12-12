/**
 * Karakter seslendirme replikleri + ses profilini (packages/shared) ses üreticisinin okuyacağı JSON'a döker.
 * Kullanım: npx tsx tools/asset-generation/export-voice-lines.ts
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTERS, Element } from '@yt/shared';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, 'audio/cache/lines_tr.json');
mkdirSync(dirname(out), { recursive: true });
const data = Object.fromEntries(CHARACTERS.map((c) => [c.id, { name: c.name, element: Element[c.element].toLowerCase(), voice: { pitch: c.voice.pitch, rate: c.voice.rate, timbre: c.voice.timbre, gender: c.voice.gender }, lines: c.voice.lines }]));
writeFileSync(out, JSON.stringify(data, null, 1));
console.log(`${CHARACTERS.length} karakter → ${out}`);
