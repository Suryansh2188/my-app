// Integration tests against a real PostgreSQL database (it is wiped on each run).
import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://karate:karate@localhost:5432/karate_test';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.UPLOAD_DIR = '/tmp/karate-test-uploads';

const { default: request } = await import('supertest');
const { app } = await import('../src/app.js');
const { pool, migrate } = await import('../src/db.js');
const { hashPassword } = await import('../src/auth.js');
const { insert, today } = await import('../src/util.js');
const { runJobs } = await import('../src/jobs.js');
const { addDays } = await import('../src/services/schedule.js');
const ExcelJS = (await import('exceljs')).default;

const t = {}; // shared tokens and ids
const PASS = 'Passw0rd!';
const call = (who, method, url) => request(app)[method](`/api${url}`).set('Authorization', `Bearer ${t[who]}`);
const ok = async (req, status = 200) => {
  const res = await req;
  assert.equal(res.status, status, `${res.req.method} ${res.req.path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const login = async (who, id, password = PASS) => {
  const b = await ok(request(app).post('/api/auth/login').send({ login: id, password }));
  t[who] = b.token;
  return b;
};
/** Sign in with a temporary password and replace it. */
const activate = async (who, cred) => {
  await login(who, cred.login, cred.password);
  t[who] = (await ok(call(who, 'post', '/auth/change-password').send({ current: cred.password, password: PASS }))).token;
};
const fees = (who = 'admin', sid = t.kid) => ok(call(who, 'get', `/fees/students/${sid}`));

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  const password_hash = await hashPassword(PASS);
  await insert('users', { role: 'super_admin', full_name: 'Root', email: 'root@x.test', password_hash, must_change_password: false });
  await login('admin', 'root@x.test');
});
after(() => pool.end());

describe('setup and registration', () => {
  test('admin creates belts, staff, batches and fee plans', async () => {
    t.white = (await ok(call('admin', 'post', '/belts').send({ name: 'White', rank_order: 1 }), 201)).id;
    t.yellow = (await ok(call('admin', 'post', '/belts').send({ name: 'Yellow', rank_order: 2 }), 201)).id;
    const sensei = await ok(call('admin', 'post', '/instructors').send({ full_name: 'Sensei A', phone: '9100000001' }), 201);
    const other = await ok(call('admin', 'post', '/instructors').send({ full_name: 'Sensei B', phone: '9100000002' }), 201);
    t.inst = sensei.id; t.inst2 = other.id;
    await activate('sensei', sensei.credentials[0]);
    await activate('sensei2', other.credentials[0]);
    const acct = await ok(call('admin', 'post', '/users').send({ role: 'accountant', full_name: 'Acc', phone: '9100000003' }), 201);
    await activate('acct', acct.credentials[0]);
    const everyDay = [0, 1, 2, 3, 4, 5, 6];
    t.batch = (await ok(call('admin', 'post', '/batches').send({ name: 'Juniors', days: everyDay, start_time: '00:00', end_time: '01:00', instructor_id: t.inst, capacity: 2 }), 201)).id;
    t.batch2 = (await ok(call('admin', 'post', '/batches').send({ name: 'Seniors', days: [1], start_time: '18:00', end_time: '19:00', instructor_id: t.inst2, capacity: 5 }), 201)).id;
    t.monthly = (await ok(call('admin', 'post', '/fees/plans').send({ name: 'Tuition', category: 'monthly', frequency: 'monthly', amount: 100000, due_day: 28 }), 201)).id;
    t.admission = (await ok(call('admin', 'post', '/fees/plans').send({ name: 'Admission', category: 'admission', frequency: 'once', amount: 50000 }), 201)).id;
  });

  test('timetable clashes for the same instructor are refused', async () => {
    const res = await call('admin', 'post', '/batches').send({ name: 'Clash', days: [2], start_time: '00:30', end_time: '01:30', instructor_id: t.inst, capacity: 5 });
    assert.equal(res.status, 409);
  });

  test('registration issues an ID, logins and dues', async () => {
    const base = { dob: '2015-05-05', batch_id: t.batch, guardian_consent: true, medical_notes: 'Asthma', joining_date: addDays(today(), -40) };
    const noGuardian = await call('admin', 'post', '/students').send({ ...base, full_name: 'No Guardian' });
    assert.equal(noGuardian.status, 400);
    const guardian = { full_name: 'Parent One', phone: '9200000001' };
    const a = await ok(call('admin', 'post', '/students').send({
      ...base, full_name: 'Kid One', guardian, create_login: true, fee_plan_ids: [t.admission, t.monthly], discount: 10000,
      admission_payment: { amount: 50000, method: 'cash' },
    }), 201);
    assert.match(a.code, /^KA-\d{4}-\d{4}$/);
    assert.ok(a.receipt_no);
    t.kid = a.id; t.code = a.code;
    await activate('student', a.credentials[0]);
    await activate('parent', a.credentials[1]);
    // Sibling shares the parent account: no second credential is issued.
    const b = await ok(call('admin', 'post', '/students').send({ ...base, full_name: 'Kid Two', guardian }), 201);
    assert.equal(b.credentials.length, 0);
    t.kid2 = b.id;
    const c = await ok(call('admin', 'post', '/students').send({ ...base, full_name: 'Other Kid', batch_id: t.batch2, guardian: { full_name: 'Parent Two', phone: '9200000002' } }), 201);
    t.stranger = c.id;
    await activate('parent2', c.credentials[0]);
    const full = await call('admin', 'post', '/students').send({ ...base, full_name: 'Third', guardian });
    assert.equal(full.status, 409, 'batch capacity is enforced');
  });

  test('temporary passwords must be changed before anything else', async () => {
    const u = await ok(call('admin', 'post', '/users').send({ role: 'accountant', full_name: 'Temp', phone: '9100000009' }), 201);
    await login('temp', u.credentials[0].login, u.credentials[0].password);
    assert.equal((await call('temp', 'get', '/dashboard')).status, 403);
    await ok(call('admin', 'post', `/users/${u.id}/active`).send({ active: false }));
    assert.equal((await call('temp', 'get', '/auth/me')).status, 401, 'deactivation ends the session');
  });
});

describe('access control', () => {
  test('families see only their own children', async () => {
    const mine = await ok(call('parent', 'get', '/students'));
    assert.deepEqual(mine.map((s) => s.full_name), ['Kid One', 'Kid Two']);
    assert.equal((await ok(call('student', 'get', '/students'))).length, 1);
    for (const url of [`/students/${t.stranger}`, `/fees/students/${t.stranger}`, `/attendance/student/${t.stranger}`, `/students/${t.stranger}/id-card`]) {
      assert.equal((await call('parent', 'get', url)).status, 404, url);
    }
  });

  test('roles are limited to their own modules', async () => {
    for (const [who, url] of [['parent', '/users'], ['sensei', `/fees/students/${t.kid}`], ['sensei', '/fees/payments'], ['student', '/reports'], ['acct', '/users'], ['acct', `/attendance/student/${t.kid}`]]) {
      assert.equal((await call(who, 'get', url)).status, 403, `${who} ${url}`);
    }
    assert.equal((await call('sensei2', 'get', `/students/${t.kid}`)).status, 404, 'not their batch');
    assert.equal((await ok(call('sensei', 'get', `/students/${t.kid}`))).medical_notes, 'Asthma');
    assert.equal((await ok(call('acct', 'get', `/students/${t.kid}`))).medical_notes, undefined);
    assert.equal((await call('parent', 'post', '/fees/payments').send({ student_id: t.kid, amount: 100, method: 'cash' })).status, 403);
  });
});

describe('fees and payments', () => {
  test('discounted monthly due is generated once', async () => {
    await runJobs();
    await ok(call('admin', 'post', '/fees/generate').send({ month: today().slice(0, 7) }));
    const f = await fees();
    const monthly = f.invoices.filter((i) => i.category === 'monthly');
    assert.equal(monthly.length, 1);
    assert.equal(monthly[0].balance, 90000);
    assert.equal(f.invoices.find((i) => i.category === 'admission').status, 'paid');
    t.inv = monthly[0].id;
  });

  test('partial payment, idempotency and advance credit', async () => {
    const body = { student_id: t.kid, amount: 40000, method: 'upi', idempotency_key: 'abc' };
    const p1 = await ok(call('acct', 'post', '/fees/payments').send(body), 201);
    const again = await ok(call('acct', 'post', '/fees/payments').send(body), 201);
    assert.equal(again.id, p1.id, 'a double tap records one payment');
    let f = await fees();
    assert.equal(f.invoices.find((i) => i.id === t.inv).balance, 50000);
    assert.equal(f.invoices.find((i) => i.id === t.inv).status, 'partial');
    t.p2 = (await ok(call('acct', 'post', '/fees/payments').send({ student_id: t.kid, amount: 80000, method: 'cash' }), 201)).id;
    f = await fees();
    assert.equal(f.invoices.find((i) => i.id === t.inv).status, 'paid');
    assert.equal(f.credit, 30000);
    // The advance is used by the next charge automatically.
    const inv = await ok(call('acct', 'post', '/fees/invoices').send({ student_id: t.kid, category: 'uniform', description: 'Gi', amount: 45000 }), 201);
    f = await fees();
    assert.equal(f.credit, 0);
    assert.equal(f.invoices.find((i) => i.id === inv.id).balance, 15000);
    t.gi = inv.id;
  });

  test('refunds need an admin and restore balances', async () => {
    assert.equal((await call('acct', 'post', `/fees/payments/${t.p2}/reverse`).send({ type: 'refund', reason: 'x' })).status, 403);
    await ok(call('admin', 'post', `/fees/payments/${t.p2}/reverse`).send({ type: 'refund', reason: 'Paid twice' }));
    const f = await fees();
    assert.equal(f.invoices.find((i) => i.id === t.inv).balance, 50000);
    assert.equal(f.invoices.find((i) => i.id === t.gi).balance, 45000);
    assert.equal((await call('admin', 'post', `/fees/payments/${t.p2}/reverse`).send({ type: 'refund', reason: 'again' })).status, 409);
  });

  test('late fee is applied once after the grace period', async () => {
    await ok(call('admin', 'patch', '/settings').send({ late_fee_amount: 5000, late_fee_grace_days: 2 }));
    await ok(call('admin', 'patch', `/fees/invoices/${t.gi}`).send({ due_date: addDays(today(), -10), reason: 'test' }));
    await runJobs();
    await runJobs();
    const gi = (await fees()).invoices.find((i) => i.id === t.gi);
    assert.equal(gi.late_fee, 5000);
    assert.equal(gi.status, 'overdue');
  });

  test('parents download receipts for their own children only', async () => {
    const pid = (await fees('parent')).payments[0].id;
    const res = await call('parent', 'get', `/fees/payments/${pid}/receipt`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /pdf/);
    assert.equal((await call('parent2', 'get', `/fees/payments/${pid}/receipt`)).status, 404);
  });
});

describe('attendance', () => {
  test('instructor submits, percentage is right, edits are audited', async () => {
    const sessions = await ok(call('sensei', 'get', `/sessions?from=${addDays(today(), -1)}&to=${addDays(today(), 3)}&batch_id=${t.batch}`));
    t.session = sessions.find((s) => s.day === today()).id;
    t.future = sessions.find((s) => s.day > today()).id;
    const roster = await ok(call('sensei', 'get', `/sessions/${t.session}/attendance`));
    assert.equal(roster.students.length, 2);
    assert.equal((await call('sensei2', 'get', `/sessions/${t.session}/attendance`)).status, 403);
    assert.equal((await call('sensei', 'post', `/sessions/${t.future}/attendance`).send({ records: [{ student_id: t.kid, status: 'present' }] })).status, 400);
    await ok(call('sensei', 'post', `/sessions/${t.session}/attendance`).send({ records: [{ student_id: t.kid, status: 'absent' }, { student_id: t.kid2, status: 'present' }] }));
    assert.equal((await ok(call('parent', 'get', `/students/${t.kid}`))).attendance.percent, 0);
    assert.ok((await ok(call('parent', 'get', '/notifications'))).some((n) => n.event === 'absence'));
    await ok(call('sensei', 'post', `/sessions/${t.session}/attendance`).send({ records: [{ student_id: t.kid2, status: 'late' }] }));
    assert.ok((await ok(call('admin', 'get', '/audit'))).some((a) => a.action === 'edit_attendance'));
  });

  test('instructor is locked out after the edit window', async () => {
    await pool.query("UPDATE class_sessions SET submitted_at = now() - interval '2 days' WHERE id=$1", [t.session]);
    const body = { records: [{ student_id: t.kid2, status: 'present' }] };
    assert.equal((await call('sensei', 'post', `/sessions/${t.session}/attendance`).send(body)).status, 403);
    await ok(call('admin', 'post', `/sessions/${t.session}/attendance`).send(body));
  });

  test('approved leave turns an absence into leave', async () => {
    const l = await ok(call('parent', 'post', '/leave').send({ student_id: t.kid, from_date: today(), to_date: today(), reason: 'Fever' }), 201);
    await ok(call('admin', 'post', `/leave/${l.id}/decide`).send({ status: 'approved' }));
    const s = await ok(call('parent', 'get', `/students/${t.kid}`));
    assert.equal(s.attendance.leave, 1);
    assert.equal(s.attendance.percent, null);
    assert.equal((await call('parent', 'post', '/leave').send({ student_id: t.stranger, from_date: today(), to_date: today(), reason: 'x' })).status, 404);
  });

  test('QR scan marks a student of the batch', async () => {
    await pool.query('UPDATE class_sessions SET submitted_at = now() WHERE id=$1', [t.session]);
    const card = await ok(call('student', 'get', `/students/${t.kid}`));
    const r = await ok(call('sensei', 'post', `/sessions/${t.session}/scan`).send({ token: card.qr_token }));
    assert.ok(['present', 'late'].includes(r.status));
    assert.equal((await call('sensei', 'post', `/sessions/${t.session}/scan`).send({ token: 'nope' })).status, 400);
  });
});

describe('notices', () => {
  test('targeting, scheduling and acknowledgement', async () => {
    const n = await ok(call('admin', 'post', '/notices').send({ title: 'Seniors only', body: 'x', audience: 'batches', target_ids: [t.batch2], require_ack: true }), 201);
    await ok(call('admin', 'post', '/notices').send({ title: 'Later', body: 'x', publish_at: new Date(Date.now() + 864e5).toISOString() }), 201);
    assert.deepEqual((await ok(call('parent', 'get', '/notices'))).map((x) => x.title), []);
    assert.deepEqual((await ok(call('parent2', 'get', '/notices'))).map((x) => x.title), ['Seniors only']);
    assert.equal((await call('parent', 'post', `/notices/${n.id}/ack`)).status, 404);
    await ok(call('parent2', 'post', `/notices/${n.id}/ack`));
    assert.equal((await ok(call('admin', 'get', `/notices/${n.id}/reads`))).length, 1);
  });
});

describe('examinations', () => {
  test('eligible student passes, is promoted and gets a certificate', async () => {
    const exam = await ok(call('admin', 'post', '/exams').send({ name: 'Grading', exam_date: today(), target_belt_id: t.yellow, fee: 20000, examiner_id: t.inst }), 201);
    const eligible = await ok(call('admin', 'get', `/exams/${exam.id}/eligible`));
    assert.ok(eligible.find((s) => s.id === t.kid).eligible);
    await ok(call('admin', 'post', `/exams/${exam.id}/candidates`).send({ student_ids: [t.kid] }), 201);
    assert.equal((await call('admin', 'post', `/exams/${exam.id}/finalize`)).status, 400, 'results required');
    await ok(call('sensei', 'patch', `/exams/${exam.id}/candidates/${t.kid}`).send({ attended: true, kata: 8, kihon: 7, result: 'pass' }));
    assert.equal((await ok(call('parent', 'get', `/exams/${exam.id}/candidates`)))[0].result, undefined, 'hidden until published');
    assert.equal((await ok(call('admin', 'post', `/exams/${exam.id}/finalize`))).promoted, 1);
    const s = await ok(call('parent', 'get', `/students/${t.kid}`));
    assert.equal(s.belt_name, 'Yellow');
    const cert = await call('parent', 'get', `/belts/certificate/${s.belts[0].id}`);
    assert.equal(cert.status, 200);
    assert.ok((await fees()).invoices.some((i) => i.category === 'examination'));
  });
});

describe('reports, dashboards and files', () => {
  test('every report runs and exports', async () => {
    const list = await ok(call('admin', 'get', '/reports'));
    assert.equal(list.length, 14);
    for (const r of list) {
      await ok(call('admin', 'get', `/reports/${r.key}`));
      for (const format of ['xlsx', 'pdf']) assert.equal((await call('admin', 'get', `/reports/${r.key}?format=${format}`)).status, 200, `${r.key} ${format}`);
    }
    assert.equal((await call('acct', 'get', '/reports/student-status')).status, 403);
  });

  test('every role gets a dashboard', async () => {
    for (const who of ['admin', 'sensei', 'acct', 'student', 'parent']) await ok(call(who, 'get', '/dashboard'));
  });

  test('uploads are checked by content', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await ok(call('admin', 'post', `/students/${t.kid}/photo`).attach('file', png, 'a.png'));
    assert.equal((await call('admin', 'post', `/students/${t.kid}/photo`).attach('file', Buffer.from('<html>'), 'a.png')).status, 400);
    assert.equal((await call('parent2', 'get', `/students/${t.kid}/photo`)).status, 404);
  });

  test('Excel import reports bad rows and keeps good ones', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('s');
    ws.addRow(['full_name', 'dob', 'batch', 'guardian_name', 'guardian_phone', 'guardian_consent']);
    ws.addRow(['Imported Kid', '2014-01-02', 'seniors', 'P Three', '9200000003', 'yes']);
    ws.addRow(['Bad Row', 'not-a-date', 'Seniors', 'P', '9200000004', 'yes']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await ok(call('admin', 'post', '/students/import').attach('file', buf, 's.xlsx'));
    assert.equal(r.created, 1);
    assert.equal(r.errors[0].row, 3);
  });

  test('password reset with a one-time code', async () => {
    let code;
    const log = console.log;
    console.log = (m) => { code = /: (\d{6})$/.exec(m)?.[1] ?? code; };
    await ok(request(app).post('/api/auth/forgot-password').send({ login: '9200000001' }));
    console.log = log;
    await ok(request(app).post('/api/auth/reset-password').send({ login: '9200000001', code, password: 'Newpass123' }));
    assert.equal((await call('parent', 'get', '/auth/me')).status, 401);
    await login('parent', '9200000001', 'Newpass123');
  });
});
