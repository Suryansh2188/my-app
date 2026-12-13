// Role dashboards and reports with Excel/PDF export.
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { one, rows } from '../db.js';
import { parse, date, forbidden, notFound, settings, today } from '../util.js';
import { allow, isAdmin, studentScope, instructorBatchSql } from '../auth.js';
import { attendanceSummary, PERCENT } from '../services/stats.js';
import { tablePdf } from '../services/pdf.js';
import { addDays } from '../services/schedule.js';

export const dashboardRouter = Router();

const sessionsOn = (where, params) => rows(
  `SELECT c.id, c.day, c.start_time, c.end_time, c.status, c.submitted_at, b.name AS batch_name
   FROM class_sessions c JOIN batches b ON b.id=c.batch_id WHERE ${where} ORDER BY c.day, c.start_time LIMIT 10`, params);

async function adminDashboard() {
  const month = today().slice(0, 7);
  return {
    stats: await one(
      `SELECT (SELECT COUNT(*) FROM students) AS total_students,
              (SELECT COUNT(*) FROM students WHERE status='active') AS active_students,
              (SELECT COUNT(*) FROM students WHERE status<>'active') AS inactive_students,
              (SELECT COUNT(*) FROM instructors i JOIN users u ON u.id=i.user_id WHERE u.active) AS instructors,
              (SELECT COUNT(*) FROM class_sessions WHERE day=CURRENT_DATE AND status<>'cancelled') AS classes_today,
              (SELECT ${PERCENT('a')} FROM attendance a JOIN class_sessions c ON c.id=a.session_id WHERE c.day=CURRENT_DATE) AS attendance_today,
              (SELECT COALESCE(SUM(amount),0)::bigint FROM payments WHERE status='success' AND to_char(received_on,'YYYY-MM')=$1) AS collected_this_month,
              (SELECT COALESCE(SUM(balance),0)::bigint FROM invoice_view) AS pending_fees`, [month]),
    exams: await rows('SELECT name, exam_date FROM examinations WHERE NOT completed AND exam_date >= CURRENT_DATE ORDER BY exam_date LIMIT 5'),
    admissions: await rows('SELECT id, full_name, code, joining_date FROM students ORDER BY created_at DESC LIMIT 5'),
    payments: await rows('SELECT p.id, p.amount, p.received_on, p.status, s.full_name FROM payments p JOIN students s ON s.id=p.student_id ORDER BY p.id DESC LIMIT 5'),
    notices: await rows('SELECT id, title, publish_at FROM notices WHERE publish_at <= now() ORDER BY publish_at DESC LIMIT 5'),
  };
}

async function instructorDashboard(req) {
  const mine = instructorBatchSql('$1');
  return {
    batches: await rows(`SELECT b.id, b.name, (SELECT COUNT(*) FROM students s WHERE s.batch_id=b.id AND s.status='active') AS students FROM batches b WHERE b.id IN (${mine}) ORDER BY b.name`, [req.instructorId]),
    today: await sessionsOn('c.day=CURRENT_DATE AND (c.instructor_id=$1 OR b.instructor_id=$1)', [req.instructorId]),
    absent: await rows(
      `SELECT s.id, s.full_name, c.day, b.name AS batch_name FROM attendance a JOIN class_sessions c ON c.id=a.session_id
       JOIN students s ON s.id=a.student_id JOIN batches b ON b.id=c.batch_id
       WHERE a.status='absent' AND c.day >= CURRENT_DATE - 14 AND c.batch_id IN (${mine}) ORDER BY c.day DESC LIMIT 10`, [req.instructorId]),
    exams: await rows('SELECT name, exam_date FROM examinations WHERE NOT completed AND exam_date >= CURRENT_DATE ORDER BY exam_date LIMIT 5'),
  };
}

