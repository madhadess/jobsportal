import { readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../config';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? resolve(here, '../../../../database/migrations');

/** Uygulanmamış migrasyonları sırayla uygular (her dosya bir transaction değildir: MySQL DDL otomatik commit eder). */
export async function migrate(log = console.log): Promise<string[]> {
  const conn = await mysql.createConnection({ ...config.mysql, multipleStatements: true });
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(64) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    const [rows] = await conn.query('SELECT version FROM schema_migrations');
    const done = new Set((rows as { version: string }[]).map((r) => r.version));
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    const applied: string[] = [];
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = readFileSync(resolve(MIGRATIONS_DIR, f), 'utf8');
      log(`[migrate] uygulanıyor: ${f}`);
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
      applied.push(f);
    }
    if (!applied.length) log('[migrate] şema güncel');
    return applied;
  } finally {
    await conn.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  migrate().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
