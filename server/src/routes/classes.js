// Batches, timetable and attendance.
import { Router } from 'express';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, time, id, paise, text, bad, forbidden, notFound, conflict, insert, update, audit, settings, today } from '../util.js';
import { allow, isAdmin, getStudent, instructorBatchSql, familyUserIds } from '../auth.js';
import { assertNoBatchConflict, assertNoSessionConflict, generateSessions, rebuildFutureSessions, addDays } from '../services/schedule.js';
import { notify, notifyFamily } from '../services/notify.js';

const batchSchema = z.object({
  name: text(80),
  age_group: opt(text(40)),
  skill_level: opt(text(40)),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'pick at least one day'),
  start_time: time,
  end_time: time,
  instructor_id: opt(id),
  capacity: z.coerce.number().int().min(1).max(500),
  monthly_fee: paise.default(0),
  active: z.boolean().default(true),
});

export const batchRouter = Router();

batchRouter.get('/', allow('instructor', 'accountant'), async (req, res) => {
  const params = [];
  let where = 'TRUE';
  if (req.user.role === 'instructor') { params.push(req.instructorId); where = `b.id IN (${instructorBatchSql('$1')})`; }
  res.json(await rows(
    `SELECT b.*, u.full_name AS instructor_name,
            (SELECT COUNT(*) FROM students s WHERE s.batch_id=b.id AND s.status='active') AS students
     FROM batches b LEFT JOIN instructors i ON i.id=b.instructor_id LEFT JOIN users u ON u.id=i.user_id
     WHERE ${where} ORDER BY b.active DESC, b.start_time, b.name`, params));
});

const checkTimes = (b) => { if (b.end_time.slice(0, 5) <= b.start_time.slice(0, 5)) throw bad('End time must be after start time'); };

batchRouter.post('/', allow(), async (req, res) => {
  const d = parse(batchSchema, req.body);
  checkTimes(d);
  const b = await tx(async (db) => {
    // Serialise timetable edits so two requests cannot both pass the clash check.
    await db.query('SELECT pg_advisory_xact_lock(1)');
    if (d.active) await assertNoBatchConflict(d, db);
    return insert('batches', d, db);
  });
  await generateSessions(today(), addDays(today(), 13), b.id);
  await audit(req.user, 'create', 'batch', b.id, d);
  res.status(201).json(b);
});

batchRouter.patch('/:id', allow(), async (req, res) => {
  const d = parse(batchSchema.partial(), req.body);
  // .partial() keeps defaults, so drop anything the caller did not send.
  for (const k of Object.keys(d)) if (!(k in req.body)) delete d[k];
  const bid = parse(id, req.params.id);
  const b = await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(1)');
    const old = await one('SELECT * FROM batches WHERE id=$1 FOR UPDATE', [bid], db);
    if (!old) throw notFound('Batch not found');
    const next = { ...old, ...d };
    checkTimes(next);
    if (next.active) await assertNoBatchConflict(next, db);
    const { n } = await one("SELECT COUNT(*) AS n FROM students WHERE batch_id=$1 AND status='active'", [bid], db);
    if (next.capacity < n) throw conflict(`${n} active students are already in this batch`);
    if (!next.active && n > 0) throw conflict('Move the active students out before closing this batch');
    return update('batches', bid, d, db);
  });
  if (['days', 'start_time', 'end_time', 'instructor_id', 'active'].some((k) => k in d)) await rebuildFutureSessions(bid);
  await audit(req.user, 'update', 'batch', bid, d);
  res.json(b);
});

export const sessionRouter = Router();

const SESSION_SQL = `
  SELECT c.*, b.name AS batch_name, u.full_name AS instructor_name, b.instructor_id AS batch_instructor_id
  FROM class_sessions c JOIN batches b ON b.id=c.batch_id
  LEFT JOIN instructors i ON i.id=c.instructor_id LEFT JOIN users u ON u.id=i.user_id`;

