import { one } from '../db.js';

/** Late counts as attended. Approved leave and cancelled classes are left out of the total. */
export const PERCENT = (a) => `ROUND(100.0 * COUNT(*) FILTER (WHERE ${a}.status IN ('present','late'))
  / NULLIF(COUNT(*) FILTER (WHERE ${a}.status IN ('present','late','absent')), 0), 1)`;

export const attendanceSummary = (studentId) => one(
  `SELECT COUNT(*) FILTER (WHERE a.status='present') AS present, COUNT(*) FILTER (WHERE a.status='late') AS late,
          COUNT(*) FILTER (WHERE a.status='absent') AS absent, COUNT(*) FILTER (WHERE a.status='leave_approved') AS leave,
          ${PERCENT('a')} AS percent
   FROM attendance a WHERE a.student_id=$1`,
  [studentId],
);