async function familyDashboard(req) {
  const params = [];
  const scope = studentScope(req, params);
  const kids = await rows(
    `SELECT s.id, s.code, s.full_name, s.status, s.batch_id, s.qr_token, b.name AS batch_name, l.name AS belt_name, l.color AS belt_color
     FROM students s LEFT JOIN batches b ON b.id=s.batch_id LEFT JOIN belt_levels l ON l.id=s.belt_level_id WHERE ${scope} ORDER BY s.full_name`, params);
  for (const k of kids) {
    k.attendance = await attendanceSummary(k.id);
    k.fees = await one(
      `SELECT COALESCE(SUM(balance),0)::bigint AS due, COUNT(*) FILTER (WHERE status='overdue') AS overdue,
              MIN(due_date) FILTER (WHERE balance>0) AS next_due FROM invoice_view WHERE student_id=$1`, [k.id]);
    k.upcoming = k.status === 'active' ? await sessionsOn("c.batch_id=$1 AND c.day >= CURRENT_DATE AND c.day <= $2 AND c.status='scheduled'", [k.batch_id, addDays(today(), 7)]) : [];
    k.exams = await rows(
      'SELECT e.name, e.exam_date FROM examinations e JOIN exam_candidates c ON c.exam_id=e.id WHERE c.student_id=$1 AND NOT e.completed ORDER BY e.exam_date', [k.id]);
    k.achievements = await rows(
      `SELECT h.id, h.promoted_on, l.name AS belt_name FROM belt_history h JOIN belt_levels l ON l.id=h.belt_level_id
       WHERE h.student_id=$1 AND h.source<>'initial' ORDER BY h.promoted_on DESC`, [k.id]);
  }
  return { children: kids };
}

dashboardRouter.get('/', async (req, res) => {
  const { role } = req.user;
  if (isAdmin(req.user)) return res.json(await adminDashboard());
  if (role === 'instructor') return res.json(await instructorDashboard(req));
  if (role === 'accountant') {
    const { stats, payments } = await adminDashboard();
    return res.json({ stats: { collected_this_month: stats.collected_this_month, pending_fees: stats.pending_fees }, payments });
  }
  res.json(await familyDashboard(req));
});

// Each report: title, roles (admin always), columns and SQL. $1/$2 are the date range.
const col = (key, label, extra = {}) => ({ key, label, ...extra });
const FIN = ['accountant'];
const studentCols = [col('code', 'ID'), col('full_name', 'Name'), col('batch', 'Batch')];
const attendanceCols = [col('present', 'Present'), col('late', 'Late'), col('absent', 'Absent'), col('leave', 'Leave'), col('percent', 'Attendance %')];
const counts = `COUNT(*) FILTER (WHERE a.status='present') AS present, COUNT(*) FILTER (WHERE a.status='late') AS late,
  COUNT(*) FILTER (WHERE a.status='absent') AS absent, COUNT(*) FILTER (WHERE a.status='leave_approved') AS leave, ${PERCENT('a')} AS percent`;
const attFrom = `FROM attendance a JOIN class_sessions c ON c.id=a.session_id JOIN students s ON s.id=a.student_id
  JOIN batches b ON b.id=c.batch_id WHERE c.day BETWEEN $1 AND $2`;
const invoiceCols = [...studentCols.slice(0, 2), col('description', 'Fee'), col('due_date', 'Due date'), col('balance', 'Balance', { money: true }), col('status', 'Status')];
const invoiceSql = (where) => `SELECT s.code, s.full_name, i.description, i.due_date, i.balance, i.status
  FROM invoice_view i JOIN students s ON s.id=i.student_id WHERE i.due_date BETWEEN $1 AND $2 AND ${where} ORDER BY i.due_date, s.full_name`;

