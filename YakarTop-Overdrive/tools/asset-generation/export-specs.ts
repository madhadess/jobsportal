/**
 * Paylaşılan karakter verisini (packages/shared) Blender üreticisinin okuyacağı JSON'a döker.
 * Tek doğruluk kaynağı oyun verisidir; görsel üretim bu verinin bir fonksiyonudur.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTERS } from '@yt/shared';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, 'blender/specs.json');
mkdirSync(dirname(out), { recursive: true });
const specs = CHARACTERS.map((c) => ({
  id: c.id, name: c.name, element: c.element, palette: c.palette, model: c.model, anim: c.anim, gender: c.voice.gender,
  abilities: c.abilities.map((a) => ({ id: a.id, slot: a.slot, name: a.name })),
}));
writeFileSync(out, JSON.stringify(specs, null, 2));
console.log(`${specs.length} karakter → ${out}`);
