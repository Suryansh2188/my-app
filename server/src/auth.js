import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { one, rows } from './db.js';
import { HttpError, forbidden, notFound } from './util.js';

const SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'dev-only-secret');
if (!SECRET) throw new Error('JWT_SECRET must be set in production');

export const hashPassword = (p) => bcrypt.hash(p, 10);
export const checkPassword = (p, h) => bcrypt.compare(p, h);
export const tempPassword = () => randomBytes(6).toString('base64url');

export const signToken = (user) => jwt.sign({ sub: user.id, v: user.token_version }, SECRET, { expiresIn: '7d' });

export const publicUser = (u) => ({
  id: u.id, role: u.role, full_name: u.full_name, email: u.email, phone: u.phone,
  username: u.username, must_change_password: u.must_change_password,
});

export async function authenticate(req, _res, next) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    throw new HttpError(401, 'Please sign in');
  }
  // Checked on every request so deactivation and password changes take effect immediately.
  const user = await one('SELECT * FROM users WHERE id=$1', [payload.sub]);
  if (!user || !user.active || user.token_version !== payload.v) throw new HttpError(401, 'Session ended, please sign in again');
  if (user.must_change_password && !['/api/auth/me', '/api/auth/change-password', '/api/auth/logout'].includes(req.baseUrl + req.path)) {
    throw new HttpError(403, 'Change your temporary password first');
  }
  req.user = user;
  if (user.role === 'instructor') {
    req.instructorId = (await one('SELECT id FROM instructors WHERE user_id=$1', [user.id]))?.id ?? -1;
  }
  next();
}

export const isAdmin = (u) => u.role === 'admin' || u.role === 'super_admin';

/** Route guard. Admin and super_admin are always allowed. */
export const allow = (...roles) => (req, _res, next) => {
  if (!isAdmin(req.user) && !roles.includes(req.user.role)) throw forbidden();
  next();
};

/** Batches an instructor is responsible for: their own, or ones they substitute for around now. */
export const instructorBatchSql = (p) => `
  SELECT id FROM batches WHERE instructor_id = ${p}
  UNION SELECT batch_id FROM class_sessions WHERE instructor_id = ${p} AND day BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 7`;

/**
 * SQL condition limiting students (alias `s`) to the ones this user may see.
 * Pushes any needed parameter onto `params`.
 */
export function studentScope(req, params, alias = 's') {
  const { user } = req;
  if (isAdmin(user) || user.role === 'accountant') return 'TRUE';
  if (user.role === 'instructor') {
    params.push(req.instructorId);
    return `${alias}.batch_id IN (${instructorBatchSql(`$${params.length}`)})`;
  }
  params.push(user.id);
  if (user.role === 'student') return `${alias}.user_id = $${params.length}`;
  return `${alias}.id IN (SELECT student_id FROM student_guardians WHERE user_id = $${params.length})`;
}

/** Load a student or fail with 404 when it does not exist or is outside the caller's scope. */
export async function getStudent(req, studentId, db) {
  const params = [Number(studentId) || 0];
  const s = await one(`SELECT s.* FROM students s WHERE s.id=$1 AND ${studentScope(req, params)}`, params, db);
  if (!s) throw notFound('Student not found');
  return s;
}

export async function familyUserIds(studentId, db) {
  return (await rows(
    `SELECT user_id AS id FROM students WHERE id=$1 AND user_id IS NOT NULL
     UNION SELECT user_id FROM student_guardians WHERE student_id=$1`,
    [studentId], db,
  )).map((r) => r.id);
}
