import { randomUUID } from 'node:crypto';
import { one, rows, tx } from '../db.js';
import { bad, conflict, money, settings, today, audit, insert } from '../util.js';
import { notifyFamily } from './notify.js';

// All money movements for a student are serialised on the student row.
const lockStudent = async (db, studentId) => {
  const s = await one('SELECT id FROM students WHERE id=$1 FOR UPDATE', [studentId], db);
  if (!s) throw bad('Unknown student');
};

const openInvoices = (db, studentId, onlyId = null) =>
  rows(
    `SELECT id, balance FROM invoice_view WHERE student_id=$1 AND balance > 0 AND ($2::int IS NULL OR id=$2)
     ORDER BY due_date, id`,
    [studentId, onlyId], db,
  );

async function allocate(db, paymentId, available, invoices) {
  for (const inv of invoices) {
    if (available <= 0) break;
    const part = Math.min(available, inv.balance);
    await db.query('INSERT INTO payment_allocations (payment_id, invoice_id, amount) VALUES ($1,$2,$3)', [paymentId, inv.id, part]);
    available -= part;
  }
}

/** Apply any unused advance money to open invoices. */
export async function applyCredit(db, studentId) {
  const credits = await rows(
    `SELECT p.id, p.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = p.id AND NOT a.void), 0)::bigint AS free
     FROM payments p WHERE p.student_id=$1 AND p.status='success' ORDER BY p.id`,
    [studentId], db,
  );
  for (const c of credits) {
    if (c.free > 0) await allocate(db, c.id, c.free, await openInvoices(db, studentId));
  }
}

export async function creditBalance(studentId, db) {
  return (await one(
    `SELECT (COALESCE((SELECT SUM(amount) FROM payments WHERE student_id=$1 AND status='success'), 0)
           - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
                        WHERE p.student_id=$1 AND p.status='success' AND NOT a.void), 0))::bigint AS credit`,
    [studentId], db,
  )).credit;
}

export async function createInvoice(db, data) {
  await lockStudent(db, data.student_id);
  const inv = await insert('invoices', data, db);
  await applyCredit(db, data.student_id);
  return inv;
}

export async function recordPayment(user, { student_id, amount, method, reference, invoice_id, received_on, idempotency_key }) {
  return tx(async (db) => {
    await lockStudent(db, student_id);
    if (idempotency_key) {
      const prior = await one('SELECT * FROM payments WHERE idempotency_key=$1', [idempotency_key], db);
      if (prior) {
        if (prior.student_id !== student_id || prior.amount !== amount) throw conflict('Idempotency key was used for a different payment');
        return prior;
      }
    }
    const targets = await openInvoices(db, student_id, invoice_id ?? null);
    if (invoice_id && !targets.length) throw bad('That invoice has nothing left to pay for this student');
    const { n } = await one("SELECT nextval('receipt_seq') AS n", [], db);
    const payment = await insert('payments', {
      student_id, amount, method, reference, idempotency_key,
      received_on: received_on ?? today(),
      receipt_no: `RCP-${today().slice(0, 4)}-${String(n).padStart(6, '0')}`,
      txn_ref: `TXN-${randomUUID()}`,
      recorded_by: user.id,
    }, db);
    await allocate(db, payment.id, amount, targets);
    await applyCredit(db, student_id); // anything left over pays other dues, else stays as advance
    await audit(user, 'payment', 'payment', payment.id, { amount, method }, db);
    await notifyFamily(student_id, 'payment', { amount: money(amount), receipt: payment.receipt_no }, `payment:${payment.id}`, db);
    return payment;
  });
}

/** Refund (money returned) or reversal (entry made in error). The original record is kept. */
export async function reversePayment(user, paymentId, { type, reason }) {
  return tx(async (db) => {
    const found = await one('SELECT student_id FROM payments WHERE id=$1', [paymentId], db);
    if (!found) throw bad('Unknown payment');
    await lockStudent(db, found.student_id);
    const p = await one(
      `UPDATE payments SET status=$2, reversal_reason=$3, reversed_by=$4, reversed_at=now()
       WHERE id=$1 AND status='success' RETURNING *`,
      [paymentId, type === 'refund' ? 'refunded' : 'reversed', reason, user.id], db,
    );
    if (!p) throw conflict('Payment was already refunded or reversed');
    await db.query('UPDATE payment_allocations SET void=TRUE WHERE payment_id=$1', [paymentId]);
    await applyCredit(db, p.student_id);
    await audit(user, type, 'payment', paymentId, { reason, amount: p.amount }, db);
    return p;
  });
}

const periodFor = (frequency, month) => {
  const [y, m] = month.split('-').map(Number);
  if (frequency === 'monthly') return month;
  if (frequency === 'quarterly') return `${y}-Q${Math.ceil(m / 3)}`;
  if (frequency === 'annual') return String(y);
  return 'once';
};

/** Generate dues for a month (YYYY-MM). Safe to run repeatedly. */
export async function generateDues(month, studentId = null) {
  const assignments = await rows(
    `SELECT sfp.*, fp.name, fp.category, fp.frequency, fp.amount, fp.due_day
     FROM student_fee_plans sfp
     JOIN fee_plans fp ON fp.id = sfp.fee_plan_id AND fp.active
     JOIN students s ON s.id = sfp.student_id AND s.status = 'active'
     WHERE to_char(sfp.start_date, 'YYYY-MM') <= $1 AND ($2::int IS NULL OR s.id = $2)`,
    [month, studentId],
  );
  let created = 0;
  for (const a of assignments) {
    await tx(async (db) => {
      await lockStudent(db, a.student_id);
      const period = periodFor(a.frequency, month);
      const dueInMonth = `${month}-${String(a.due_day).padStart(2, '0')}`;
      const inv = await one(
        `INSERT INTO invoices (student_id, fee_plan_id, period, category, description, amount, discount, due_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7, GREATEST($8::date, $9::date))
         ON CONFLICT (student_id, fee_plan_id, period) DO NOTHING RETURNING id`,
        [a.student_id, a.fee_plan_id, period, a.category, period === 'once' ? a.name : `${a.name} (${period})`,
          a.amount, Math.min(a.discount, a.amount), dueInMonth, a.start_date], db,
      );
      if (inv) {
        created += 1;
        await applyCredit(db, a.student_id);
      }
    });
  }
  return created;
}

export async function applyLateFees() {
  const s = await settings();
  const amount = Number(s.late_fee_amount);
  if (!(amount > 0)) return 0;
  const r = await rows(
    `UPDATE invoices SET late_fee=$1 WHERE id IN (
       SELECT id FROM invoice_view WHERE balance > 0 AND late_fee = 0 AND due_date + $2::int < CURRENT_DATE) RETURNING id`,
    [amount, Number(s.late_fee_grace_days)],
  );
  return r.length;
}

export async function feeReminders() {
  const s = await settings();
  const due = await rows(
    `SELECT * FROM invoice_view WHERE balance > 0 AND NOT reminded AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + $1::int`,
    [Number(s.reminder_days_before_due)],
  );
  const overdue = await rows('SELECT * FROM invoice_view WHERE balance > 0 AND NOT overdue_notified AND due_date < CURRENT_DATE');
  for (const [list, event, flag] of [[due, 'fee_due', 'reminded'], [overdue, 'fee_overdue', 'overdue_notified']]) {
    for (const i of list) {
      await notifyFamily(i.student_id, event, { description: i.description, amount: money(i.balance), date: i.due_date }, `${event}:${i.id}`);
      await rows(`UPDATE invoices SET ${flag}=TRUE WHERE id=$1`, [i.id]);
    }
  }
}
