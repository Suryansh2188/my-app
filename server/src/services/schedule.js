import { one, rows } from '../db.js';
import { conflict, today } from '../util.js';

export const addDays = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** Create class sessions from each active batch's weekly timetable. Idempotent. */
export async function generateSessions(from = today(), to = addDays(today(), 13), batchId = null) {
  const r = await rows(
    `INSERT INTO class_sessions (batch_id, day, origin_day, start_time, end_time, instructor_id)
     SELECT b.id, d::date, d::date, b.start_time, b.end_time, b.instructor_id
     FROM batches b
     CROSS JOIN generate_series($1::date, $2::date, interval '1 day') d
     WHERE b.active AND EXTRACT(DOW FROM d)::int = ANY(b.days) AND ($3::int IS NULL OR b.id = $3)
     ON CONFLICT (batch_id, origin_day) DO NOTHING RETURNING id`,
    [from, to, batchId],
  );
  return r.length;
}

/** An instructor cannot teach two batches whose weekly slots overlap. */
export async function assertNoBatchConflict({ id = 0, instructor_id, days, start_time, end_time }, db) {
  if (!instructor_id) return;
  const clash = await one(
    `SELECT name FROM batches WHERE active AND id <> $1 AND instructor_id = $2
       AND days && $3::int[] AND start_time < $5::time AND end_time > $4::time LIMIT 1`,
    [id, instructor_id, days, start_time, end_time], db,
  );
  if (clash) throw conflict(`Instructor already teaches "${clash.name}" at that time`);
}

export async function assertNoSessionConflict({ id, batch_id, instructor_id, day, start_time, end_time }, db) {
  const clash = await one(
    `SELECT b.name FROM class_sessions c JOIN batches b ON b.id = c.batch_id
     WHERE c.id <> $1 AND c.status <> 'cancelled' AND c.day = $2 AND c.start_time < $4::time AND c.end_time > $3::time
       AND (c.batch_id = $5 OR c.instructor_id = $6) LIMIT 1`,
    [id, day, start_time, end_time, batch_id, instructor_id], db,
  );
  if (clash) throw conflict(`Clashes with a "${clash.name}" class at that time`);
}

/** Refresh not-yet-held sessions after a timetable change. */
export async function rebuildFutureSessions(batchId) {
  await rows(
    `DELETE FROM class_sessions c WHERE batch_id=$1 AND day > CURRENT_DATE AND status='scheduled' AND day = origin_day
     AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = c.id)`,
    [batchId],
  );
  await generateSessions(today(), addDays(today(), 13), batchId);
}
