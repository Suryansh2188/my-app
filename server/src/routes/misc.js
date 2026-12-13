// Leave, expenses, notifications, settings and audit log.
import { Router } from 'express';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, id, paise, text, bad, notFound, conflict, forbidden, insert, update, audit, settings } from '../util.js';
import { allow, isAdmin, getStudent } from '../auth.js';
import { notify, notifyFamily } from '../services/notify.js';
import { upload, saveUpload, sendFile } from '../services/files.js';
import { addDays } from '../services/schedule.js';

export const leaveRouter = Router();

leaveRouter.get('/', allow('instructor', 'student', 'parent'), async (req, res) => {
  const { user } = req;
  let where = 'TRUE';
  const params = [];
  if (!isAdmin(user)) {
    params.push(user.id);
    where = 'l.requested_by = $1';
    if (user.role === 'student') where = '(l.requested_by = $1 OR s.user_id = $1)';
    if (user.role === 'parent') where = 'l.student_id IN (SELECT student_id FROM student_guardians WHERE user_id=$1)';
  }
  res.json(await rows(
    `SELECT l.*, COALESCE(s.full_name, u.full_name) AS name, CASE WHEN l.student_id IS NULL THEN 'instructor' ELSE 'student' END AS kind
     FROM leave_requests l LEFT JOIN students s ON s.id=l.student_id
     LEFT JOIN instructors i ON i.id=l.instructor_id LEFT JOIN users u ON u.id=i.user_id
     WHERE ${where} ORDER BY (l.status='pending') DESC, l.from_date DESC LIMIT 300`, params));
});

leaveRouter.post('/', allow('instructor', 'student', 'parent'), async (req, res) => {
  const d = parse(z.object({ student_id: opt(id), from_date: date, to_date: date, reason: text(500) }), req.body);
  if (d.to_date < d.from_date) throw bad('End date is before start date');
  if (d.to_date > addDays(d.from_date, 90)) throw bad('A request can cover at most 90 days');
  const data = { from_date: d.from_date, to_date: d.to_date, reason: d.reason, requested_by: req.user.id };
  if (req.user.role === 'instructor') data.instructor_id = req.instructorId;
  else {
    if (!d.student_id) throw bad('Choose a student');
    data.student_id = (await getStudent(req, d.student_id)).id;
  }
  res.status(201).json(await insert('leave_requests', data));
});

leaveRouter.post('/:id/decide', allow(), async (req, res) => {
  const d = parse(z.object({ status: z.enum(['approved', 'rejected']), note: opt(text(300)) }), req.body);
  const l = await tx(async (db) => {
    const l = await one(
      `UPDATE leave_requests SET status=$2, decision_note=$3, decided_by=$4, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *`,
      [parse(id, req.params.id), d.status, d.note ?? null, req.user.id], db);
    if (!l) throw conflict('Request not found or already decided');
    if (d.status === 'approved' && l.student_id) {
      // Classes already marked absent within the leave become "leave approved".
      const changed = await rows(
        `UPDATE attendance a SET status='leave_approved', method='system' FROM class_sessions c
         WHERE c.id=a.session_id AND a.student_id=$1 AND a.status='absent' AND c.day BETWEEN $2 AND $3 RETURNING a.session_id`,
        [l.student_id, l.from_date, l.to_date], db);
      for (const c of changed) await audit(req.user, 'edit_attendance', 'session', c.session_id, { student_id: l.student_id, from: 'absent', to: 'leave_approved' }, db);
    }
    if (d.status === 'approved' && l.instructor_id) {
      await db.query(
        `INSERT INTO instructor_attendance (instructor_id, day, status)
         SELECT $1, d::date, 'leave_approved' FROM generate_series($2::date, $3::date, interval '1 day') d
         ON CONFLICT (instructor_id, day) DO UPDATE SET status='leave_approved'`, [l.instructor_id, l.from_date, l.to_date]);
    }
    await audit(req.user, `leave_${d.status}`, 'leave', l.id, d, db);
    return l;
  });
  const vars = { status: l.status, from: l.from_date, to: l.to_date };
  if (l.student_id) await notifyFamily(l.student_id, 'leave', vars, `leave:${l.id}`);
  else await notify([l.requested_by], 'leave', vars, `leave:${l.id}`);
  res.json(l);
});

export const expenseRouter = Router();
expenseRouter.use(allow('accountant'));

