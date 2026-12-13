// `npm run seed` creates the first super admin and belt levels.
// `npm run seed -- --demo` also adds sample data for trying the app (never use on a real database).
import { migrate, pool, one } from '../src/db.js';
import { insert, today } from '../src/util.js';
import { hashPassword, tempPassword } from '../src/auth.js';
import { registerStudent } from '../src/services/students.js';
import { generateSessions, addDays } from '../src/services/schedule.js';

const demo = process.argv.includes('--demo');
if (demo && process.env.NODE_ENV === 'production') throw new Error('Demo data is not allowed in production');
await migrate();

if (!(await one('SELECT 1 FROM belt_levels LIMIT 1'))) {
  const belts = [['White', '#f8fafc', 0], ['Yellow', '#facc15', 3], ['Orange', '#fb923c', 3], ['Green', '#22c55e', 4], ['Blue', '#3b82f6', 6], ['Brown', '#92400e', 6], ['Black', '#111827', 12]];
  for (const [i, [name, color, min_months]] of belts.entries()) {
    await insert('belt_levels', { name: `${name} Belt`, rank_order: i + 1, color, min_months, min_attendance: i ? 70 : 0 });
  }
}

if (!(await one("SELECT 1 FROM users WHERE role='super_admin'"))) {
  const email = process.env.ADMIN_EMAIL || 'admin@academy.local';
  const password = process.env.ADMIN_PASSWORD || (demo ? 'Demo@1234' : tempPassword());
  const admin = await insert('users', { role: 'super_admin', full_name: 'Academy Admin', email, password_hash: await hashPassword(password), must_change_password: !demo });
  console.log(`Super admin created: ${email} / ${password}`);

  if (demo) {
    const pass = await hashPassword('Demo@1234');
    const account = (role, full_name, phone) => insert('users', { role, full_name, phone, password_hash: pass, must_change_password: false });
    const sensei = await account('instructor', 'Sensei Arjun Mehta', '9000000001');
    const inst = await insert('instructors', { user_id: sensei.id, dan_grade: '3rd Dan', joining_date: '2022-04-01', salary: 3000000 });
    await account('accountant', 'Priya Accounts', '9000000002');
    const days = [0, 1, 2, 3, 4, 5, 6];
    const kids = await insert('batches', { name: 'Junior Evening', age_group: '6-12', skill_level: 'Beginner', days, start_time: '17:00', end_time: '18:00', instructor_id: inst.id, capacity: 25, monthly_fee: 150000 });
    await insert('batches', { name: 'Senior Evening', age_group: '13+', skill_level: 'Intermediate', days: [1, 3, 5], start_time: '18:15', end_time: '19:30', instructor_id: inst.id, capacity: 20, monthly_fee: 200000 });
    const monthly = await insert('fee_plans', { name: 'Monthly Tuition', category: 'monthly', frequency: 'monthly', amount: 150000, due_day: 20 });
    const admission = await insert('fee_plans', { name: 'Admission Fee', category: 'admission', frequency: 'once', amount: 100000 });
    for (const [name, dob] of [['Aarav Sharma', '2016-03-14'], ['Diya Sharma', '2018-07-02'], ['Kabir Khan', '2015-11-23']]) {
      await registerStudent(admin, {
        full_name: name, dob, batch_id: kids.id, joining_date: addDays(today(), -120), guardian_consent: true,
        guardian: name.endsWith('Sharma') ? { full_name: 'Neha Sharma', phone: '9000000003', relation: 'mother' } : { full_name: 'Imran Khan', phone: '9000000004', relation: 'father' },
        fee_plan_ids: [admission.id, monthly.id], discount: 0, create_login: name === 'Aarav Sharma',
        emergency_name: 'Home', emergency_phone: '9000000009',
      });
    }
    // Make demo logins usable straight away.
    await pool.query("UPDATE users SET password_hash=$1, must_change_password=FALSE WHERE role IN ('parent','student')", [pass]);
    await insert('notices', { title: 'Welcome to the new academy app', body: 'Fees, attendance and notices are now available here.', pinned: true, created_by: admin.id });
    await generateSessions();
    console.log('Demo logins (password Demo@1234): 9000000001 instructor, 9000000002 accountant, 9000000003 parent, KA-<year>-0001 student');
  }
}
await pool.end();
