import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { config } from '../config';
import { authenticate, AuthError, type UserRow, roleAtLeast, type Role } from '../services/accounts';
import type { AccessClaims } from '../auth/tokens';
import { hit } from '../security/rateLimit';
import { ValidationError } from '../security/validate';
import { ShopError } from '../services/shop';
import { SocialError } from '../services/social';
import { TournamentError } from '../services/tournaments';
import { logError } from '../services/errors';
import { metrics } from '../monitoring/metrics';

export interface AuthedRequest extends Request { user: UserRow; claims: AccessClaims }

export const clientIp = (req: Request): string => (req.ip ?? req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');

/** Güvenlik başlıkları (helmet benzeri, bağımlılıksız). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

export function cors(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin && (config.corsOrigins.includes(origin) || (!config.production && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token, X-Client');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  next();
}

export function rateLimit(name: string, limit: number, windowMs: number, by: 'ip' | 'user' = 'ip'): RequestHandler {
  return async (req, res, next) => {
    const key = by === 'user' && (req as AuthedRequest).user ? `u${(req as AuthedRequest).user.id}` : clientIp(req);
    const r = await hit(`${name}:${key}`, limit, windowMs);
    res.setHeader('X-RateLimit-Remaining', String(r.remaining));
    if (!r.ok) {
      res.setHeader('Retry-After', String(Math.ceil(r.retryMs / 1000)));
      res.status(429).json({ error: 'Çok fazla istek. Lütfen biraz bekle.' });
      return;
    }
    next();
  };
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : undefined;
  try {
    const { user, claims } = await authenticate(token, 'game');
    (req as AuthedRequest).user = user;
    (req as AuthedRequest).claims = claims;
    next();
  } catch (e) {
    const ae = e as AuthError;
    res.status(ae.status ?? 401).json({ error: ae.message, code: ae.code ?? 'auth' });
  }
};

export const optionalAuth: RequestHandler = async (req, _res, next) => {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) {
    try { const { user, claims } = await authenticate(h.slice(7), 'game'); (req as AuthedRequest).user = user; (req as AuthedRequest).claims = claims; } catch { /* anonim */ }
  }
  next();
};

export function requireRegistered(req: Request, res: Response, next: NextFunction): void {
  if ((req as AuthedRequest).user?.is_guest) { res.status(403).json({ error: 'Bu işlem için kayıtlı hesap gerekli', code: 'guest' }); return; }
  next();
}

/** Yönetim paneli: httpOnly çerezdeki yönetici belirteci + çift gönderimli CSRF belirteci. */
export function requireAdmin(min: Role): RequestHandler {
  return async (req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies.yt_admin;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const csrf = req.headers['x-csrf-token'];
      if (!csrf || csrf !== cookies.yt_csrf) { res.status(403).json({ error: 'CSRF doğrulaması başarısız' }); return; }
    }
    try {
      const { user, claims } = await authenticate(token, 'admin');
      if (!roleAtLeast(user.role, min)) { res.status(403).json({ error: 'Bu işlem için yetkin yok' }); return; }
      (req as AuthedRequest).user = user;
      (req as AuthedRequest).claims = claims;
      next();
    } catch (e) {
      const ae = e as AuthError;
      res.status(ae.status ?? 401).json({ error: ae.message });
    }
  };
}

export function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* bozuk çerez */ }
  }
  return out;
}

export function cookie(name: string, value: string, opts: { httpOnly: boolean; maxAgeSec: number; path?: string }): string {
  return [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path ?? '/'}`, `Max-Age=${opts.maxAgeSec}`, 'SameSite=Strict', opts.httpOnly ? 'HttpOnly' : '', config.production ? 'Secure' : '']
    .filter(Boolean).join('; ');
}

/** Merkezi hata işleyici — iç ayrıntılar istemciye sızdırılmaz. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ValidationError) { res.status(400).json({ error: err.message, field: err.field }); return; }
  if (err instanceof AuthError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
  if (err instanceof ShopError || err instanceof SocialError || err instanceof TournamentError) { res.status(err.status).json({ error: err.message }); return; }
  if ((err as { type?: string })?.type === 'entity.too.large') { res.status(413).json({ error: 'İstek çok büyük' }); return; }
  if ((err as { type?: string })?.type === 'entity.parse.failed') { res.status(400).json({ error: 'Geçersiz JSON' }); return; }
  metrics.httpErrors++;
  const e = err as Error;
  console.error('[http]', req.method, req.path, e);
  void logError('server', 'error', `${req.method} ${req.path}: ${e?.message ?? String(err)}`, e?.stack, undefined, (req as AuthedRequest).user?.id);
  res.status(500).json({ error: 'Sunucu hatası' });
}
