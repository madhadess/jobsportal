/**
 * Prosedürel SVG ikonları — tamamı bu dosyada elle tanımlanmış geometrilerden üretilir (dış varlık yok).
 *  - Element glifleri (13), yetenek ikonları (etki tipi glifi + element renk geçişi + slot çerçevesi),
 *    rütbe rozetleri, arayüz ikonları ve oyun logosu.
 */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { Element, ELEMENT_COLORS, type AbilityDef } from '@yt/shared';

// ─────────────────────────── Element glifleri (24×24 kutu) ───────────────────────────
const ELEMENT_GLYPH: Record<Element, ReactNode> = {
  [Element.None]: <path d="M12 2l2.6 6.6 7 .5-5.4 4.5 1.8 6.9L12 16.8 6 20.5l1.8-6.9L2.4 9.1l7-.5z" />,
  [Element.Lightning]: <path d="M13.5 1.5L4 13.5h6.2L8.8 22.5 20 9.8h-6.4z" />,
  [Element.Fire]: <path d="M12 1.8c1.2 3.6 5.8 6 5.8 11.4A5.8 5.8 0 0 1 12 19a5.8 5.8 0 0 1-5.8-5.8c0-2.8 1.6-4.3 2.6-5.6.2 2 .9 3.2 2.1 3.8C10.4 8 11 4.6 12 1.8zm0 11.2c-.8 1.2-2 2.1-2 3.6a2 2 0 0 0 4 0c0-1.5-1.2-2.4-2-3.6z" />,
  [Element.Ice]: <g strokeWidth="1.9" strokeLinecap="round" fill="none" stroke="currentColor"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" /><path d="M9.5 3.8L12 6l2.5-2.2M9.5 20.2L12 18l2.5 2.2M4 10.5l3.1-.9-.8-3.2M20 13.5l-3.1.9.8 3.2M4 13.5l3.1.9-.8 3.2M20 10.5l-3.1-.9.8-3.2" /></g>,
  [Element.Shadow]: <path d="M15.5 2.5A9.5 9.5 0 1 0 21.5 17 7.6 7.6 0 0 1 15.5 2.5zM9 9.5a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8z" />,
  [Element.Light]: <g><circle cx="12" cy="12" r="4.4" /><path d="M12 1l1.3 5h-2.6zM12 23l-1.3-5h2.6zM1 12l5-1.3v2.6zM23 12l-5 1.3v-2.6zM4.2 4.2l4.4 2.6-1.8 1.8zM19.8 19.8l-4.4-2.6 1.8-1.8zM19.8 4.2l-2.6 4.4-1.8-1.8zM4.2 19.8l2.6-4.4 1.8 1.8z" /></g>,
  [Element.Gravity]: <g fill="none" stroke="currentColor" strokeWidth="1.8"><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-20 12 12)" /><circle cx="12" cy="12" r="4.6" fill="currentColor" stroke="none" /><path d="M12 17.5v4.5M9.8 20l2.2 2.2 2.2-2.2" strokeLinecap="round" /></g>,
  [Element.Wind]: <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M2.5 8.5h11a3 3 0 1 0-3-3" /><path d="M2.5 13h15.5a3 3 0 1 1-3 3" /><path d="M4.5 17.5h6" /></g>,
  [Element.Time]: <g><path d="M5 2h14v2.2c0 3.2-3.4 5.4-4.6 7.8 1.2 2.4 4.6 4.6 4.6 7.8V22H5v-2.2c0-3.2 3.4-5.4 4.6-7.8C8.4 9.6 5 7.4 5 4.2z" opacity=".35" /><path d="M7.5 4.4h9c-.6 2-3.1 3.6-4.5 5.6-1.4-2-3.9-3.6-4.5-5.6zM12 15.2c1.6 1.3 3.8 2.6 4.4 4.6H7.6c.6-2 2.8-3.3 4.4-4.6z" /></g>,
  [Element.Tech]: <g><path d="M12 1.5l9 5.2v10.6l-9 5.2-9-5.2V6.7z" opacity=".3" /><path d="M12 6.5l4.8 2.8v5.4L12 17.5l-4.8-2.8V9.3z" /><path d="M12 1.5v5M21 6.7l-4.2 2.6M21 17.3l-4.2-2.6M12 22.5v-5M3 17.3l4.2-2.6M3 6.7l4.2 2.6" stroke="currentColor" strokeWidth="1.4" /></g>,
  [Element.Spirit]: <path d="M12 2.5c2.2 2.6 3.3 5.2 3.3 7.6 1.6-1.2 3.4-1.7 5.2-1.6-.4 5.2-3.3 9.2-8.5 10.7C6.8 17.7 3.9 13.7 3.5 8.5c1.8-.1 3.6.4 5.2 1.6 0-2.4 1.1-5 3.3-7.6zM12 19.2l-1 2.8h2z" />,
  [Element.Blood]: <path d="M12 1.8C9 6.5 5.6 10.6 5.6 14.6a6.4 6.4 0 0 0 12.8 0c0-4-3.4-8.1-6.4-12.8zM9.4 13.5c.2 1.8 1.1 3 2.6 3.6-2 .4-3.8-1.2-3.6-3.3z" />,
  [Element.Water]: <g fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><path d="M2 8.5c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0 3.5-2.4 5-1" /><path d="M2 13.5c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0 3.5-2.4 5-1" /><path d="M2 18.5c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0 3.5-2.4 5-1" /></g>,
};

