/** Küçük, bağımlılıksız giriş doğrulayıcıları (REST gövdeleri ve oda mesajları için). */
export class ValidationError extends Error { constructor(msg: string, public field?: string) { super(msg); } }

export function str(v: unknown, field: string, opts: { min?: number; max: number; pattern?: RegExp; optional?: boolean }): string {
  if (v === undefined || v === null || v === '') { if (opts.optional) return ''; throw new ValidationError(`${field} gerekli`, field); }
  if (typeof v !== 'string') throw new ValidationError(`${field} metin olmalı`, field);
  const s = v.trim();
  if (s.length < (opts.min ?? 0)) throw new ValidationError(`${field} en az ${opts.min} karakter olmalı`, field);
  if (s.length > opts.max) throw new ValidationError(`${field} en fazla ${opts.max} karakter olabilir`, field);
  if (opts.pattern && !opts.pattern.test(s)) throw new ValidationError(`${field} geçersiz`, field);
  return s;
}

export function int(v: unknown, field: string, min: number, max: number, def?: number): number {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new ValidationError(`${field} tamsayı olmalı`, field);
  if (n < min || n > max) throw new ValidationError(`${field} ${min}-${max} aralığında olmalı`, field);
  return n;
}

export function oneOf<T extends string | number>(v: unknown, field: string, allowed: readonly T[], def?: T): T {
  if ((v === undefined || v === null) && def !== undefined) return def;
  if (!allowed.includes(v as T)) throw new ValidationError(`${field} geçersiz`, field);
  return v as T;
}

export function bool(v: unknown, def = false): boolean { return typeof v === 'boolean' ? v : def; }

export const USERNAME_RE = /^[A-Za-z0-9_ÇĞİÖŞÜçğıöşü]{3,16}$/u;
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,180}\.[^\s@]{2,24}$/;

const BANNED_WORDS = ['admin', 'moderator', 'yakartop', 'sistem', 'system'];
export function usernameProblem(name: string): string | null {
  if (!USERNAME_RE.test(name)) return 'Kullanıcı adı 3-16 karakter; harf, rakam ve _ içerebilir';
  const lc = name.toLocaleLowerCase('tr');
  if (BANNED_WORDS.some((w) => lc.includes(w))) return 'Bu kullanıcı adı ayrılmış';
  return null;
}

/** Sohbet metnini temizler: kontrol karakterleri, aşırı uzunluk, basit küfür maskesi. */
const PROFANITY = ['amk', 'aq', 'orospu', 'piç', 'sik', 'yarrak', 'fuck', 'shit', 'bitch', 'cunt'];
export function sanitizeChat(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  let t = s.replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, '').trim().slice(0, 140);
  if (!t) return null;
  for (const w of PROFANITY) t = t.replace(new RegExp(`(^|\\s)${w}(?=\\s|$)`, 'giu'), (m, pre: string) => pre + '*'.repeat(w.length));
  return t;
}
