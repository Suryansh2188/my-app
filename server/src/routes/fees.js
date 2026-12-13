import { Router } from 'express';
import { z } from 'zod';
import { one, rows, tx } from '../db.js';
import { parse, opt, date, id, paise, text, bad, notFound, forbidden, insert, update, audit, settings, today } from '../util.js';
import { allow, getStudent, isAdmin } from '../auth.js';
import { createInvoice, recordPayment, reversePayment, generateDues, applyLateFees, creditBalance, applyCredit } from '../services/fees.js';
import { receiptPdf } from '../services/pdf.js';

export const feeRouter = Router();
const staff = allow('accountant');

const planSchema = z.object({
  name: text(80),
  category: z.enum(['admission', 'monthly', 'quarterly', 'annual', 'examination', 'competition', 'uniform', 'equipment', 'other']),
  frequency: z.enum(['once', 'monthly', 'quarterly', 'annual']),
  amount: paise,
  due_day: z.coerce.number().int().min(1).max(28).optional(),
  active: z.boolean().optional(),
});

feeRouter.get('/plans', staff, async (_req, res) => res.json(await rows('SELECT * FROM fee_plans ORDER BY active DESC, name')));
feeRouter.post('/plans', allow(), async (req, res) => {
  const p = await insert('fee_plans', parse(planSchema, req.body));
  await audit(req.user, 'create', 'fee_plan', p.id, p);
  res.status(201).json(p);
});
// Changing a plan affects future dues only; existing invoices keep their amounts.
feeRouter.patch('/plans/:id', allow(), async (req, res) => {
  const d = parse(planSchema.partial(), req.body);
  const p = await update('fee_plans', parse(id, req.params.id), d);
  if (!p) throw notFound();
  await audit(req.user, 'update', 'fee_plan', p.id, d);
  res.json(p);
});

feeRouter.get('/students/:id', allow('accountant', 'student', 'parent'), async (req, res) => {
  const s = await getStudent(req, req.params.id);
  res.json({
    student: { id: s.id, code: s.code, full_name: s.full_name },
    credit: await creditBalance(s.id),
    plans: await rows(
      `SELECT sfp.*, fp.name, fp.amount, fp.frequency FROM student_fee_plans sfp JOIN fee_plans fp ON fp.id=sfp.fee_plan_id WHERE sfp.student_id=$1`, [s.id]),
    invoices: await rows('SELECT * FROM invoice_view WHERE student_id=$1 ORDER BY due_date DESC, id DESC', [s.id]),
    payments: await rows('SELECT id, receipt_no, amount, method, received_on, status, reference FROM payments WHERE student_id=$1 ORDER BY id DESC', [s.id]),
  });
});

feeRouter.post('/students/:id/plans', staff, async (req, res) => {
  const d = parse(z.object({ fee_plan_id: id, discount: paise.default(0), discount_note: opt(text(200)), start_date: date.optional() }), req.body);
  const s = await getStudent(req, req.params.id);
  const plan = await one('SELECT * FROM fee_plans WHERE id=$1 AND active', [d.fee_plan_id]);
  if (!plan) throw bad('Unknown fee plan');
  if (plan.frequency === 'once') throw bad('One-time fees are added as a charge instead');
  if (d.discount > plan.amount) throw bad('Discount cannot exceed the fee');
  await rows(
    `INSERT INTO student_fee_plans (student_id, fee_plan_id, discount, discount_note, start_date) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (student_id, fee_plan_id) DO UPDATE SET discount=$3, discount_note=$4`,
    [s.id, plan.id, d.discount, d.discount_note, d.start_date ?? today()]);
  await audit(req.user, 'assign_fee_plan', 'student', s.id, d);
  await generateDues(today().slice(0, 7), s.id);
  res.status(201).json({ ok: true });
});

feeRouter.delete('/students/:id/plans/:planId', staff, async (req, res) => {
  const s = await getStudent(req, req.params.id);
  await rows('DELETE FROM student_fee_plans WHERE student_id=$1 AND fee_plan_id=$2', [s.id, parse(id, req.params.planId)]);
  await audit(req.user, 'remove_fee_plan', 'student', s.id, { fee_plan_id: req.params.planId });
  res.json({ ok: true });
});

feeRouter.get('/invoices', staff, async (req, res) => {
  const f = parse(z.object({ status: z.enum(['pending', 'partial', 'overdue', 'paid', 'waived', 'refunded', 'open']).optional() }), req.query);
  const where = !f.status ? 'TRUE' : f.status === 'open' ? 'i.balance > 0' : 'i.status = $1';
  res.json(await rows(
    `SELECT i.*, s.full_name, s.code FROM invoice_view i JOIN students s ON s.id=i.student_id WHERE ${where} ORDER BY i.due_date, i.id LIMIT 1000`,
    f.status && f.status !== 'open' ? [f.status] : []));
});