export const ELEMENT_NAME: Record<Element, string> = {
  [Element.None]: 'Nötr', [Element.Lightning]: 'Yıldırım', [Element.Fire]: 'Ateş', [Element.Ice]: 'Buz', [Element.Shadow]: 'Gölge', [Element.Light]: 'Işık',
  [Element.Gravity]: 'Yerçekimi', [Element.Wind]: 'Rüzgâr', [Element.Time]: 'Zaman', [Element.Tech]: 'Teknoloji', [Element.Spirit]: 'Ruh', [Element.Blood]: 'Kan', [Element.Water]: 'Su',
};

export function ElementIcon({ el, size = 20, color, style }: { el: Element; size?: number; color?: string; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: color ?? ELEMENT_COLORS[el][0], flex: 'none', ...style }} aria-label={ELEMENT_NAME[el]}>
      {ELEMENT_GLYPH[el]}
    </svg>
  );
}

// ─────────────────────────── Yetenek etki glifleri (48×48 kutu) ───────────────────────────
type EffectKind = AbilityDef['effects'][number]['type'];
const EFFECT_GLYPH: Partial<Record<EffectKind, ReactNode>> = {
  dash: <g><path d="M30 10l12 14-12 14v-8H14v-12h16z" /><path d="M4 18h7M2 24h8M4 30h7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></g>,
  blink: <g><circle cx="12" cy="30" r="4" opacity=".35" /><circle cx="20" cy="25" r="3" opacity=".55" /><circle cx="27" cy="21" r="2.4" opacity=".75" /><path d="M36 6l2.5 7.5L46 16l-7.5 2.5L36 26l-2.5-7.5L26 16l7.5-2.5z" /></g>,
  rewind: <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 24a14 14 0 1 0 4.1-9.9" /><path d="M8 8v8h8" /><path d="M24 15v9l6 4" /></g>,
  leap: <g><path d="M24 4l12 14h-8v12h-8V18h-8z" /><path d="M10 38c4-3 9-4.5 14-4.5S34 35 38 38" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><ellipse cx="24" cy="42" rx="12" ry="2.4" opacity=".4" /></g>,
  instant_throw: <g><circle cx="31" cy="24" r="10" /><path d="M4 18h14M2 24h14M4 30h14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" /><path d="M25 18c3 2 3 10 0 12M37 18c-3 2-3 10 0 12" fill="none" stroke="#000" strokeOpacity=".35" strokeWidth="1.6" /></g>,
  empower: <g><circle cx="24" cy="26" r="9" /><path d="M24 4l3 8h-6zM40 14l-4.6 7.2-3-5.2zM8 14l7.6 2-3 5.2zM44 32l-8.4-.4 1.6-5.8zM4 32l6.8-6.2 1.6 5.8z" /><circle cx="24" cy="26" r="14" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" /></g>,
  multi_throw: <g><circle cx="14" cy="30" r="6.5" /><circle cx="26" cy="18" r="6.5" /><circle cx="38" cy="30" r="6.5" /><path d="M8 42l6-6M26 42v-8M44 42l-6-6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></g>,
  zone: <g><circle cx="24" cy="26" r="17" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="24" cy="26" r="10" opacity=".45" /><circle cx="24" cy="26" r="4" /><path d="M24 2v6M24 44v-6M2 26h6M46 26h-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></g>,
  wall: <g><path d="M4 14h40v8H4zM4 24h18v8H4zM24 24h20v8H24zM4 34h40v8H4z" /><path d="M14 6v6M24 4v8M34 6v6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></g>,
  aoe: <g><path d="M24 4l4.4 10.6L39 9.4l-5.2 10.6L44 24l-10.2 4 5.2 10.6-10.6-5.2L24 44l-4.4-10.6L9 38.6l5.2-10.6L4 24l10.2-4L9 9.4l10.6 5.2z" /><circle cx="24" cy="24" r="6" fill="#fff" fillOpacity=".6" /></g>,
  heal: <g><path d="M19 6h10v13h13v10H29v13H19V29H6V19h13z" /><circle cx="38" cy="10" r="3" opacity=".6" /><circle cx="10" cy="38" r="2.4" opacity=".6" /></g>,
  shield: <path d="M24 3l17 6v12c0 11-7.4 19.5-17 24C14.4 40.5 7 32 7 21V9zm0 7.5l-10 3.6V21c0 7.2 4.4 13.2 10 16.4z" />,
  status_self: <g><circle cx="24" cy="12" r="5.5" /><path d="M14 44l3-18-5 4-3-3 9-9h12l9 9-3 3-5-4 3 18h-6l-2-10-2 10z" /><path d="M6 10c2-4 5-6 8-7M42 10c-2-4-5-6-8-7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></g>,
  pull_ball: <g><circle cx="24" cy="24" r="7" /><path d="M6 10l9 9M42 10l-9 9M6 38l9-9M42 38l-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><path d="M11 18v-3h3M37 18v-3h-3M11 30v3h3M37 30v3h-3" fill="none" stroke="currentColor" strokeWidth="2.4" /></g>,
  clone: <g><circle cx="17" cy="12" r="5" opacity=".45" /><path d="M8 42l2-16h14l2 16z" opacity=".45" /><circle cx="31" cy="12" r="5" /><path d="M22 42l2-16h14l2 16z" /></g>,
  counter_stance: <g><path d="M8 34L34 8l6 6L14 40z" /><path d="M40 34L28 22M34 40l-6-6" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" /><path d="M4 44l6-6" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></g>,
  mark_target: <g fill="none" stroke="currentColor" strokeWidth="3"><circle cx="24" cy="24" r="15" /><circle cx="24" cy="24" r="6" fill="currentColor" /><path d="M24 2v10M24 36v10M2 24h10M36 24h10" strokeLinecap="round" /></g>,
  pass_empower: <g><circle cx="10" cy="34" r="6" /><circle cx="38" cy="14" r="6" opacity=".7" /><path d="M14 28C20 16 26 14 32 14" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="4 3" /><path d="M30 34l4-8 4 8h-3v8h-2v-8z" /></g>,
};

