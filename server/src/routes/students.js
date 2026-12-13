import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, id, text, bad, notFound, update, audit, insert, settings, today } from '../util.js';
import { allow, getStudent, studentScope, isAdmin, hashPassword, tempPassword } from '../auth.js';
import { registerStudent, registrationSchema, studentFields, guardianSchema, linkGuardian, assertBatchOpen } from '../services/students.js';
import { upload, saveUpload, sendFile } from '../services/files.js';
import { idCardPdf } from '../services/pdf.js';
import { attendanceSummary } from '../services/stats.js';

export const studentRouter = Router();

/** Strip fields the caller's role must not see. */
function view(req, s) {
  const out = { ...s, has_photo: Boolean(s.photo_file) };
  delete out.photo_file;
  if (req.user.role === 'accountant') for (const k of ['medical_notes', 'emergency_name', 'emergency_phone', 'dob', 'address', 'qr_token']) delete out[k];
  if (req.user.role === 'instructor') delete out.qr_token;
  return out;
}

const LIST_SQL = `
  SELECT s.*, b.name AS batch_name, l.name AS belt_name, u.full_name AS instructor_name
  FROM students s
  LEFT JOIN batches b ON b.id = s.batch_id
  LEFT JOIN belt_levels l ON l.id = s.belt_level_id
  LEFT JOIN instructors i ON i.id = b.instructor_id
  LEFT JOIN users u ON u.id = i.user_id`;

studentRouter.get('/', async (req, res) => {
  const f = parse(z.object({ q: z.string().max(80).optional(), status: z.string().optional(), batch_id: id.optional(), belt_level_id: id.optional() }), req.query);
  const params = [];
  const where = [studentScope(req, params)];
  const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.q) add('(s.full_name ILIKE ? OR s.code ILIKE ? OR s.phone ILIKE ?)', `%${f.q}%`);
  if (f.status) add('s.status = ?', f.status);
  if (f.batch_id) add('s.batch_id = ?', f.batch_id);
  if (f.belt_level_id) add('s.belt_level_id = ?', f.belt_level_id);
  const list = await rows(`${LIST_SQL} WHERE ${where.join(' AND ')} ORDER BY s.full_name LIMIT 1000`, params);
  // Lists carry only what a list needs.
  res.json(list.map((s) => ({ id: s.id, code: s.code, full_name: s.full_name, status: s.status, batch_id: s.batch_id, batch_name: s.batch_name, belt_name: s.belt_name, phone: s.phone })));
});

studentRouter.post('/', allow(), async (req, res) => {
  res.status(201).json(await registerStudent(req.user, parse(registrationSchema, req.body)));
});

const IMPORT_COLUMNS = ['full_name', 'dob', 'gender', 'batch', 'belt', 'joining_date', 'phone', 'email', 'address', 'guardian_name', 'guardian_phone', 'guardian_email', 'guardian_consent', 'emergency_name', 'emergency_phone', 'medical_notes'];

studentRouter.get('/import-template', allow(), async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.columns = IMPORT_COLUMNS.map((c) => ({ header: c, key: c, width: 18, style: { numFmt: '@' } }));
  res.attachment('student-import-template.xlsx');
  await wb.xlsx.write(res);
  res.end();
});

