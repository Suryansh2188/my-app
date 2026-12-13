-- Karate Academy Management System schema.
-- Money is stored as integer paise to avoid floating point errors.
-- Every statement is idempotent so `npm run migrate` is safe to re-run.

CREATE TABLE IF NOT EXISTS users (
  id              SERIAL PRIMARY KEY,
  role            TEXT NOT NULL CHECK (role IN ('super_admin','admin','instructor','accountant','student','parent')),
  full_name       TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  username        TEXT,
  password_hash   TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  token_version   INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_uq ON users (phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_uq ON users (lower(username)) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_otps (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used        BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS belt_levels (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  rank_order    INTEGER NOT NULL UNIQUE,
  color         TEXT NOT NULL DEFAULT '#ffffff',
  min_months    INTEGER NOT NULL DEFAULT 0,
  min_attendance INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS instructors (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL UNIQUE REFERENCES users(id),
  address        TEXT,
  dan_grade      TEXT,
  certifications TEXT,
  experience     TEXT,
  joining_date   DATE,
  availability   TEXT,
  salary         BIGINT CHECK (salary >= 0),
  photo_file     TEXT
);

CREATE TABLE IF NOT EXISTS instructor_attendance (
  instructor_id INTEGER NOT NULL REFERENCES instructors(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('present','absent','late','leave_approved')),
  PRIMARY KEY (instructor_id, day)
);

CREATE TABLE IF NOT EXISTS batches (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  age_group     TEXT,
  skill_level   TEXT,
  days          INTEGER[] NOT NULL,          -- 0 = Sunday ... 6 = Saturday
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,
  instructor_id INTEGER REFERENCES instructors(id),
  capacity      INTEGER NOT NULL CHECK (capacity > 0),
  monthly_fee   BIGINT NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (end_time > start_time)
);

CREATE SEQUENCE IF NOT EXISTS student_code_seq;
CREATE TABLE IF NOT EXISTS students (
  id               SERIAL PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  user_id          INTEGER UNIQUE REFERENCES users(id),
  full_name        TEXT NOT NULL,
  dob              DATE NOT NULL,
  gender           TEXT CHECK (gender IN ('male','female','other')),
  phone            TEXT,
  email            TEXT,
  address          TEXT,
  joining_date     DATE NOT NULL DEFAULT CURRENT_DATE,
  belt_level_id    INTEGER REFERENCES belt_levels(id),
  batch_id         INTEGER REFERENCES batches(id),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended','graduated','left')),
  emergency_name   TEXT,
  emergency_phone  TEXT,
  medical_notes    TEXT,
  photo_consent    BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_consent BOOLEAN NOT NULL DEFAULT FALSE,
  photo_file       TEXT,
  qr_token         TEXT NOT NULL UNIQUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS students_batch_idx ON students (batch_id);

-- Admission, status and batch transfer history (never deleted).
CREATE TABLE IF NOT EXISTS student_history (
  id         SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  event      TEXT NOT NULL,
  detail     TEXT,
  user_id    INTEGER REFERENCES users(id),
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_guardians (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  relation   TEXT NOT NULL DEFAULT 'parent',
  PRIMARY KEY (student_id, user_id)
);

CREATE TABLE IF NOT EXISTS class_sessions (
  id            SERIAL PRIMARY KEY,
  batch_id      INTEGER NOT NULL REFERENCES batches(id),
  day           DATE NOT NULL,
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,
  instructor_id INTEGER REFERENCES instructors(id),   -- may be a substitute
  status        TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  note          TEXT,
  submitted_at  TIMESTAMPTZ,
  -- The date generated from the weekly timetable; kept on reschedule so it is not generated again.
  origin_day    DATE NOT NULL,
  UNIQUE (batch_id, origin_day),
  CHECK (end_time > start_time)
);

CREATE TABLE IF NOT EXISTS attendance (
  session_id INTEGER NOT NULL REFERENCES class_sessions(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  status     TEXT NOT NULL CHECK (status IN ('present','absent','late','leave_approved','cancelled')),
  method     TEXT NOT NULL DEFAULT 'manual' CHECK (method IN ('manual','qr','system')),
  marked_by  INTEGER REFERENCES users(id),
  marked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, student_id)
);

CREATE TABLE IF NOT EXISTS fee_plans (
  id        SERIAL PRIMARY KEY,
  name      TEXT NOT NULL,
  category  TEXT NOT NULL CHECK (category IN ('admission','monthly','quarterly','annual','examination','competition','uniform','equipment','other')),
  frequency TEXT NOT NULL CHECK (frequency IN ('once','monthly','quarterly','annual')),
  amount    BIGINT NOT NULL CHECK (amount >= 0),
  due_day   INTEGER NOT NULL DEFAULT 10 CHECK (due_day BETWEEN 1 AND 28),
  active    BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS student_fee_plans (
  student_id    INTEGER NOT NULL REFERENCES students(id),
  fee_plan_id   INTEGER NOT NULL REFERENCES fee_plans(id),
  discount      BIGINT NOT NULL DEFAULT 0 CHECK (discount >= 0),   -- discount / scholarship per cycle
  discount_note TEXT,
  start_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  PRIMARY KEY (student_id, fee_plan_id)
);

CREATE TABLE IF NOT EXISTS invoices (
  id          SERIAL PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES students(id),
  fee_plan_id INTEGER REFERENCES fee_plans(id),
  period      TEXT,                                -- e.g. 2026-12, 2026-Q4, 2026
  category    TEXT NOT NULL,
  description TEXT NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount >= 0),
  discount    BIGINT NOT NULL DEFAULT 0 CHECK (discount >= 0),
  late_fee    BIGINT NOT NULL DEFAULT 0 CHECK (late_fee >= 0),
  due_date    DATE NOT NULL,
  waived      BOOLEAN NOT NULL DEFAULT FALSE,
  reminded    BOOLEAN NOT NULL DEFAULT FALSE,
  overdue_notified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (discount <= amount),
  UNIQUE (student_id, fee_plan_id, period)
);

CREATE SEQUENCE IF NOT EXISTS receipt_seq;
CREATE TABLE IF NOT EXISTS payments (
  id              SERIAL PRIMARY KEY,
  student_id      INTEGER NOT NULL REFERENCES students(id),
  amount          BIGINT NOT NULL CHECK (amount > 0),
  method          TEXT NOT NULL CHECK (method IN ('cash','upi','bank_transfer','card','gateway')),
  reference       TEXT,
  receipt_no      TEXT NOT NULL UNIQUE,
  txn_ref         TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,
  received_on     DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by     INTEGER REFERENCES users(id),
  status          TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success','refunded','reversed')),
  reversal_reason TEXT,
  reversed_by     INTEGER REFERENCES users(id),
  reversed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- How each payment is applied to invoices. Unallocated money is advance credit.
CREATE TABLE IF NOT EXISTS payment_allocations (
  id         SERIAL PRIMARY KEY,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount     BIGINT NOT NULL CHECK (amount > 0),
  void       BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS alloc_invoice_idx ON payment_allocations (invoice_id) WHERE NOT void;

CREATE OR REPLACE VIEW invoice_view AS
SELECT i.*, x.paid,
       CASE WHEN i.waived THEN 0 ELSE GREATEST(i.amount - i.discount + i.late_fee - x.paid, 0) END AS balance,
       CASE
         WHEN i.waived THEN 'waived'
         WHEN i.amount - i.discount + i.late_fee - x.paid <= 0 THEN 'paid'
         WHEN i.due_date < CURRENT_DATE THEN 'overdue'
         WHEN x.paid = 0 AND EXISTS (SELECT 1 FROM payment_allocations a JOIN payments p ON p.id = a.payment_id
                                      WHERE a.invoice_id = i.id AND p.status = 'refunded') THEN 'refunded'
         WHEN x.paid > 0 THEN 'partial'
         ELSE 'pending'
       END AS status
FROM invoices i
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(amount), 0)::BIGINT AS paid FROM payment_allocations WHERE invoice_id = i.id AND NOT void
) x;

CREATE TABLE IF NOT EXISTS notices (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'general',
  audience     TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','batches','students','instructors','parents')),
  target_ids   INTEGER[] NOT NULL DEFAULT '{}',
  pinned       BOOLEAN NOT NULL DEFAULT FALSE,
  require_ack  BOOLEAN NOT NULL DEFAULT FALSE,
  publish_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ,
  attachment   TEXT,
  notified     BOOLEAN NOT NULL DEFAULT FALSE,
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notice_reads (
  notice_id  INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  acked_at   TIMESTAMPTZ,
  PRIMARY KEY (notice_id, user_id)
);

CREATE TABLE IF NOT EXISTS notification_templates (
  event   TEXT PRIMARY KEY,
  title   TEXT NOT NULL,
  body    TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event      TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  read       BOOLEAN NOT NULL DEFAULT FALSE,
  dedupe_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS belt_history (
  id            SERIAL PRIMARY KEY,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  belt_level_id INTEGER NOT NULL REFERENCES belt_levels(id),
  promoted_on   DATE NOT NULL DEFAULT CURRENT_DATE,
  source        TEXT NOT NULL CHECK (source IN ('initial','examination','approval')),
  exam_id       INTEGER,
  note          TEXT,
  approved_by   INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS examinations (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  exam_date      DATE NOT NULL,
  target_belt_id INTEGER NOT NULL REFERENCES belt_levels(id),
  fee            BIGINT NOT NULL DEFAULT 0 CHECK (fee >= 0),
  examiner_id    INTEGER REFERENCES instructors(id),
  venue          TEXT,
  completed      BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS exam_candidates (
  exam_id    INTEGER NOT NULL REFERENCES examinations(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  attended   BOOLEAN,
  kihon      INTEGER CHECK (kihon BETWEEN 0 AND 10),
  kata       INTEGER CHECK (kata BETWEEN 0 AND 10),
  kumite     INTEGER CHECK (kumite BETWEEN 0 AND 10),
  discipline INTEGER CHECK (discipline BETWEEN 0 AND 10),
  fitness    INTEGER CHECK (fitness BETWEEN 0 AND 10),
  knowledge  INTEGER CHECK (knowledge BETWEEN 0 AND 10),
  result     TEXT CHECK (result IN ('pass','fail','re_exam')),
  feedback   TEXT,
  PRIMARY KEY (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS performance_notes (
  id         SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  author_id  INTEGER NOT NULL REFERENCES users(id),
  note       TEXT NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id           SERIAL PRIMARY KEY,
  student_id   INTEGER REFERENCES students(id),
  instructor_id INTEGER REFERENCES instructors(id),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  from_date    DATE NOT NULL,
  to_date      DATE NOT NULL,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by   INTEGER REFERENCES users(id),
  decided_at   TIMESTAMPTZ,
  decision_note TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date),
  CHECK ((student_id IS NULL) <> (instructor_id IS NULL))
);

CREATE TABLE IF NOT EXISTS expenses (
  id           SERIAL PRIMARY KEY,
  category     TEXT NOT NULL CHECK (category IN ('rent','electricity','salaries','equipment','marketing','maintenance','events','other')),
  description  TEXT NOT NULL,
  amount       BIGINT NOT NULL CHECK (amount > 0),
  spent_on     DATE NOT NULL,
  receipt_file TEXT,
  created_by   INTEGER REFERENCES users(id),
  deleted      BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id        SERIAL PRIMARY KEY,
  user_id   INTEGER REFERENCES users(id),
  action    TEXT NOT NULL,
  entity    TEXT NOT NULL,
  entity_id TEXT,
  detail    JSONB,
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES
  ('academy_name', 'My Karate Academy'),
  ('academy_phone', ''),
  ('academy_email', ''),
  ('academy_address', ''),
  ('late_fee_amount', '0'),
  ('late_fee_grace_days', '5'),
  ('low_attendance_percent', '75'),
  ('late_after_minutes', '10'),
  ('attendance_edit_hours', '24'),
  ('reminder_days_before_due', '3')
ON CONFLICT DO NOTHING;

INSERT INTO notification_templates (event, title, body) VALUES
  ('registration', 'Welcome to {academy}', '{student} has been registered. Student ID: {code}.'),
  ('fee_due', 'Fee due soon', '{description} of {amount} for {student} is due on {date}.'),
  ('fee_overdue', 'Fee overdue', '{description} for {student} is overdue. Balance: {amount}.'),
  ('payment', 'Payment received', '{amount} received for {student}. Receipt {receipt}.'),
  ('absence', 'Absence recorded', '{student} was marked absent for {batch} on {date}.'),
  ('notice', 'New notice', '{title}'),
  ('reschedule', 'Class schedule change', '{batch} class: {detail}'),
  ('exam', 'Examination scheduled', '{student} is registered for {exam} on {date}.'),
  ('promotion', 'Belt promotion', 'Congratulations! {student} is now {belt}.'),
  ('birthday', 'Happy birthday', 'Happy birthday, {student}!'),
  ('leave', 'Leave request {status}', 'Leave from {from} to {to} was {status}.')
ON CONFLICT DO NOTHING;
