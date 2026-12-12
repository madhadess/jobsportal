import { createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto';

/** HS256 JWT (RFC 7519) — node:crypto ile, harici bağımlılık olmadan. */
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export interface AccessClaims {
  sub: number;            // kullanıcı id
  name: string;
  role: 'player' | 'moderator' | 'admin' | 'superadmin';
  guest: boolean;
  kind: 'game' | 'admin';
  sid: string;            // oturum id ilk 16 hex (iptal kontrolü için)
  iat: number;
  exp: number;
}

export function signToken(claims: Omit<AccessClaims, 'iat' | 'exp'>, secret: string, ttlSec: number): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64u(JSON.stringify({ ...claims, iat: now, exp: now + ttlSec }));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyToken(token: unknown, secret: string, kind: 'game' | 'admin'): AccessClaims | null {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  const expect = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  let got: Buffer;
  try { got = Buffer.from(s, 'base64url'); } catch { return null; }
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return null;
  try {
    const head = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    if (head.alg !== 'HS256') return null;
    const c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as AccessClaims;
    if (typeof c.exp !== 'number' || c.exp < Date.now() / 1000) return null;
    if (c.kind !== kind) return null;
    return c;
  } catch { return null; }
}

export const newRefreshToken = (): string => randomBytes(32).toString('base64url');
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
export const randomId = (bytes = 16): string => randomBytes(bytes).toString('hex');
