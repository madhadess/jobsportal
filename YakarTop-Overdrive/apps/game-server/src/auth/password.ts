import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

const N = 16384, R = 8, P = 1, KEYLEN = 64;

function scryptAsync(pw: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((res, rej) => scrypt(pw, salt, KEYLEN, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const k = await scryptAsync(pw.normalize('NFKC'), salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${k.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) { await scryptAsync('dummy', randomBytes(16), N, R, P); return false; } // zamanlama eşitleme
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
  const k = await scryptAsync(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), Number(n), Number(r), Number(p));
  const h = Buffer.from(hash, 'base64');
  return h.length === k.length && timingSafeEqual(h, k);
}

/** Parola politikası: 8-128 karakter, en az bir harf ve bir rakam. */
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string') return 'Parola gerekli';
  if (pw.length < 8) return 'Parola en az 8 karakter olmalı';
  if (pw.length > 128) return 'Parola çok uzun';
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(pw) || !/\d/.test(pw)) return 'Parola harf ve rakam içermeli';
  return null;
}