sessionRouter.get('/', async (req, res) => {
  const f = parse(z.object({ from: date.optional(), to: date.optional(), batch_id: id.optional() }), req.query);
  const from = f.from ?? today();
  const params = [from, f.to ?? addDays(from, 6)];
  const where = ['c.day BETWEEN $1 AND $2'];
  const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.batch_id) add('c.batch_id = ?', f.batch_id);
  const { role } = req.user;
  if (role === 'instructor') add('(c.instructor_id = ? OR b.instructor_id = ?)', req.instructorId);
  if (role === 'student') add('c.batch_id IN (SELECT batch_id FROM students WHERE user_id = ?)', req.user.id);
  if (role === 'parent') add('c.batch_id IN (SELECT s.batch_id FROM students s JOIN student_guardians g ON g.student_id=s.id WHERE g.user_id = ?)', req.user.id);
  res.json(await rows(`${SESSION_SQL} WHERE ${where.join(' AND ')} ORDER BY c.day, c.start_time LIMIT 1000`, params));
});

sessionRouter.post('/generate', allow(), async (req, res) => {
  const d = parse(z.object({ from: date, to: date }), req.body);
  if (d.to < d.from || d.to > addDays(d.from, 92)) throw bad('Pick a range of up to 3 months');
  res.json({ created: await generateSessions(d.from, d.to) });
});

/** Load a session the caller is allowed to run. */
async function ownSession(req, db, lock = false) {
  const s = await one(`${SESSION_SQL} WHERE c.id=$1 ${lock ? 'FOR UPDATE OF c' : ''}`, [parse(id, req.params.id)], db);
  if (!s) throw notFound('Class not found');
  if (!isAdmin(req.user) && !(req.user.role === 'instructor' && [s.instructor_id, s.batch_instructor_id].includes(req.instructorId))) throw forbidden('This is not your class');
  return s;
}

const notifyBatch = async (batchId, event, vars, key) => {
  const students = await rows("SELECT id FROM students WHERE batch_id=$1 AND status='active'", [batchId]);
  for (const s of students) await notify(await familyUserIds(s.id), event, vars, key);
};

// Reschedule, change instructor (substitute), cancel or restore one class.
sessionRouter.patch('/:id', allow(), async (req, res) => {
  const d = parse(z.object({
    day: date.optional(), start_time: time.optional(), end_time: time.optional(), instructor_id: id.optional(),
    status: z.enum(['scheduled', 'cancelled']).optional(), note: opt(text(300)),
  }), req.body);
  const { old, next } = await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(1)');
    const old = await ownSession(req, db, true);
    if (old.submitted_at) throw conflict('Attendance is already submitted for this class');
    const next = { ...old, ...d };
    if (next.end_time.slice(0, 5) <= next.start_time.slice(0, 5)) throw bad('End time must be after start time');
    if (next.status !== 'cancelled') await assertNoSessionConflict(next, db);
    await update('class_sessions', old.id, d, db);
    if (d.status === 'cancelled') await db.query("UPDATE attendance SET status='cancelled', method='system' WHERE session_id=$1", [old.id]);
    if (d.status === 'scheduled' && old.status === 'cancelled') await db.query("DELETE FROM attendance WHERE session_id=$1 AND status='cancelled'", [old.id]);
    await audit(req.user, 'update', 'session', old.id, d, db);
    return { old, next };
  });
  const cancelled = d.status === 'cancelled';
  const moved = next.day !== old.day || next.start_time !== old.start_time;
  if (cancelled || moved) {
    const detail = cancelled ? `${old.day} class is cancelled` : `moved from ${old.day} ${old.start_time.slice(0, 5)} to ${next.day} ${next.start_time.slice(0, 5)}`;
    await notifyBatch(old.batch_id, 'reschedule', { batch: old.batch_name, detail }, `session:${old.id}:${next.day}:${next.start_time}:${next.status}`);
  }
  res.json({ ok: true });
});

/** Students expected in a class: current active members plus anyone already marked. */
const roster = (session, db) => rows(
  `SELECT s.id, s.code, s.full_name, a.status, a.method,
          EXISTS (SELECT 1 FROM leave_requests l WHERE l.student_id=s.id AND l.status='approved' AND $3::date BETWEEN l.from_date AND l.to_date) AS on_leave
   FROM students s LEFT JOIN attendance a ON a.student_id=s.id AND a.session_id=$1
   WHERE (s.batch_id=$2 AND s.status='active' AND s.joining_date <= $3::date) OR a.session_id IS NOT NULL
   ORDER BY s.full_name`,
  [session.id, session.batch_id, session.day], db);

