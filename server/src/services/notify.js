import { pool, one, rows } from '../db.js';
import { familyUserIds } from '../auth.js';

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/** Create in-app notifications from a configurable template. dedupeKey stops repeats. */
export async function notify(userIds, event, vars = {}, dedupeKey = null, db = pool) {
  if (!userIds.length) return;
  const t = await one('SELECT * FROM notification_templates WHERE event=$1 AND enabled', [event], db);
  if (!t) return;
  const academy = (await one("SELECT value FROM settings WHERE key='academy_name'", [], db))?.value;
  const all = { academy, ...vars };
  await db.query(
    `INSERT INTO notifications (user_id, event, title, body, dedupe_key)
     SELECT u, $2, $3, $4, $5 FROM unnest($1::int[]) u ON CONFLICT DO NOTHING`,
    [userIds, event, fill(t.title, all), fill(t.body, all), dedupeKey],
  );
}

export async function notifyFamily(studentId, event, vars = {}, dedupeKey = null, db = pool) {
  const student = await one('SELECT full_name, code FROM students WHERE id=$1', [studentId], db);
  await notify(await familyUserIds(studentId, db), event, { student: student.full_name, code: student.code, ...vars }, dedupeKey, db);
}

/**
 * SQL condition: notice `n` is addressed to the user in $userParam with role in $roleParam.
 * Used both to list notices and to fan out notifications, so the two can never disagree.
 */
export const noticeVisible = (u, role) => `(
  n.audience = 'all'
  OR (n.audience = 'instructors' AND ${role} = 'instructor')
  OR (n.audience = 'parents' AND ${role} = 'parent')
  OR (n.audience = 'batches' AND (
        EXISTS (SELECT 1 FROM students s WHERE s.batch_id = ANY(n.target_ids) AND (s.user_id = ${u}
                 OR s.id IN (SELECT student_id FROM student_guardians WHERE user_id = ${u})))
        OR EXISTS (SELECT 1 FROM batches b JOIN instructors i ON i.id = b.instructor_id
                    WHERE b.id = ANY(n.target_ids) AND i.user_id = ${u})))
  OR (n.audience = 'students' AND EXISTS (SELECT 1 FROM students s WHERE s.id = ANY(n.target_ids) AND (s.user_id = ${u}
        OR s.id IN (SELECT student_id FROM student_guardians WHERE user_id = ${u}))))
)`;

/** Send notifications for notices whose publish time has arrived. */
export async function publishDueNotices() {
  const due = await rows(
    `UPDATE notices SET notified = TRUE
     WHERE NOT notified AND publish_at <= now() AND (expires_at IS NULL OR expires_at > now()) RETURNING id, title`,
  );
  for (const notice of due) {
    const users = await rows(
      `SELECT u.id FROM users u, notices n WHERE n.id=$1 AND u.active AND u.role NOT IN ('admin','super_admin') AND ${noticeVisible('u.id', 'u.role')}`,
      [notice.id],
    );
    await notify(users.map((u) => u.id), 'notice', { title: notice.title }, `notice:${notice.id}`);
  }
}