// One-off charge (uniform, equipment, competition ...).
feeRouter.post('/invoices', staff, async (req, res) => {
  const d = parse(z.object({
    student_id: id, category: planSchema.shape.category, description: text(200), amount: paise,
    discount: paise.default(0), due_date: date.optional(),
  }), req.body);
  if (d.discount > d.amount) throw bad('Discount cannot exceed the amount');
  const s = await getStudent(req, d.student_id);
  const inv = await tx((db) => createInvoice(db, { ...d, student_id: s.id, due_date: d.due_date ?? today() }));
  await audit(req.user, 'create', 'invoice', inv.id, d);
  res.status(201).json(inv);
});

// Discounts, scholarships and waivers on an existing due. Admin only.
feeRouter.patch('/invoices/:id', allow(), async (req, res) => {
  const d = parse(z.object({ discount: paise.optional(), late_fee: paise.optional(), waived: z.boolean().optional(), due_date: date.optional(), reason: text(300) }), req.body);
  const { reason, ...change } = d;
  const iid = parse(id, req.params.id);
  await tx(async (db) => {
    const found = await one('SELECT student_id FROM invoices WHERE id=$1', [iid], db);
    if (!found) throw notFound();
    await db.query('SELECT id FROM students WHERE id=$1 FOR UPDATE', [found.student_id]);
    const old = await one('SELECT * FROM invoice_view WHERE id=$1', [iid], db);
    const next = { ...old, ...change };
    if (next.discount > next.amount) throw bad('Discount cannot exceed the amount');
    if (next.waived && old.paid > 0) throw bad('Money is already applied to this due. Refund or discount instead.');
    if (next.amount - next.discount + next.late_fee < old.paid) throw bad('That would drop the due below what was already paid');
    await update('invoices', iid, change, db);
    await audit(req.user, 'adjust_invoice', 'invoice', iid, { before: { discount: old.discount, late_fee: old.late_fee, waived: old.waived, due_date: old.due_date }, change, reason }, db);
    await applyCredit(db, found.student_id);
  });
  res.json(await one('SELECT * FROM invoice_view WHERE id=$1', [iid]));
});

feeRouter.post('/generate', staff, async (req, res) => {
  const { month } = parse(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use YYYY-MM') }), req.body);
  const created = await generateDues(month);
  const late = await applyLateFees();
  await audit(req.user, 'generate_dues', 'invoice', null, { month, created });
  res.json({ created, late_fees_applied: late });
});

feeRouter.get('/payments', staff, async (req, res) => {
  res.json(await rows('SELECT p.*, s.full_name, s.code FROM payments p JOIN students s ON s.id=p.student_id ORDER BY p.id DESC LIMIT 500'));
});

feeRouter.post('/payments', staff, async (req, res) => {
  const d = parse(z.object({
    student_id: id, amount: paise.refine((n) => n > 0, 'must be more than zero'),
    method: z.enum(['cash', 'upi', 'bank_transfer', 'card']),
    reference: opt(text(100)), invoice_id: opt(id), received_on: date.refine((v) => v <= today(), 'cannot be in the future').optional(),
    idempotency_key: opt(text(80)),
  }), req.body);
  await getStudent(req, d.student_id);
  res.status(201).json(await recordPayment(req.user, d));
});

feeRouter.post('/payments/:id/reverse', allow(), async (req, res) => {
  const d = parse(z.object({ type: z.enum(['refund', 'reversal']), reason: text(300) }), req.body);
  res.json(await reversePayment(req.user, parse(id, req.params.id), d));
});

feeRouter.get('/payments/:id/receipt', allow('accountant', 'student', 'parent'), async (req, res) => {
  const payment = await one('SELECT * FROM payments WHERE id=$1', [parse(id, req.params.id)]);
  if (!payment) throw notFound('Receipt not found');
  // Family members may only open receipts of their own children.
  if (!isAdmin(req.user) && !['accountant', 'student', 'parent'].includes(req.user.role)) throw forbidden();
  const student = await getStudent(req, payment.student_id);
  const lines = await rows(
    `SELECT i.description, a.amount FROM payment_allocations a JOIN invoices i ON i.id=a.invoice_id
     WHERE a.payment_id=$1 AND ($2 OR NOT a.void) ORDER BY a.id`, [payment.id, payment.status !== 'success']);
  const applied = lines.reduce((n, l) => n + l.amount, 0);
  receiptPdf(res, { academy: await settings(), payment, student, lines, credit: payment.status === 'success' ? payment.amount - applied : 0 });
});
