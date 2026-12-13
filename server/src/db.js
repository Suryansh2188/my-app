import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

// Return DATE as 'YYYY-MM-DD' strings (no timezone shifting) and BIGINT/NUMERIC as numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, Number);
pg.types.setTypeParser(1700, Number);

export const TZ = process.env.ACADEMY_TZ || 'Asia/Kolkata';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://karate:karate@localhost:5432/karate',
  // CURRENT_DATE must mean "today at the academy".
  options: `-c timezone=${TZ}`,
});

export const query = (text, params) => pool.query(text, params);
export const rows = async (text, params, db = pool) => (await db.query(text, params)).rows;
export const one = async (text, params, db = pool) => (await db.query(text, params)).rows[0];

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function migrate() {
  const sql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}