function primaryEffect(a: AbilityDef): EffectKind {
  const e = a.effects.find((x) => x.type !== 'hp_cost' && x.type !== 'status_self') ?? a.effects[0];
  return e?.type ?? 'aoe';
}

const SLOT_FRAME = [
  'M24 2a22 22 0 1 1 0 44a22 22 0 1 1 0-44z',                                     // Q: daire
  'M24 1.5L46.5 24 24 46.5 1.5 24z',                                               // E: elmas
  'M24 1.5l19.5 11.25v22.5L24 46.5 4.5 35.25v-22.5z',                              // F: altıgen
  'M24 0l6.2 14.6L46 12l-8.6 12L46 36l-15.8-2.6L24 48l-6.2-14.6L2 36l8.6-12L2 12l15.8 2.6z', // R: yıldız
];

/** Yetenek ikonu: slot çerçevesi + element renk geçişi + etki glifi + köşede element rozeti. */
export function AbilityIcon({ ability, size = 48, dim = false }: { ability: AbilityDef; size?: number; dim?: boolean }) {
  const id = useId().replace(/:/g, '');
  const [c1, c2] = ELEMENT_COLORS[ability.element] ?? ELEMENT_COLORS[Element.None];
  const slot = ability.slot;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ flex: 'none', filter: dim ? 'grayscale(.85) brightness(.6)' : undefined }} aria-label={ability.name}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient>
        <radialGradient id={`r${id}`} cx=".5" cy=".4" r=".7"><stop offset="0" stopColor="#1c1f3a" /><stop offset="1" stopColor="#07081a" /></radialGradient>
        <clipPath id={`c${id}`}><path d={SLOT_FRAME[slot]} /></clipPath>
      </defs>
      <path d={SLOT_FRAME[slot]} fill={`url(#r${id})`} />
      <g clipPath={`url(#c${id})`}>
        <circle cx="24" cy="24" r="20" fill={c1} opacity=".14" />
        <g transform={slot === 3 ? 'translate(9.6 9.6) scale(.6)' : 'translate(7.2 7.2) scale(.7)'} fill={`url(#g${id})`} color={c1} style={{ color: c1 }}>{EFFECT_GLYPH[primaryEffect(ability)]}</g>
      </g>
      <path d={SLOT_FRAME[slot]} fill="none" stroke={`url(#g${id})`} strokeWidth={slot === 3 ? 2 : 2.4} />
      {slot !== 3 && (
        <g transform="translate(31 31) scale(.6)" color={c2}>
          <circle cx="12" cy="12" r="12" fill="#07081a" stroke={c1} strokeWidth="1.6" />
          <g transform="translate(4 4) scale(.66)" fill="currentColor" style={{ color: c1 }}>{ELEMENT_GLYPH[ability.element]}</g>
        </g>
      )}
    </svg>
  );
}