sessionRouter.get('/:id/attendance', allow('instructor'), async (req, res) => {
  const session = await ownSession(req);
  res.json({ session, students: await roster(session) });
});

/** Rule 4: after submission only admins, or the instructor within the edit window, may change it. */
async function assertMarkable(req, session, db) {
  if (session.status === 'cancelled') throw conflict('This class was cancelled');
  if (session.day > today()) throw bad('Attendance cannot be marked before the class date');
  if (session.submitted_at && !isAdmin(req.user)) {
    const hours = Number((await settings(db)).attendance_edit_hours);
    if (Date.now() - session.submitted_at.getTime() > hours * 3600_000) throw forbidden(`Attendance is locked ${hours} hours after submission. Ask an admin.`);
  }
}

async function mark(req, db, session, studentId, status, method) {
  const old = await one('SELECT status FROM attendance WHERE session_id=$1 AND student_id=$2', [session.id, studentId], db);
  if (old?.status === status) return false;
  await db.query(
    `INSERT INTO attendance (session_id, student_id, status, method, marked_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (session_id, student_id) DO UPDATE SET status=$3, method=$4, marked_by=$5, marked_at=now()`,
    [session.id, studentId, status, method, req.user.id]);
  if (old) await audit(req.user, 'edit_attendance', 'session', session.id, { student_id: studentId, from: old.status, to: status }, db);
  return true;
}

sessionRouter.post('/:id/attendance', allow('instructor'), async (req, res) => {
  const d = parse(z.object({ records: z.array(z.object({ student_id: id, status: z.enum(['present', 'absent', 'late', 'leave_approved']) })).min(1).max(500) }), req.body);
  const session = await tx(async (db) => {
    const session = await ownSession(req, db, true);
    await assertMarkable(req, session, db);
    const allowed = new Set((await roster(session, db)).map((s) => s.id));
    for (const r of d.records) {
      if (!allowed.has(r.student_id)) throw bad(`Student ${r.student_id} is not in this class`);
      await mark(req, db, session, r.student_id, r.status, 'manual');
    }
    await db.query("UPDATE class_sessions SET submitted_at=COALESCE(submitted_at, now()), status='completed' WHERE id=$1", [session.id]);
    return session;
  });
  for (const r of d.records.filter((x) => x.status === 'absent')) {
    await notifyFamily(r.student_id, 'absence', { batch: session.batch_name, date: session.day }, `absence:${session.id}:${r.student_id}`);
  }
  res.json({ ok: true });
});

sessionRouter.post('/:id/scan', allow('instructor'), async (req, res) => {
  const { token } = parse(z.object({ token: text(64) }), req.body);
  res.json(await tx(async (db) => {
    const session = await ownSession(req, db, true);
    await assertMarkable(req, session, db);
    if (session.day !== today()) throw bad('QR attendance works only on the day of the class');
    const student = await one("SELECT id, full_name, batch_id FROM students WHERE qr_token=$1 AND status='active'", [token], db);
    if (!student) throw bad('Unknown or inactive ID card');
    if (student.batch_id !== session.batch_id) throw bad(`${student.full_name} is not in this batch`);
    const existing = await one('SELECT status FROM attendance WHERE session_id=$1 AND student_id=$2', [session.id, student.id], db);
    if (existing && ['present', 'late'].includes(existing.status)) return { student: student.full_name, status: existing.status, already: true };
    const late = Number((await settings(db)).late_after_minutes);
    const { is_late } = await one('SELECT LOCALTIMESTAMP > ($1::date + $2::time + make_interval(mins => $3)) AS is_late', [session.day, session.start_time, late], db);
    const status = is_late ? 'late' : 'present';
    await mark(req, db, session, student.id, status, 'qr');
    return { student: student.full_name, status };
  }));
});

export const attendanceRouter = Router();

attendanceRouter.get('/student/:id', allow('instructor', 'student', 'parent'), async (req, res) => {
  const s = await getStudent(req, req.params.id);
  res.json(await rows(
    `SELECT c.day, c.start_time, b.name AS batch_name, a.status, a.method FROM attendance a
     JOIN class_sessions c ON c.id=a.session_id JOIN batches b ON b.id=c.batch_id
     WHERE a.student_id=$1 ORDER BY c.day DESC, c.start_time DESC LIMIT 200`, [s.id]));
});