studentRouter.post('/import', allow(), upload, async (req, res) => {
  if (!req.file) throw bad('Attach an .xlsx file');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(req.file.buffer); } catch { throw bad('Could not read that file as .xlsx'); }
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 2) throw bad('The sheet has no data rows');
  if (ws.rowCount > 1001) throw bad('Import at most 1000 rows at a time');
  const header = ws.getRow(1).values.map((v) => String(v ?? '').trim().toLowerCase());
  const cell = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v?.text ?? v?.result ?? v ?? '').trim());
  const batches = await rows('SELECT id, name FROM batches');
  const belts = await rows('SELECT id, name FROM belt_levels');
  const find = (list, name) => list.find((x) => x.name.toLowerCase() === name.toLowerCase())?.id;
  const result = { created: 0, errors: [], credentials: [] };

  for (let n = 2; n <= ws.rowCount; n++) {
    const values = ws.getRow(n).values;
    const r = Object.fromEntries(header.map((h, i) => [h, cell(values[i])]).filter(([h]) => h));
    if (!Object.values(r).some(Boolean)) continue;
    try {
      const batch_id = find(batches, r.batch ?? '');
      if (!batch_id) throw bad(`Unknown batch "${r.batch}"`);
      if (r.belt && !find(belts, r.belt)) throw bad(`Unknown belt "${r.belt}"`);
      // Skip rows already imported, so a corrected file can be uploaded again.
      if (await one('SELECT 1 FROM students WHERE lower(full_name)=lower($1) AND dob=$2', [r.full_name, r.dob || null])) throw bad('Already registered (same name and date of birth)');
      const data = parse(registrationSchema, {
        full_name: r.full_name, dob: r.dob, gender: r.gender?.toLowerCase() || null, batch_id,
        belt_level_id: r.belt ? find(belts, r.belt) : null, joining_date: r.joining_date || undefined,
        phone: r.phone, email: r.email, address: r.address, emergency_name: r.emergency_name,
        emergency_phone: r.emergency_phone, medical_notes: r.medical_notes,
        guardian_consent: /^(y|yes|true|1)$/i.test(r.guardian_consent ?? ''),
        guardian: r.guardian_phone ? { full_name: r.guardian_name, phone: r.guardian_phone, email: r.guardian_email } : undefined,
      });
      const out = await registerStudent(req.user, data);
      result.created += 1;
      result.credentials.push(...out.credentials);
    } catch (e) {
      if (!e.status && !e.code) throw e;
      result.errors.push({ row: n, error: e.status ? e.message : 'Could not save this row (duplicate or invalid value)' });
    }
  }
  res.json(result);
});

studentRouter.get('/:id', async (req, res) => {
  await getStudent(req, req.params.id);
  const s = await one(`${LIST_SQL} WHERE s.id=$1`, [Number(req.params.id)]);
  const guardians = await rows(
    'SELECT u.id, u.full_name, u.phone, u.email, g.relation FROM student_guardians g JOIN users u ON u.id=g.user_id WHERE g.student_id=$1', [s.id]);
  const belts = await rows(
    `SELECT h.id, h.promoted_on, h.source, h.note, l.name AS belt_name FROM belt_history h JOIN belt_levels l ON l.id=h.belt_level_id
     WHERE h.student_id=$1 ORDER BY h.promoted_on DESC, h.id DESC`, [s.id]);
  const history = isAdmin(req.user) ? await rows('SELECT event, detail, at FROM student_history WHERE student_id=$1 ORDER BY at DESC', [s.id]) : [];
  const notes = ['admin', 'super_admin', 'instructor', 'student', 'parent'].includes(req.user.role)
    ? await rows('SELECT n.note, n.at, u.full_name AS author FROM performance_notes n JOIN users u ON u.id=n.author_id WHERE n.student_id=$1 ORDER BY n.at DESC', [s.id]) : [];
  const achievements = await rows(
    `SELECT e.name, e.exam_date AS date, l.name AS belt_name FROM exam_candidates c JOIN examinations e ON e.id=c.exam_id
     JOIN belt_levels l ON l.id=e.target_belt_id WHERE c.student_id=$1 AND e.completed AND c.result='pass' ORDER BY e.exam_date DESC`, [s.id]);
  res.json({ ...view(req, s), guardians, belts, history, notes, achievements, attendance: await attendanceSummary(s.id) });
});

studentRouter.patch('/:id', allow(), async (req, res) => {
  const d = parse(z.object({ ...studentFields, full_name: studentFields.full_name.optional(), dob: studentFields.dob.optional() }), req.body);
  const s = await getStudent(req, req.params.id);
  const out = await update('students', s.id, d);
  await audit(req.user, 'update', 'student', s.id, { fields: Object.keys(d) });
  res.json(view(req, out));
});

studentRouter.post('/:id/status', allow(), async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'inactive', 'suspended', 'graduated', 'left']) }), req.body);
  const s = await getStudent(req, req.params.id);
  await tx(async (db) => {
    if (status === 'active' && s.status !== 'active') await assertBatchOpen(s.batch_id, db);
    await update('students', s.id, { status }, db);
    await insert('student_history', { student_id: s.id, event: 'status', detail: `${s.status} → ${status}`, user_id: req.user.id }, db);
    await audit(req.user, 'status', 'student', s.id, { from: s.status, to: status }, db);
  });
  res.json({ ok: true });
});

