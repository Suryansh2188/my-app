import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, hasToken, saveToken, setSignedOutHandler } from './api';
import { Form } from './form';
import { useAction, useFeedback } from './ui';

export type User = { id: number; role: string; full_name: string; email: string | null; phone: string | null; username: string | null; must_change_password: boolean };
type Auth = { user: User; setUser: (u: User) => void; signOut: () => void; isAdmin: boolean; isFamily: boolean };
const Ctx = createContext<Auth>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(!hasToken());

  useEffect(() => {
    setSignedOutHandler(() => { saveToken(null); setUser(null); });
    if (hasToken()) api<User>('/auth/me').then(setUser).catch(() => {}).finally(() => setReady(true));
  }, []);

  const signOut = async () => {
    await api('/auth/logout', 'POST').catch(() => {});
    saveToken(null);
    setUser(null);
    window.history.replaceState(null, '', '/');
  };

  if (!ready) return <p className="center muted">Loading…</p>;
  if (!user) return <SignIn onSignedIn={setUser} />;
  if (user.must_change_password) {
    return (
      <div className="sign-in">
        <h1>Choose your own password</h1>
        <div className="card"><ChangePassword onDone={setUser} /><button onClick={signOut}>Sign out</button></div>
      </div>
    );
  }
  return <Ctx.Provider value={{ user, setUser, signOut, isAdmin: ['admin', 'super_admin'].includes(user.role), isFamily: ['student', 'parent'].includes(user.role) }}>{children}</Ctx.Provider>;
}

export function ChangePassword({ onDone }: { onDone: (u: User) => void }) {
  const { toast } = useFeedback();
  const [round, setRound] = useState(0);
  return (
    <Form key={round} submitLabel="Change password" fields={[
      { key: 'current', label: 'Current password', type: 'password', required: true, wide: true },
      { key: 'password', label: 'New password (at least 8 characters)', type: 'password', required: true, wide: true },
    ]} onSubmit={async (d) => {
      const r = await api('/auth/change-password', 'POST', d);
      saveToken(r.token);
      toast('Password changed');
      setRound(round + 1);
      onDone(r.user);
    }} />
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { run, busy } = useAction();
  const { toast } = useFeedback();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (mode === 'login') {
        const r = await api('/auth/login', 'POST', { login: login.trim(), password });
        saveToken(r.token);
        onSignedIn(r.user);
      } else if (mode === 'forgot') {
        await api('/auth/forgot-password', 'POST', { login: login.trim() });
        setMode('reset'); setPassword('');
        toast('If the account exists, a code has been sent');
      } else {
        await api('/auth/reset-password', 'POST', { login: login.trim(), code: code.trim(), password });
        setMode('login'); setPassword('');
        toast('Password reset. Sign in with the new password.');
      }
    });
  };

  return (
    <div className="sign-in">
      <h1><span className="belt-mark" aria-hidden="true" />Karate Academy</h1>
      <form className="card form" onSubmit={submit}>
        <label className="field wide">Mobile number, email or student ID
          <input required autoFocus autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} />
        </label>
        {mode === 'reset' && <label className="field wide">6-digit code<input required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></label>}
        {mode !== 'forgot' && (
          <label className="field wide">{mode === 'reset' ? 'New password' : 'Password'}
            <input required type="password" autoComplete={mode === 'reset' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        <button className="primary wide" disabled={busy}>{mode === 'login' ? 'Sign in' : mode === 'forgot' ? 'Send code' : 'Reset password'}</button>
        <button type="button" className="link wide" onClick={() => setMode(mode === 'login' ? 'forgot' : 'login')}>{mode === 'login' ? 'Forgot password?' : 'Back to sign in'}</button>
      </form>
    </div>
  );
}