const REPORTS = {
  'student-registration': {
    title: 'Student Registration', columns: [...studentCols, col('joining_date', 'Joined'), col('status', 'Status')],
    sql: `SELECT s.code, s.full_name, b.name AS batch, s.joining_date, s.status FROM students s LEFT JOIN batches b ON b.id=s.batch_id WHERE s.joining_date BETWEEN $1 AND $2 ORDER BY s.joining_date`,
  },
  'student-status': {
    title: 'Active and Inactive Students', noDates: true, columns: [...studentCols, col('status', 'Status')],
    sql: 'SELECT s.code, s.full_name, b.name AS batch, s.status FROM students s LEFT JOIN batches b ON b.id=s.batch_id ORDER BY s.status, s.full_name',
  },
  'daily-attendance': {
    title: 'Daily Attendance', columns: [col('day', 'Date'), col('batch', 'Batch'), ...attendanceCols],
    sql: `SELECT c.day, b.name AS batch, ${counts} ${attFrom} GROUP BY c.day, b.name ORDER BY c.day, b.name`,
  },
  'monthly-attendance': {
    title: 'Monthly Attendance', columns: [col('month', 'Month'), col('batch', 'Batch'), ...attendanceCols],
    sql: `SELECT to_char(c.day,'YYYY-MM') AS month, b.name AS batch, ${counts} ${attFrom} GROUP BY 1, b.name ORDER BY 1, b.name`,
  },
  'student-attendance': {
    title: 'Student-wise Attendance', columns: [col('code', 'ID'), col('full_name', 'Name'), ...attendanceCols, col('low', 'Low?')],
    sql: `SELECT x.*, CASE WHEN x.percent < (SELECT value::int FROM settings WHERE key='low_attendance_percent') THEN 'LOW' ELSE '' END AS low
          FROM (SELECT s.code, s.full_name, ${counts} ${attFrom} GROUP BY s.id) x ORDER BY x.percent NULLS LAST`,
  },
  'fee-collection': {
    title: 'Fee Collection', roles: FIN,
    columns: [col('received_on', 'Date'), col('receipt_no', 'Receipt'), col('full_name', 'Student'), col('method', 'Method'), col('amount', 'Amount', { money: true }), col('status', 'Status')],
    sql: 'SELECT p.received_on, p.receipt_no, s.full_name, p.method, p.amount, p.status FROM payments p JOIN students s ON s.id=p.student_id WHERE p.received_on BETWEEN $1 AND $2 ORDER BY p.received_on, p.id',
  },
  'pending-fees': { title: 'Pending Fees', roles: FIN, columns: invoiceCols, sql: invoiceSql('i.balance > 0') },
  'overdue-fees': { title: 'Overdue Payments', roles: FIN, columns: invoiceCols, sql: invoiceSql("i.status = 'overdue'") },
  'monthly-revenue': {
    title: 'Monthly Revenue and Expenses', roles: FIN,
    columns: [col('month', 'Month'), col('income', 'Income', { money: true }), col('expense', 'Expenses', { money: true }), col('net', 'Net', { money: true })],
    sql: `SELECT month, SUM(income)::bigint AS income, SUM(expense)::bigint AS expense, (SUM(income)-SUM(expense))::bigint AS net FROM (
            SELECT to_char(received_on,'YYYY-MM') AS month, amount AS income, 0 AS expense FROM payments WHERE status='success' AND received_on BETWEEN $1 AND $2
            UNION ALL SELECT to_char(spent_on,'YYYY-MM'), 0, amount FROM expenses WHERE NOT deleted AND spent_on BETWEEN $1 AND $2) x
          GROUP BY month ORDER BY month`,
  },
  expenses: {
    title: 'Expenses', roles: FIN, columns: [col('spent_on', 'Date'), col('category', 'Category'), col('description', 'Description'), col('amount', 'Amount', { money: true })],
    sql: 'SELECT spent_on, category, description, amount FROM expenses WHERE NOT deleted AND spent_on BETWEEN $1 AND $2 ORDER BY spent_on',
  },
  instructors: {
    title: 'Instructors', columns: [col('full_name', 'Name'), col('dan_grade', 'Dan grade'), col('batches', 'Batches'), col('students', 'Students'), col('classes', 'Classes held')],
    sql: `SELECT u.full_name, i.dan_grade,
            (SELECT string_agg(name, ', ') FROM batches b WHERE b.instructor_id=i.id AND b.active) AS batches,
            (SELECT COUNT(*) FROM students s JOIN batches b ON b.id=s.batch_id WHERE b.instructor_id=i.id AND s.status='active') AS students,
            (SELECT COUNT(*) FROM class_sessions c WHERE c.instructor_id=i.id AND c.status='completed' AND c.day BETWEEN $1 AND $2) AS classes
          FROM instructors i JOIN users u ON u.id=i.user_id ORDER BY u.full_name`,
  },
  batches: {
    title: 'Batches', noDates: true, columns: [col('name', 'Batch'), col('instructor', 'Instructor'), col('students', 'Students'), col('capacity', 'Capacity'), col('occupancy', 'Occupancy %')],
    sql: `SELECT b.name, u.full_name AS instructor, COUNT(s.id) AS students, b.capacity, ROUND(100.0*COUNT(s.id)/b.capacity,1) AS occupancy
          FROM batches b LEFT JOIN instructors i ON i.id=b.instructor_id LEFT JOIN users u ON u.id=i.user_id
          LEFT JOIN students s ON s.batch_id=b.id AND s.status='active' WHERE b.active GROUP BY b.id, u.full_name ORDER BY b.name`,
  },
  'belt-progression': {
    title: 'Belt Progression', columns: [col('promoted_on', 'Date'), col('code', 'ID'), col('full_name', 'Name'), col('belt', 'Belt'), col('source', 'Via')],
    sql: `SELECT h.promoted_on, s.code, s.full_name, l.name AS belt, h.source FROM belt_history h JOIN students s ON s.id=h.student_id
          JOIN belt_levels l ON l.id=h.belt_level_id WHERE h.promoted_on BETWEEN $1 AND $2 ORDER BY h.promoted_on`,
  },
  'exam-results': {
    title: 'Examination Results', columns: [col('exam_date', 'Date'), col('name', 'Exam'), col('full_name', 'Student'), col('total', 'Score / 60'), col('result', 'Result')],
    sql: `SELECT e.exam_date, e.name, s.full_name, c.kihon+c.kata+c.kumite+c.discipline+c.fitness+c.knowledge AS total, c.result
          FROM exam_candidates c JOIN examinations e ON e.id=c.exam_id JOIN students s ON s.id=c.student_id WHERE e.exam_date BETWEEN $1 AND $2 ORDER BY e.exam_date, s.full_name`,
  },
};