/** Pasif ikonu: karakter elementinin glifi, altıgen olmayan yuvarlatılmış kare çerçeve. */
export function PassiveIcon({ el, size = 40 }: { el: Element; size?: number }) {
  const id = useId().replace(/:/g, '');
  const [c1, c2] = ELEMENT_COLORS[el];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ flex: 'none' }}>
      <defs><linearGradient id={`p${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient></defs>
      <rect x="2" y="2" width="44" height="44" rx="12" fill="#0b0d22" stroke={`url(#p${id})`} strokeWidth="2.4" strokeDasharray="5 3" />
      <g transform="translate(10 10) scale(1.17)" fill={`url(#p${id})`} style={{ color: c1 }}>{ELEMENT_GLYPH[el]}</g>
    </svg>
  );
}

// ─────────────────────────── Rütbe rozetleri ───────────────────────────
const RANK_SHAPE: Record<string, string> = {
  bronze: 'M24 4l16 6v14c0 9-7 16-16 20C15 40 8 33 8 24V10z',
  silver: 'M24 3l18 7v14c0 10-8 17-18 21C14 41 6 34 6 24V10z',
  gold: 'M24 2l19 7.5v14.5c0 10.5-8.5 18-19 22-10.5-4-19-11.5-19-22V9.5z',
  platinum: 'M24 2l10 6h10v12l4 8-4 8v8H34l-10 6-10-6H4v-8l-4-8 4-8V8h10z',
  diamond: 'M14 4h20l12 14-22 28L2 18z',
  master: 'M24 1l6 10 12-4-4 12 9 7-11 3 1 12-13-6-13 6 1-12-11-3 9-7-4-12 12 4z',
  grandmaster: 'M24 0l7 9 11-3-2 12 8 8-10 6 1 13-13-4-13 4 1-13-10-6 8-8-2-12 11 3z',
  legend: 'M24 0l5 8 9-6 1 11 10 1-6 9 8 5-10 4 3 10-10-3-4 10-6-8-6 8-4-10-10 3 3-10-10-4 8-5-6-9 10-1 1-11 9 6z',
};

