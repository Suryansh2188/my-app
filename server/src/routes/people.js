// Instructors, parents and staff user accounts.
import { Router } from 'express';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, id, paise, text, bad, forbidden, notFound, insert, update, audit, today } from '../util.js';
import { allow, isAdmin, hashPassword, tempPassword, publicUser } from '../auth.js';
import { phone } from '../services/students.js';

const instructorProfile = {
  address: opt(text()), dan_grade: opt(text(60)), certifications: opt(text(1000)), experience: opt(text(1000)),
  joining_date: opt(date), availability: opt(text(300)), salary: opt(paise),
};

export const instructorRouter = Router();

instructorRouter.get('/', allow('accountant'), async (_req, res) => {
  const month = today().slice(0, 7);
  res.json(await rows(
    `SELECT i.*, u.full_name, u.email, u.phone, u.active,
            (SELECT string_agg(name, ', ') FROM batches b WHERE b.instructor_id=i.id AND b.active) AS batches,
            (SELECT COUNT(*) FROM class_sessions c WHERE c.instructor_id=i.id AND c.status='completed' AND to_char(c.day,'YYYY-MM')=$1) AS classes_this_month
     FROM instructors i JOIN users u ON u.id=i.user_id ORDER BY u.full_name`, [month]));
});

instructorRouter.post('/', allow(), async (req, res) => {
  const d = parse(z.object({ full_name: text(120), phone, email: opt(z.email()), ...instructorProfile }), req.body);
  const { full_name, phone: ph, email, ...profile } = d;
  const password = tempPassword();
  const out = await tx(async (db) => {
    const u = await insert('users', { role: 'instructor', full_name, phone: ph, email, password_hash: await hashPassword(password) }, db);
    return insert('instructors', { user_id: u.id, ...profile }, db);
  });
  await audit(req.user, 'create', 'instructor', out.id, { full_name });
  res.status(201).json({ id: out.id, credentials: [{ name: full_name, login: ph, password }] });
});

instructorRouter.patch('/:id', allow(), async (req, res) => {
  const d = parse(z.object({ full_name: text(120).optional(), phone: phone.optional(), email: opt(z.email()), ...instructorProfile }), req.body);
  const inst = await one('SELECT * FROM instructors WHERE id=$1', [parse(id, req.params.id)]);
  if (!inst) throw notFound();
  const { full_name, phone: ph, email, ...profile } = d;
  await tx(async (db) => {
    await update('users', inst.user_id, { full_name, phone: ph, email }, db);
    await update('instructors', inst.id, profile, db);
  });
  await audit(req.user, 'update', 'instructor', inst.id, { fields: Object.keys(d) });
  res.json({ ok: true });
});

instructorRouter.post('/:id/attendance', allow(), async (req, res) => {
  const d = parse(z.object({ day: date.refine((v) => v <= today(), 'cannot be in the future'), status: z.enum(['present', 'absent', 'late', 'leave_approved']) }), req.body);
  await rows(
    'INSERT INTO instructor_attendance (instructor_id, day, status) VALUES ($1,$2,$3) ON CONFLICT (instructor_id, day) DO UPDATE SET status=$3',
    [parse(id, req.params.id), d.day, d.status]);
  await audit(req.user, 'instructor_attendance', 'instructor', req.params.id, d);
  res.json({ ok: true });
});

export const parentRouter = Router();

parentRouter.get('/', allow(), async (_req, res) => {
  res.json(await rows(
    `SELECT u.id, u.full_name, u.phone, u.email, u.active,
            string_agg(s.full_name, ', ' ORDER BY s.full_name) AS children
     FROM users u LEFT JOIN student_guardians g ON g.user_id=u.id LEFT JOIN students s ON s.id=g.student_id
     WHERE u.role='parent' GROUP BY u.id ORDER BY u.full_name`));
});

export const userRouter = Router();
userRouter.use(allow());

const isSuper = (req) => req.user.role === 'super_admin';

userRouter.get('/', async (_req, res) => {
  res.json((await rows('SELECT * FROM users ORDER BY role, full_name')).map((u) => ({ ...publicUser(u), active: u.active })));
});

userRouter.post('/', async (req, res) => {
  const d = parse(z.object({ role: z.enum(['admin', 'accountant']), full_name: text(120), phone, email: opt(z.email()) }), req.body);
  if (d.role === 'admin' && !isSuper(req)) throw forbidden('Only the super admin can create admins');
  const password = tempPassword();
  const u = await insert('users', { ...d, password_hash: await hashPassword(password) });
  await audit(req.user, 'create', 'user', u.id, { role: d.role });
  res.status(201).json({ id: u.id, credentials: [{ name: u.full_name, login: u.phone, password }] });
});

async function manageable(req) {
  const u = await one('SELECT * FROM users WHERE id=$1', [parse(id, req.params.id)]);
  if (!u) throw notFound('User not found');
  if (isAdmin(u) && !isSuper(req)) throw forbidden('Only the super admin can manage admin accounts');
  return u;
}

userRouter.post('/:id/active', async (req, res) => {
  const { active } = parse(z.object({ active: z.boolean() }), req.body);
  const u = await manageable(req);
  if (u.id === req.user.id) throw bad('You cannot deactivate yourself');
  await update('users', u.id, { active, token_version: u.token_version + 1 });
  await audit(req.user, active ? 'activate' : 'deactivate', 'user', u.id);
  res.json({ ok: true });
});

userRouter.post('/:id/reset-password', async (req, res) => {
  const u = await manageable(req);
  const password = tempPassword();
  await update('users', u.id, { password_hash: await hashPassword(password), must_change_password: true, token_version: u.token_version + 1 });
  await audit(req.user, 'reset_password', 'user', u.id);
  res.json({ credentials: [{ name: u.full_name, login: u.username || u.phone || u.email, password }] });
});
