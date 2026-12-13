// Belt levels, examinations, results, promotion and certificates.
import { Router } from 'express';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, id, paise, text, bad, forbidden, notFound, conflict, insert, update, audit, settings, today, money } from '../util.js';
import { allow, isAdmin, getStudent, studentScope } from '../auth.js';
import { createInvoice } from '../services/fees.js';
import { notifyFamily } from '../services/notify.js';
import { certificatePdf } from '../services/pdf.js';
import { PERCENT } from '../services/stats.js';

export const beltRouter = Router();

const beltSchema = z.object({
  name: text(60), rank_order: z.coerce.number().int().min(1), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  min_months: z.coerce.number().int().min(0).optional(), min_attendance: z.coerce.number().int().min(0).max(100).optional(),
});

beltRouter.get('/', async (_req, res) => res.json(await rows('SELECT * FROM belt_levels ORDER BY rank_order')));
beltRouter.post('/', allow(), async (req, res) => res.status(201).json(await insert('belt_levels', parse(beltSchema, req.body))));
beltRouter.patch('/:id', allow(), async (req, res) => {
  const b = await update('belt_levels', parse(id, req.params.id), parse(beltSchema.partial(), req.body));
  if (!b) throw notFound();
  res.json(b);
});

beltRouter.get('/certificate/:historyId', allow('student', 'parent'), async (req, res) => {
  const h = await one('SELECT h.*, l.name AS belt FROM belt_history h JOIN belt_levels l ON l.id=h.belt_level_id WHERE h.id=$1', [parse(id, req.params.historyId)]);
  if (!h || h.source === 'initial') throw notFound('No certificate for this record');
  const s = await getStudent(req, h.student_id);
  certificatePdf(res, { academy: await settings(), title: 'Certificate of Promotion', name: s.full_name, detail: `has been promoted to ${h.belt}`, date: h.promoted_on, certificateNo: `CERT-${String(h.id).padStart(6, '0')}` });
});

export const examRouter = Router();

const examSchema = z.object({
  name: text(120), exam_date: date, target_belt_id: id, fee: paise.default(0), examiner_id: opt(id), venue: opt(text(200)),
});

const EXAM_SQL = `SELECT e.*, l.name AS belt_name, u.full_name AS examiner_name,
    (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_id=e.id) AS candidates
  FROM examinations e JOIN belt_levels l ON l.id=e.target_belt_id
  LEFT JOIN instructors i ON i.id=e.examiner_id LEFT JOIN users u ON u.id=i.user_id`;

const getExam = async (req, db) => {
  const e = await one('SELECT * FROM examinations WHERE id=$1', [parse(id, req.params.id)], db);
  if (!e) throw notFound('Examination not found');
  return e;
};

examRouter.get('/', async (req, res) => {
  const params = [];
  let where = 'TRUE';
  if (['student', 'parent'].includes(req.user.role)) {
    const scope = studentScope(req, params);
    where = `e.id IN (SELECT c.exam_id FROM exam_candidates c JOIN students s ON s.id=c.student_id WHERE ${scope})`;
  }
  res.json(await rows(`${EXAM_SQL} WHERE ${where} ORDER BY e.exam_date DESC`, params));
});

examRouter.post('/', allow(), async (req, res) => {
  const e = await insert('examinations', parse(examSchema, req.body));
  await audit(req.user, 'create', 'examination', e.id, e);
  res.status(201).json(e);
});

// Students one rank below the target who meet the waiting period and attendance rules.
const eligibility = (req, exam, db) => {
  const params = [exam.target_belt_id, exam.exam_date, exam.id];
  return rows(
    `WITH target AS (SELECT * FROM belt_levels WHERE id=$1),
     prev AS (SELECT id FROM belt_levels WHERE rank_order < (SELECT rank_order FROM target) ORDER BY rank_order DESC LIMIT 1)
     SELECT s.id, s.code, s.full_name,
            COALESCE(since.d, s.joining_date) + make_interval(months => t.min_months) <= $2::date AS waited_enough,
            att.percent AS attendance,
            COALESCE(since.d, s.joining_date) + make_interval(months => t.min_months) <= $2::date
              AND (t.min_attendance = 0 OR COALESCE(att.percent, 0) >= t.min_attendance) AS eligible
     FROM students s CROSS JOIN target t
     LEFT JOIN LATERAL (SELECT MAX(promoted_on) AS d FROM belt_history h WHERE h.student_id=s.id AND h.belt_level_id=s.belt_level_id) since ON TRUE
     LEFT JOIN LATERAL (SELECT ${PERCENT('a')} AS percent FROM attendance a WHERE a.student_id=s.id) att ON TRUE
     WHERE s.status='active' AND s.belt_level_id = (SELECT id FROM prev) AND ${studentScope(req, params)}
       AND NOT EXISTS (SELECT 1 FROM exam_candidates c WHERE c.exam_id=$3 AND c.student_id=s.id)
     ORDER BY eligible DESC, s.full_name`, params, db);
};

examRouter.get('/:id/eligible', allow('instructor'), async (req, res) => res.json(await eligibility(req, await getExam(req))));