export function RankIcon({ id, color, size = 32, division = 0 }: { id: string; color: string; size?: number; division?: number }) {
  const gid = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" style={{ flex: 'none' }}>
      <defs><linearGradient id={`k${gid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".85" /><stop offset=".35" stopColor={color} /><stop offset="1" stopColor={color} stopOpacity=".55" /></linearGradient></defs>
      <path d={RANK_SHAPE[id] ?? RANK_SHAPE.bronze} fill={`url(#k${gid})`} stroke="#0a0b18" strokeWidth="1.8" strokeLinejoin="round" />
      <path d={RANK_SHAPE[id] ?? RANK_SHAPE.bronze} fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth=".8" transform="translate(4.8 4.8) scale(.8)" />
      {division > 0 && Array.from({ length: 4 - division }, (_, i) => <rect key={i} x={24 - (4 - division) * 3.5 + i * 7 + 0.5} y="21" width="5" height="9" rx="1" fill="#0a0b18" opacity=".75" />)}
    </svg>
  );
}

// ─────────────────────────── Arayüz ikonları ───────────────────────────
const UI: Record<string, ReactNode> = {
  home: <path d="M12 3l9 8h-3v9h-4.5v-6h-3v6H6v-9H3z" />,
  play: <path d="M7 4l13 8-13 8z" />,
  shop: <path d="M4 7h16l-1.5 13h-13zM8.5 7a3.5 3.5 0 0 1 7 0h-1.6a1.9 1.9 0 0 0-3.8 0z" />,
  pass: <path d="M4 5h16v4a3 3 0 0 0 0 6v4H4v-4a3 3 0 0 0 0-6zm6 3v2h4V8zm0 4v2h4v-2z" />,
  profile: <path d="M12 3a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm-8 18c0-4.4 3.6-7 8-7s8 2.6 8 7z" />,
  trophy: <path d="M7 3h10v2h4v3a4 4 0 0 1-4.3 4A5 5 0 0 1 13 14.9V18h3v3H8v-3h3v-3.1A5 5 0 0 1 7.3 12 4 4 0 0 1 3 8V5h4zm-2 4v1a2 2 0 0 0 2 2zm14 0h-2v3a2 2 0 0 0 2-2z" />,
  settings: <path d="M10.3 2h3.4l.5 2.7 1.9.8 2.3-1.6 2.4 2.4-1.6 2.3.8 1.9 2.7.5v3.4l-2.7.5-.8 1.9 1.6 2.3-2.4 2.4-2.3-1.6-1.9.8-.5 2.7h-3.4l-.5-2.7-1.9-.8-2.3 1.6-2.4-2.4 1.6-2.3-.8-1.9L2 13.7v-3.4l2.7-.5.8-1.9L3.9 5.6l2.4-2.4 2.3 1.6 1.9-.8zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z" />,
  friends: <path d="M9 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm7.5 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM2 19c0-3.6 3.1-6 7-6s7 2.4 7 6zm15.2 0c0-2-.7-3.7-2-4.9.5-.1 1-.1 1.3-.1 3.2 0 5.5 2 5.5 5z" />,
  close: <path d="M5.6 4.2L12 10.6l6.4-6.4 1.4 1.4-6.4 6.4 6.4 6.4-1.4 1.4-6.4-6.4-6.4 6.4-1.4-1.4 6.4-6.4-6.4-6.4z" />,
  back: <path d="M14.5 4l1.5 1.5L9.5 12l6.5 6.5-1.5 1.5-8-8z" />,
  lock: <path d="M7 10V8a5 5 0 0 1 10 0v2h2v11H5V10zm2 0h6V8a3 3 0 0 0-6 0z" />,
  coin: <g><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5l1.6 3.6 3.9.4-2.9 2.6.8 3.9L12 15l-3.4 2 .8-3.9-2.9-2.6 3.9-.4z" fill="#000" fillOpacity=".35" /></g>,
  star: <path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.2 5.8 20.9l1.6-7L2 9.2l7.1-.6z" />,
  chat: <path d="M4 4h16v11H9l-5 4z" />,
  mic: <path d="M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM6 10h2a4 4 0 0 0 8 0h2a6 6 0 0 1-5 5.9V19h3v2H8v-2h3v-3.1A6 6 0 0 1 6 10z" />,
  eye: <path d="M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z" />,
  replay: <path d="M12 4a8 8 0 1 1-7.6 10.5l1.9-.6A6 6 0 1 0 7.8 7.8L10 10H4V4l2.4 2.4A8 8 0 0 1 12 4zm-1.5 4.5l5 3.5-5 3.5z" />,
  plus: <path d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z" />,
  check: <path d="M9.5 16.2L4.8 11.5l-1.4 1.4 6.1 6.1L21 7.5l-1.4-1.4z" />,
  crown: <path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z" />,
  bot: <path d="M11 2h2v3h4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h4zM8.5 10a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM9 15v1.5h6V15zM1 10h2v5H1zm20 0h2v5h-2z" />,
  globe: <path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1.8 2.3A8 8 0 0 0 4.1 11H8c.2-2.7.9-5 2.2-6.7zm3.6 0C15.1 6 15.8 8.3 16 11h3.9a8 8 0 0 0-6.1-6.7zM10 11h4c-.2-2.6-1-4.8-2-6.2-1 1.4-1.8 3.6-2 6.2zm-5.9 2a8 8 0 0 0 6.1 6.7C8.9 18 8.2 15.7 8 13zm5.9 0c.2 2.6 1 4.8 2 6.2 1-1.4 1.8-3.6 2-6.2zm6 0c-.2 2.7-.9 5-2.2 6.7a8 8 0 0 0 6.1-6.7z" />,
  logout: <path d="M10 3h9v18h-9v-2h7V5h-7zM8.5 7.5L10 9l-2 2h8v2H8l2 2-1.5 1.5L4 12z" />,
  gamepad: <path d="M7 6h10a5 5 0 0 1 4.9 6l-1 5a2.5 2.5 0 0 1-4.3 1.2L14.5 16h-5l-2.1 2.2A2.5 2.5 0 0 1 3.1 17l-1-5A5 5 0 0 1 7 6zm0 3v1.5H5.5v2H7V14h2v-1.5h1.5v-2H9V9zm9 0a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 16 9zm2.5 2.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z" />,
  keyboard: <path d="M2 6h20v12H2zm2 2v2h2V8zm3 0v2h2V8zm3 0v2h2V8zm3 0v2h2V8zm3 0v2h4V8zM4 11v2h3v-2zm4 0v2h2v-2zm3 0v2h2v-2zm3 0v2h2v-2zm3 0v2h3v-2zM6 14v2h12v-2z" />,
  volume: <path d="M3 9h4l5-4v14l-5-4H3zm12.5-1.5a6 6 0 0 1 0 9l-1.4-1.4a4 4 0 0 0 0-6.2zm2.8-2.8a10 10 0 0 1 0 14.6l-1.4-1.4a8 8 0 0 0 0-11.8z" />,
  monitor: <path d="M2 4h20v13H13v2h4v2H7v-2h4v-2H2zm2 2v9h16V6z" />,
  info: <path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1 8v7h2v-7zm0-4v2h2V6z" />,
  swords: <path d="M3 3h4l9 9-2 2-9-9zM21 3v4l-6.5 6.5-2-2L19 5zM5 15l4 4-2 2-1-1-2 2-2-2 2-2-1-1zm14 0l2 2-1 1 2 2-2 2-2-2-1 1-2-2z" />,
  link: <path d="M10.6 13.4a4 4 0 0 1 0-5.6l3-3a4 4 0 0 1 5.6 5.6l-1.5 1.5-1.4-1.4 1.5-1.5a2 2 0 0 0-2.8-2.8l-3 3a2 2 0 0 0 0 2.8zm2.8-2.8a4 4 0 0 1 0 5.6l-3 3a4 4 0 0 1-5.6-5.6l1.5-1.5 1.4 1.4-1.5 1.5a2 2 0 0 0 2.8 2.8l3-3a2 2 0 0 0 0-2.8z" />,
  flag: <path d="M5 3h2v18H5zm3 1h11l-2.5 4L19 12H8z" />,
};
export type UiIconName = keyof typeof UI;

export function Icon({ name, size = 18, color, style }: { name: UiIconName; size?: number; color?: string; style?: CSSProperties }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color, flex: 'none', ...style }} aria-hidden>{UI[name]}</svg>;
}