studentRouter.post('/:id/transfer', allow(), async (req, res) => {
  const { batch_id } = parse(z.object({ batch_id: id }), req.body);
  const s = await getStudent(req, req.params.id);
  if (s.batch_id === batch_id) throw bad('Student is already in that batch');
  await tx(async (db) => {
    const to = await assertBatchOpen(batch_id, db);
    const from = await one('SELECT name FROM batches WHERE id=$1', [s.batch_id], db);
    await update('students', s.id, { batch_id }, db);
    await insert('student_history', { student_id: s.id, event: 'transfer', detail: `${from?.name ?? '-'} → ${to.name}`, user_id: req.user.id }, db);
    await audit(req.user, 'transfer', 'student', s.id, { from: s.batch_id, to: batch_id }, db);
  });
  res.json({ ok: true });
});

studentRouter.post('/:id/guardians', allow(), async (req, res) => {
  const g = parse(guardianSchema, req.body);
  const s = await getStudent(req, req.params.id);
  const credentials = await tx((db) => linkGuardian(db, s.id, g));
  await audit(req.user, 'link_guardian', 'student', s.id, { phone: g.phone });
  res.status(201).json({ credentials: credentials ? [credentials] : [] });
});

studentRouter.delete('/:id/guardians/:userId', allow(), async (req, res) => {
  const s = await getStudent(req, req.params.id);
  await rows('DELETE FROM student_guardians WHERE student_id=$1 AND user_id=$2', [s.id, parse(id, req.params.userId)]);
  await audit(req.user, 'unlink_guardian', 'student', s.id, { user_id: req.params.userId });
  res.json({ ok: true });
});

studentRouter.post('/:id/login', allow(), async (req, res) => {
  const s = await getStudent(req, req.params.id);
  if (s.user_id) throw bad('This student already has a login');
  const password = tempPassword();
  await tx(async (db) => {
    const u = await insert('users', { role: 'student', full_name: s.full_name, username: s.code, password_hash: await hashPassword(password) }, db);
    await update('students', s.id, { user_id: u.id }, db);
  });
  res.status(201).json({ credentials: [{ name: s.full_name, login: s.code, password }] });
});

studentRouter.post('/:id/notes', allow('instructor'), async (req, res) => {
  const { note } = parse(z.object({ note: text(2000) }), req.body);
  const s = await getStudent(req, req.params.id);
  res.status(201).json(await insert('performance_notes', { student_id: s.id, author_id: req.user.id, note }));
});

studentRouter.post('/:id/promote', allow(), async (req, res) => {
  const d = parse(z.object({ belt_level_id: id, note: text(500), promoted_on: opt(date) }), req.body);
  const s = await getStudent(req, req.params.id);
  const belt = await one('SELECT * FROM belt_levels WHERE id=$1', [d.belt_level_id]);
  if (!belt) throw bad('Unknown belt');
  await tx(async (db) => {
    await update('students', s.id, { belt_level_id: belt.id }, db);
    await insert('belt_history', { student_id: s.id, belt_level_id: belt.id, source: 'approval', note: d.note, approved_by: req.user.id, promoted_on: d.promoted_on ?? today() }, db);
    await audit(req.user, 'promote', 'student', s.id, { belt: belt.name, note: d.note }, db);
  });
  res.json({ ok: true });
});

studentRouter.post('/:id/photo', allow(), upload, async (req, res) => {
  const s = await getStudent(req, req.params.id);
  await update('students', s.id, { photo_file: await saveUpload(req.file, ['.jpg', '.png']) });
  res.json({ ok: true });
});

studentRouter.get('/:id/photo', async (req, res) => sendFile(res, (await getStudent(req, req.params.id)).photo_file));

studentRouter.get('/:id/id-card', allow('student', 'parent'), async (req, res) => {
  const s = await getStudent(req, req.params.id);
  if (!s) throw notFound();
  const batch = (await one('SELECT name FROM batches WHERE id=$1', [s.batch_id]))?.name;
  const belt = (await one('SELECT name FROM belt_levels WHERE id=$1', [s.belt_level_id]))?.name;
  await idCardPdf(res, { academy: await settings(), student: s, batch, belt });
});