const expenseSchema = z.object({
  category: z.enum(['rent', 'electricity', 'salaries', 'equipment', 'marketing', 'maintenance', 'events', 'other']),
  description: text(300), amount: paise.refine((n) => n > 0, 'must be more than zero'), spent_on: date,
});

expenseRouter.get('/', async (req, res) => {
  const f = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.query);
  res.json(await rows(
    `SELECT * FROM expenses WHERE NOT deleted AND ($1::text IS NULL OR to_char(spent_on,'YYYY-MM')=$1) ORDER BY spent_on DESC, id DESC LIMIT 1000`,
    [f.month ?? null]));
});
expenseRouter.post('/', async (req, res) => {
  const e = await insert('expenses', { ...parse(expenseSchema, req.body), created_by: req.user.id });
  await audit(req.user, 'create', 'expense', e.id, e);
  res.status(201).json(e);
});
const getExpense = async (req) => {
  const e = await one('SELECT * FROM expenses WHERE id=$1 AND NOT deleted', [parse(id, req.params.id)]);
  if (!e) throw notFound('Expense not found');
  return e;
};
expenseRouter.patch('/:id', async (req, res) => {
  const d = parse(expenseSchema.partial(), req.body);
  const old = await getExpense(req);
  const e = await update('expenses', old.id, d);
  await audit(req.user, 'update', 'expense', e.id, { before: old, change: d });
  res.json(e);
});
expenseRouter.delete('/:id', async (req, res) => {
  const e = await getExpense(req);
  await update('expenses', e.id, { deleted: true });
  await audit(req.user, 'delete', 'expense', e.id, e);
  res.json({ ok: true });
});
expenseRouter.post('/:id/receipt', upload, async (req, res) => {
  const e = await getExpense(req);
  await update('expenses', e.id, { receipt_file: await saveUpload(req.file) });
  res.json({ ok: true });
});
expenseRouter.get('/:id/receipt', async (req, res) => sendFile(res, (await getExpense(req)).receipt_file));

export const notificationRouter = Router();

notificationRouter.get('/', async (req, res) => {
  res.json(await rows('SELECT id, event, title, body, read, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [req.user.id]));
});
notificationRouter.post('/read-all', async (req, res) => {
  await rows('UPDATE notifications SET read=TRUE WHERE user_id=$1', [req.user.id]);
  res.json({ ok: true });
});
notificationRouter.get('/templates', allow(), async (_req, res) => res.json(await rows('SELECT * FROM notification_templates ORDER BY event')));
notificationRouter.patch('/templates/:event', allow(), async (req, res) => {
  const d = parse(z.object({ title: text(120).optional(), body: text(500).optional(), enabled: z.boolean().optional() }), req.body);
  const r = await one(
    'UPDATE notification_templates SET title=COALESCE($2,title), body=COALESCE($3,body), enabled=COALESCE($4,enabled) WHERE event=$1 RETURNING *',
    [req.params.event, d.title ?? null, d.body ?? null, d.enabled ?? null]);
  if (!r) throw notFound();
  await audit(req.user, 'update', 'notification_template', req.params.event, d);
  res.json(r);
});

export const settingsRouter = Router();

const num = (max) => z.coerce.number().int().min(0).max(max).transform(String);
const settingsSchema = z.object({
  academy_name: text(120), academy_phone: z.string().max(40), academy_email: z.string().max(120), academy_address: z.string().max(300),
  late_fee_amount: num(10_000_000), late_fee_grace_days: num(90), low_attendance_percent: num(100),
  late_after_minutes: num(180), attendance_edit_hours: num(720), reminder_days_before_due: num(30),
}).partial().strict();

// Everyone can read these (they include the academy's contact details).
settingsRouter.get('/', async (_req, res) => res.json(await settings()));
settingsRouter.patch('/', allow(), async (req, res) => {
  const d = parse(settingsSchema, req.body);
  for (const [k, v] of Object.entries(d)) await rows('UPDATE settings SET value=$2 WHERE key=$1', [k, v]);
  await audit(req.user, 'update', 'settings', null, d);
  res.json(await settings());
});

export const auditRouter = Router();
auditRouter.get('/', allow(), async (_req, res) => {
  if (!isAdmin(_req.user)) throw forbidden();
  res.json(await rows('SELECT a.*, u.full_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300'));
});
