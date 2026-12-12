import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { config } from '../config';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = mysql.createPool({
      ...config.mysql, waitForConnections: true, queueLimit: 0, enableKeepAlive: true,
      timezone: 'Z', dateStrings: false, supportBigNumbers: true, bigNumberStrings: false, charset: 'utf8mb4',
      namedPlaceholders: false,
    });
  }
  return pool;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
type Conn = Pool | PoolConnection;

/** Parametreli SELECT — asla string birleştirme ile SQL kurulmaz. */
export async function query<T = Row>(sql: string, params: unknown[] = [], conn: Conn = getPool()): Promise<T[]> {
  const [rows] = await conn.query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

export async function one<T = Row>(sql: string, params: unknown[] = [], conn: Conn = getPool()): Promise<T | null> {
  const rows = await query<T>(sql, params, conn);
  return rows[0] ?? null;
}

export async function exec(sql: string, params: unknown[] = [], conn: Conn = getPool()): Promise<ResultSetHeader> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res;
}

export async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await getPool().getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) { await pool.end(); pool = null; }
}

export const json = (v: unknown): string => JSON.stringify(v);
export const parseJson = <T>(v: unknown, d: T): T => {
  if (v === null || v === undefined) return d;
  if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return d; } }
  return v as T;
};