examRouter.post('/:id/candidates', allow(), async (req, res) => {
  const d = parse(z.object({ student_ids: z.array(id).min(1).max(300), override_reason: opt(text(300)) }), req.body);
  const exam = await getExam(req);
  if (exam.completed) throw conflict('This examination is closed');
  let added = 0;
  await tx(async (db) => {
    const ok = new Set((await eligibility(req, exam, db)).filter((s) => s.eligible).map((s) => s.id));
    for (const sid of d.student_ids) {
      const s = await getStudent(req, sid, db);
      if (!ok.has(sid) && !d.override_reason) {
        if (await one('SELECT 1 FROM exam_candidates WHERE exam_id=$1 AND student_id=$2', [exam.id, sid], db)) continue;
        throw bad(`${s.full_name} is not eligible. Give an override reason to add anyway.`);
      }
      const r = await one('INSERT INTO exam_candidates (exam_id, student_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING student_id', [exam.id, sid], db);
      if (!r) continue;
      added += 1;
      if (exam.fee > 0) {
        await createInvoice(db, { student_id: sid, category: 'examination', description: `Exam fee: ${exam.name}`, amount: exam.fee, due_date: exam.exam_date > today() ? exam.exam_date : today() });
      }
      await notifyFamily(sid, 'exam', { exam: exam.name, date: exam.exam_date, amount: money(exam.fee) }, `exam:${exam.id}:${sid}`, db);
    }
    await audit(req.user, 'add_candidates', 'examination', exam.id, d, db);
  });
  res.status(201).json({ added });
});

examRouter.get('/:id/candidates', async (req, res) => {
  const exam = await getExam(req);
  const params = [exam.id];
  const scope = studentScope(req, params);
  // The assigned examiner sees everyone on the list.
  const isExaminer = req.user.role === 'instructor' && exam.examiner_id === req.instructorId;
  const family = ['student', 'parent'].includes(req.user.role);
  const list = await rows(
    `SELECT c.*, s.full_name, s.code FROM exam_candidates c JOIN students s ON s.id=c.student_id
     WHERE c.exam_id=$1 AND ($${params.length + 1} OR ${scope}) ORDER BY s.full_name`, [...params, isExaminer]);
  // Families only see marks once the results are published.
  res.json(family && !exam.completed ? list.map(({ student_id, full_name, code }) => ({ student_id, full_name, code })) : list);
});

const score = opt(z.coerce.number().int().min(0).max(10));
examRouter.patch('/:id/candidates/:studentId', allow('instructor'), async (req, res) => {
  const d = parse(z.object({
    attended: z.boolean().optional(), kihon: score, kata: score, kumite: score, discipline: score, fitness: score, knowledge: score,
    result: opt(z.enum(['pass', 'fail', 're_exam'])), feedback: opt(text(2000)),
  }), req.body);
  const exam = await getExam(req);
  if (exam.completed) throw conflict('Results are already published');
  if (!isAdmin(req.user) && exam.examiner_id !== req.instructorId) throw forbidden('Only the assigned examiner can assess');
  const sid = parse(id, req.params.studentId);
  if (d.result === 'pass' && d.attended === false) throw bad('An absent student cannot pass');
  const keys = Object.keys(d).filter((k) => d[k] !== undefined);
  if (!keys.length) throw bad('Nothing to save');
  const r = await one(
    `UPDATE exam_candidates SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(', ')} WHERE exam_id=$1 AND student_id=$2 RETURNING *`,
    [exam.id, sid, ...keys.map((k) => d[k])]);
  if (!r) throw notFound('Student is not registered for this examination');
  await audit(req.user, 'assess', 'examination', exam.id, { student_id: sid, ...d });
  res.json(r);
});

// Publish results: passing students are promoted.
examRouter.post('/:id/finalize', allow(), async (req, res) => {
  const promoted = await tx(async (db) => {
    const exam = await one('SELECT e.*, l.name AS belt, l.rank_order FROM examinations e JOIN belt_levels l ON l.id=e.target_belt_id WHERE e.id=$1 FOR UPDATE OF e', [parse(id, req.params.id)], db);
    if (!exam) throw notFound();
    if (exam.completed) throw conflict('Results are already published');
    if (exam.exam_date > today()) throw bad('The examination has not happened yet');
    const list = await rows('SELECT * FROM exam_candidates WHERE exam_id=$1', [exam.id], db);
    if (!list.length) throw bad('There are no candidates');
    if (list.some((c) => !c.result)) throw bad('Record a result for every candidate first');
    const passed = list.filter((c) => c.result === 'pass');
    for (const c of passed) {
      // Never move a student down if they were promoted some other way in the meantime.
      const cur = await one('SELECT l.rank_order FROM students s LEFT JOIN belt_levels l ON l.id=s.belt_level_id WHERE s.id=$1 FOR UPDATE OF s', [c.student_id], db);
      if ((cur.rank_order ?? 0) >= exam.rank_order) continue;
      await update('students', c.student_id, { belt_level_id: exam.target_belt_id }, db);
      await insert('belt_history', { student_id: c.student_id, belt_level_id: exam.target_belt_id, source: 'examination', exam_id: exam.id, approved_by: req.user.id, promoted_on: exam.exam_date }, db);
      await notifyFamily(c.student_id, 'promotion', { belt: exam.belt }, `promotion:${exam.id}:${c.student_id}`, db);
    }
    await update('examinations', exam.id, { completed: true }, db);
    await audit(req.user, 'finalize', 'examination', exam.id, { passed: passed.length }, db);
    return passed.length;
  });
  res.json({ promoted });
});
