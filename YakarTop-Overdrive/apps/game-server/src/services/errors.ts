import { exec, json } from '../db/pool';

let recent = 0, windowStart = Date.now();
/** Hata kaydı (DB). Sel koruması: dakikada en fazla 120 kayıt. */
export async function logError(source: 'server' | 'client' | 'room', level: 'warn' | 'error' | 'fatal', message: string, stack?: string, context?: unknown, userId?: number | null): Promise<void> {
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; recent = 0; }
  if (++recent > 120) return;
  try {
    await exec('INSERT INTO error_logs (source, level, message, stack, context, user_id) VALUES (?, ?, ?, ?, ?, ?)',
      [source, level, message.slice(0, 500), stack?.slice(0, 8000) ?? null, context === undefined ? null : json(context).slice(0, 8000), userId ?? null]);
  } catch (e) {
    console.error('[errors] kayıt yazılamadı', e);
  }
}