// ─────────────────────────── Logo ───────────────────────────
/** Oyun logosu: hız çizgili enerji topu amblemi + iki satırlı yazı. */
export function Logo({ width = 420, compact = false }: { width?: number; compact?: boolean }) {
  const id = useId().replace(/:/g, '');
  if (compact) return <LogoMark size={width} />;
  return (
    <svg width={width} viewBox="0 0 520 180" style={{ display: 'block', overflow: 'visible' }} aria-label="YAKAR TOP: OVERDRIVE">
      <defs>
        <linearGradient id={`t${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset=".55" stopColor="#c9f6ff" /><stop offset="1" stopColor="#45f0ff" /></linearGradient>
        <linearGradient id={`o${id}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#ff3d8a" /><stop offset=".5" stopColor="#ffd23f" /><stop offset="1" stopColor="#ff3d8a" /></linearGradient>
        <filter id={`s${id}`} x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="5" stdDeviation="0" floodColor="#0a0420" floodOpacity="1" /><feDropShadow dx="0" dy="0" stdDeviation="6" floodColor="#45f0ff" floodOpacity=".45" /></filter>
      </defs>
      <g transform="translate(6 18)"><LogoMarkPaths id={id} /></g>
      <g filter={`url(#s${id})`} transform="skewX(-12)">
        <text x="190" y="88" fontFamily="'Arial Black','Segoe UI Black',Impact,sans-serif" fontWeight="900" fontSize="74" fill={`url(#t${id})`} stroke="#0a0420" strokeWidth="3" paintOrder="stroke" letterSpacing="1">YAKAR TOP</text>
        <rect x="186" y="104" width="318" height="50" rx="4" fill="#0a0420" />
        <text x="198" y="145" fontFamily="'Arial Black','Segoe UI Black',Impact,sans-serif" fontWeight="900" fontSize="44" fill={`url(#o${id})`} letterSpacing="5">OVERDRIVE</text>
      </g>
    </svg>
  );
}

function LogoMarkPaths({ id }: { id: string }) {
  return (
    <g>
      <defs>
        <radialGradient id={`b${id}`} cx=".38" cy=".32" r=".75"><stop offset="0" stopColor="#ffffff" /><stop offset=".35" stopColor="#ffd23f" /><stop offset=".8" stopColor="#ff5a1f" /><stop offset="1" stopColor="#b3122e" /></radialGradient>
      </defs>
      <path d="M8 62h44M0 82h52M10 102h40" stroke="#45f0ff" strokeWidth="9" strokeLinecap="round" />
      <path d="M8 62h44M0 82h52M10 102h40" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
      <circle cx="112" cy="82" r="64" fill="#0a0420" />
      <circle cx="112" cy="82" r="56" fill={`url(#b${id})`} />
      <path d="M62 66c30 10 70 10 100 0M62 98c30-10 70-10 100 0" fill="none" stroke="#0a0420" strokeWidth="6" />
      <path d="M112 26c-14 18-14 94 0 112" fill="none" stroke="#0a0420" strokeWidth="6" />
      <path d="M128 18l-16 52h18l-12 46" fill="none" stroke="#ffffff" strokeWidth="5" strokeLinejoin="round" opacity=".9" />
    </g>
  );
}

export function LogoMark({ size = 64 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return <svg width={size} height={size} viewBox="-4 14 184 136" aria-label="YAKAR TOP"><LogoMarkPaths id={id} /></svg>;
}