export const reportRouter = Router();

const canRun = (user, r) => isAdmin(user) || r.roles?.includes(user.role);

reportRouter.get('/', allow('accountant'), (req, res) => {
  res.json(Object.entries(REPORTS).filter(([, r]) => canRun(req.user, r)).map(([key, r]) => ({ key, title: r.title, noDates: !!r.noDates })));
});

reportRouter.get('/:key', allow('accountant'), async (req, res) => {
  const r = Object.hasOwn(REPORTS, req.params.key) ? REPORTS[req.params.key] : null;
  if (!r) throw notFound('Unknown report');
  if (!canRun(req.user, r)) throw forbidden();
  const f = parse(z.object({ from: date.optional(), to: date.optional(), format: z.enum(['json', 'xlsx', 'pdf']).default('json') }), req.query);
  const from = f.from ?? `${today().slice(0, 7)}-01`;
  const to = f.to ?? addDays(today(), 31);
  const data = await rows(r.sql, r.noDates ? [] : [from, to]);
  const title = r.noDates ? r.title : `${r.title} (${from} to ${to})`;

  if (f.format === 'pdf') return tablePdf(res, { academy: (await settings()).academy_name, title, columns: r.columns, rows: data, filename: `${req.params.key}.pdf` });
  if (f.format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(r.title.slice(0, 31));
    ws.columns = r.columns.map((c) => ({ header: c.label, key: c.key, width: 20, style: c.money ? { numFmt: '#,##0.00' } : {} }));
    for (const row of data) ws.addRow(Object.fromEntries(r.columns.map((c) => [c.key, c.money ? (row[c.key] ?? 0) / 100 : row[c.key]])));
    ws.getRow(1).font = { bold: true };
    res.attachment(`${req.params.key}.xlsx`);
    await wb.xlsx.write(res);
    return res.end();
  }
  res.json({ title, columns: r.columns, rows: data });
});
