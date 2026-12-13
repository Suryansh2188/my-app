import { rows } from './db.js';
import { today } from './util.js';
import { generateSessions } from './services/schedule.js';
import { generateDues, applyLateFees, feeReminders } from './services/fees.js';
import { publishDueNotices, notifyFamily } from './services/notify.js';

async function birthdays() {
  const list = await rows("SELECT id FROM students WHERE status='active' AND to_char(dob,'MM-DD') = to_char(CURRENT_DATE,'MM-DD')");
  for (const s of list) await notifyFamily(s.id, 'birthday', {}, `birthday:${today().slice(0, 4)}:${s.id}`);
}

/** Every task is idempotent, so running it often is safe. */
export async function runJobs() {
  for (const task of [generateSessions, () => generateDues(today().slice(0, 7)), applyLateFees, feeReminders, birthdays, publishDueNotices]) {
    try {
      await task();
    } catch (e) {
      console.error('Scheduled job failed', e);
    }
  }
}
