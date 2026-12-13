export type MenuItem = { name: string; title: string; icon: string; roles: string[] };

const A = ['admin', 'super_admin'];
const FAMILY = ['student', 'parent'];

export const MENU: MenuItem[] = [
  { name: 'Students', title: 'Students', icon: '🥋', roles: [...A, 'instructor', 'accountant', 'parent'] },
  { name: 'Classes', title: 'Classes & attendance', icon: '📅', roles: [...A, 'instructor', ...FAMILY] },
  { name: 'Batches', title: 'Batches', icon: '👥', roles: [...A, 'instructor'] },
  { name: 'Fees', title: 'Fees & payments', icon: '💰', roles: [...A, 'accountant', ...FAMILY] },
  { name: 'Notices', title: 'Notices', icon: '📢', roles: [...A, 'instructor', 'accountant', ...FAMILY] },
  { name: 'Exams', title: 'Examinations', icon: '🎓', roles: [...A, 'instructor', ...FAMILY] },
  { name: 'Leave', title: 'Leave', icon: '🗓️', roles: [...A, 'instructor', ...FAMILY] },
  { name: 'Instructors', title: 'Instructors', icon: '🧑‍🏫', roles: A },
  { name: 'Parents', title: 'Parents', icon: '👪', roles: A },
  { name: 'Belts', title: 'Belt levels', icon: '🏅', roles: A },
  { name: 'Expenses', title: 'Expenses', icon: '🧾', roles: [...A, 'accountant'] },
  { name: 'Reports', title: 'Reports', icon: '📊', roles: [...A, 'accountant'] },
  { name: 'Users', title: 'User accounts', icon: '🔑', roles: A },
  { name: 'Settings', title: 'Settings', icon: '⚙️', roles: A },
  { name: 'Notifications', title: 'Notifications', icon: '🔔', roles: [...A, 'instructor', 'accountant', ...FAMILY] },
  { name: 'Profile', title: 'My profile', icon: '👤', roles: [...A, 'instructor', 'accountant', ...FAMILY] },
];

export const menuFor = (role: string) => MENU.filter((m) => m.roles.includes(role));
