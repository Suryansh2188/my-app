import { StrictMode, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router';
import { AuthGate, useAuth } from './auth';
import { FeedbackProvider } from './ui';
import { words } from './format';
import './styles.css';
import { Dashboard } from './pages/dashboard';
import { Student, Students } from './pages/students';
import { Attendance, Batches, Classes } from './pages/classes';
import { Fees, StudentFees } from './pages/fees';
import { Exam, Exams, Leave, Notices, Notifications } from './pages/community';
import { Belts, Expenses, Instructors, Parents, Profile, Reports, Settings, Users } from './pages/manage';

const A = ['admin', 'super_admin'];
const FAMILY = ['student', 'parent'];
const ALL = [...A, 'instructor', 'accountant', ...FAMILY];

type Item = { path: string; title: string; roles: string[]; page: ComponentType; group: string };
const MENU: Item[] = [
  { path: '/', title: 'Dashboard', roles: ALL, page: Dashboard, group: '' },
  { path: '/students', title: 'Students', roles: [...A, 'instructor', 'accountant', 'parent'], page: Students, group: 'Academy' },
  { path: '/classes', title: 'Classes & attendance', roles: [...A, 'instructor', ...FAMILY], page: Classes, group: 'Academy' },
  { path: '/batches', title: 'Batches', roles: [...A, 'instructor'], page: Batches, group: 'Academy' },
  { path: '/exams', title: 'Examinations', roles: [...A, 'instructor', ...FAMILY], page: Exams, group: 'Academy' },
  { path: '/leave', title: 'Leave', roles: [...A, 'instructor', ...FAMILY], page: Leave, group: 'Academy' },
  { path: '/notices', title: 'Notices', roles: ALL, page: Notices, group: 'Academy' },
  { path: '/fees', title: 'Fees & payments', roles: [...A, 'accountant', ...FAMILY], page: Fees, group: 'Finance' },
  { path: '/expenses', title: 'Expenses', roles: [...A, 'accountant'], page: Expenses, group: 'Finance' },
  { path: '/reports', title: 'Reports', roles: [...A, 'accountant'], page: Reports, group: 'Finance' },
  { path: '/instructors', title: 'Instructors', roles: A, page: Instructors, group: 'Manage' },
  { path: '/parents', title: 'Parents', roles: A, page: Parents, group: 'Manage' },
  { path: '/belts', title: 'Belt levels', roles: A, page: Belts, group: 'Manage' },
  { path: '/users', title: 'User accounts', roles: A, page: Users, group: 'Manage' },
  { path: '/settings', title: 'Settings', roles: A, page: Settings, group: 'Manage' },
  { path: '/notifications', title: 'Notifications', roles: ALL, page: Notifications, group: 'Me' },
  { path: '/profile', title: 'My profile', roles: ALL, page: Profile, group: 'Me' },
];

function Shell() {
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = MENU.filter((m) => m.roles.includes(user.role));
  const groups = [...new Set(menu.map((m) => m.group))];

  return (
    <div className="shell">
      <nav className={menuOpen ? 'sidebar open' : 'sidebar'} aria-label="Main">
        <div className="brand"><span className="belt-mark" aria-hidden="true" />Karate Academy
          <button className="menu-toggle" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>Menu</button>
        </div>
        <div className="nav-items">
          {groups.map((g) => (
            <div key={g}>
              {g && <p>{g}</p>}
              {menu.filter((m) => m.group === g).map((m) => <NavLink key={m.path} to={m.path} end={m.path === '/'} onClick={() => setMenuOpen(false)}>{m.title}</NavLink>)}
            </div>
          ))}
        </div>
      </nav>
      <div className="content">
        <header className="topbar">
          <span>{user.full_name} · <span className="muted">{words(user.role)}</span></span>
          <button onClick={signOut}>Sign out</button>
        </header>
        {/* Keyed by address so filters and loaded data never leak between records. */}
        <main key={pathname}>
          <Routes>
            {menu.map((m) => <Route key={m.path} path={m.path} element={<m.page />} />)}
            <Route path="/students/:id" element={<Student />} />
            {user.role !== 'instructor' && <Route path="/fees/:id" element={<StudentFees />} />}
            {(A.includes(user.role) || user.role === 'instructor') && <Route path="/attendance/:id" element={<Attendance />} />}
            <Route path="/exams/:id" element={<Exam />} />
            <Route path="*" element={<p className="muted">That page does not exist or is not available to you.</p>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <FeedbackProvider>
        <AuthGate><Shell /></AuthGate>
      </FeedbackProvider>
    </BrowserRouter>
  </StrictMode>,
);
