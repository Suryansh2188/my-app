import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, tx } from '../db.js';
import { opt, date, id, paise, text, today, audit, conflict, bad, insert } from '../util.js';
import { hashPassword, tempPassword } from '../auth.js';
import { createInvoice, generateDues, recordPayment } from './fees.js';
import { notifyFamily } from './notify.js';

export const phone = z.string().trim().regex(/^\+?\d{7,15}$/, 'digits only, 7-15 long');

export const studentFields = {
  full_name: text(120),
  dob: date.refine((d) => d < today(), 'must be in the past'),
  gender: opt(z.enum(['male', 'female', 'other'])),
  phone: opt(phone),
  email: opt(z.email()),
  address: opt(text()),
  joining_date: date.optional(),
  emergency_name: opt(text(120)),
  emergency_phone: opt(phone),
  medical_notes: opt(text(2000)),
  photo_consent: z.boolean().optional(),
  guardian_consent: z.boolean().optional(),
};

export const guardianSchema = z.object({
  full_name: text(120),
  phone,
  email: opt(z.email()),
  relation: text(40).default('parent'),
});

export const registrationSchema = z.object({
  ...studentFields,
  belt_level_id: opt(id),
  batch_id: id,
  guardian: guardianSchema.optional(),
  fee_plan_ids: z.array(id).default([]),
  discount: paise.default(0),
  discount_note: opt(text(200)),
  create_login: z.boolean().default(false),
  admission_payment: z.object({ amount: paise, method: z.enum(['cash', 'upi', 'bank_transfer', 'card']) }).optional(),
});

/** Lock the batch and make sure it is active and has room. */
export async function assertBatchOpen(batchId, db) {
  const b = await one('SELECT * FROM batches WHERE id=$1 FOR UPDATE', [batchId], db);
  if (!b || !b.active) throw bad('Students can only be assigned to an active batch');
  const { n } = await one("SELECT COUNT(*) AS n FROM students WHERE batch_id=$1 AND status='active'", [batchId], db);
  if (n >= b.capacity) throw conflict(`Batch "${b.name}" is full (${b.capacity})`);
  return b;
}

/** Find the parent account by phone, or create one. Returns the temporary password for new accounts. */
export async function linkGuardian(db, studentId, g) {
  let user = await one('SELECT * FROM users WHERE phone=$1 OR (lower(email)=lower($2)) ORDER BY (phone=$1) DESC NULLS LAST LIMIT 1', [g.phone, g.email ?? null], db);
  let password = null;
  if (user && user.role !== 'parent') throw conflict(`That phone or email already belongs to a ${user.role} account`);
  if (!user) {
    password = tempPassword();
    user = await insert('users', {
      role: 'parent', full_name: g.full_name, phone: g.phone, email: g.email ?? null, password_hash: await hashPassword(password),
    }, db);
  }
  await db.query(
    'INSERT INTO student_guardians (student_id, user_id, relation) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [studentId, user.id, g.relation],
  );
  return password ? { name: user.full_name, login: g.phone, password } : null;
}

export async function registerStudent(actor, data) {
  const { guardian, fee_plan_ids, discount, discount_note, create_login, admission_payment, ...fields } = data;
  const age = (Date.parse(today()) - Date.parse(fields.dob)) / (365.25 * 864e5);
  if (age < 18 && !guardian) throw bad('A parent or guardian is required for students under 18');
  if (age < 18 && !fields.guardian_consent) throw bad('Parental consent is required for students under 18');

  const result = await tx(async (db) => {
    await assertBatchOpen(fields.batch_id, db);
    if (!fields.belt_level_id) {
      fields.belt_level_id = (await one('SELECT id FROM belt_levels ORDER BY rank_order LIMIT 1', [], db))?.id ?? null;
    }
    const { n } = await one("SELECT nextval('student_code_seq') AS n", [], db);
    const code = `KA-${today().slice(0, 4)}-${String(n).padStart(4, '0')}`;
    const student = await insert('students', { ...fields, code, qr_token: randomBytes(18).toString('base64url') }, db);
    const credentials = [];

    if (create_login) {
      const password = tempPassword();
      const u = await insert('users', { role: 'student', full_name: student.full_name, username: code, password_hash: await hashPassword(password) }, db);
      await db.query('UPDATE students SET user_id=$1 WHERE id=$2', [u.id, student.id]);
      credentials.push({ name: student.full_name, login: code, password });
    }
    if (guardian) {
      const c = await linkGuardian(db, student.id, guardian);
      if (c) credentials.push(c);
    }
    if (student.belt_level_id) {
      await insert('belt_history', { student_id: student.id, belt_level_id: student.belt_level_id, source: 'initial', approved_by: actor.id, promoted_on: student.joining_date }, db);
    }
    await insert('student_history', { student_id: student.id, event: 'admission', detail: `Admitted as ${code}`, user_id: actor.id }, db);

    for (const planId of fee_plan_ids) {
      const plan = await one('SELECT * FROM fee_plans WHERE id=$1 AND active', [planId], db);
      if (!plan) throw bad('Unknown fee plan');
      const off = Math.min(discount, plan.amount);
      if (plan.frequency === 'once') {
        await createInvoice(db, { student_id: student.id, fee_plan_id: plan.id, period: 'once', category: plan.category, description: plan.name, amount: plan.amount, due_date: today() });
      } else {
        await insert('student_fee_plans', { student_id: student.id, fee_plan_id: plan.id, discount: off, discount_note }, db);
      }
    }
    await audit(actor, 'create', 'student', student.id, { code }, db);
    await notifyFamily(student.id, 'registration', {}, `registration:${student.id}`, db);
    return { id: student.id, code, credentials };
  });

  await generateDues(today().slice(0, 7), result.id);
  if (admission_payment?.amount > 0) {
    const payment = await recordPayment(actor, { student_id: result.id, ...admission_payment });
    result.receipt_no = payment.receipt_no;
  }
  return result;
}
