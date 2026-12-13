import { z } from 'zod';
import { pool, one, TZ } from './db.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg) => new HttpError(400, msg);
export const forbidden = (msg = 'You do not have access to this') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

export const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw bad(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
};

/** Optional field: '' and null both mean "not set". */
export const opt = (schema) => z.preprocess((v) => (v === '' || v === undefined ? null : v), schema.nullable()).optional();
export const date = z.iso.date();
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'use HH:MM');
export const id = z.coerce.number().int().positive();
export const paise = z.coerce.number().int().min(0).max(1_000_000_000_00);
export const text = (max = 500) => z.string().trim().min(1).max(max);

/** Today's date (YYYY-MM-DD) in the academy timezone. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

export const money = (p) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

export async function audit(user, action, entity, entityId, detail, db = pool) {
  await db.query('INSERT INTO audit_logs (user_id, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5)', [
    user?.id ?? null, action, entity, entityId == null ? null : String(entityId), detail ?? null,
  ]);
}

/** Build and run an UPDATE from a validated object. Keys come from zod schemas, never raw input. */
export async function update(table, rowId, data, db = pool) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  if (!keys.length) return one(`SELECT * FROM ${table} WHERE id=$1`, [rowId], db);
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
  return one(`UPDATE ${table} SET ${sets} WHERE id=$1 RETURNING *`, [rowId, ...keys.map((k) => data[k])], db);
}

export async function insert(table, data, db = pool) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  return one(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    keys.map((k) => data[k]),
    db,
  );
}

export const settings = async (db = pool) =>
  Object.fromEntries((await db.query('SELECT key, value FROM settings')).rows.map((r) => [r.key, r.value]));
