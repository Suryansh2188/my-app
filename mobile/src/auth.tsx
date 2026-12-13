import React, { createContext, useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { api, loadToken, saveToken, setSignedOutHandler } from './api';
import { Button, Card, Input, Screen, Title, colors, s, useAction, useFeedback } from './ui';

export type User = { id: number; role: string; full_name: string; email: string | null; phone: string | null; username: string | null; must_change_password: boolean };
type Auth = { user: User; setUser: (u: User | null) => void; signOut: () => Promise<void> };
const Ctx = createContext<Auth>(null!);
export const useAuth = () => useContext(Ctx);
export const useIsAdmin = () => ['admin', 'super_admin'].includes(useAuth().user.role);

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setSignedOutHandler(() => { saveToken(null); setUser(null); });
    loadToken()
      .then(async (t) => { if (t) setUser(await api<User>('/auth/me')); })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const signOut = async () => {
    await api('/auth/logout', 'POST').catch(() => {});
    await saveToken(null);
    setUser(null);
  };

  if (!ready) return <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />;
  if (!user) return <SignIn onSignedIn={setUser} />;
  if (user.must_change_password) {
    return <Screen><Title>Choose your own password</Title><Card><ChangePassword onDone={setUser} /><Button title="Sign out" kind="plain" onPress={signOut} /></Card></Screen>;
  }
  return <Ctx.Provider value={{ user, setUser, signOut }}>{children}</Ctx.Provider>;
}

export function ChangePassword({ onDone }: { onDone: (u: User) => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const { run, busy } = useAction();
  return (
    <View>
      <Input label="Current password" secureTextEntry value={current} onChangeText={setCurrent} />
      <Input label="New password (at least 8 characters)" secureTextEntry value={password} onChangeText={setPassword} />
      <Button title="Change password" disabled={busy} onPress={() => run(async () => {
        const r = await api('/auth/change-password', 'POST', { current, password });
        await saveToken(r.token);
        setCurrent(''); setPassword('');
        onDone(r.user);
      }, 'Password changed')} />
      <View style={{ height: 8 }} />
    </View>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { run, busy } = useAction();
  const { toast } = useFeedback();

  const submit = () => run(async () => {
    if (mode === 'login') {
      const r = await api('/auth/login', 'POST', { login: login.trim(), password });
      await saveToken(r.token);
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

  return (
    <Screen>
      <View style={{ maxWidth: 420, width: '100%', alignSelf: 'center', marginTop: 48 }}>
        <Text style={{ fontSize: 44, textAlign: 'center' }}>🥋</Text>
        <Text style={[s.title, { textAlign: 'center', fontSize: 22 }]}>Karate Academy</Text>
        <Card>
          <Input label="Mobile number, email or student ID" value={login} onChangeText={setLogin} autoCorrect={false} />
          {mode === 'reset' && <Input label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" />}
          {mode !== 'forgot' && <Input label={mode === 'reset' ? 'New password' : 'Password'} secureTextEntry value={password} onChangeText={setPassword} onSubmitEditing={submit} />}
          <Button title={mode === 'login' ? 'Sign in' : mode === 'forgot' ? 'Send code' : 'Reset password'} disabled={busy} onPress={submit} />
          <View style={{ height: 8 }} />
          <Button title={mode === 'login' ? 'Forgot password?' : 'Back to sign in'} kind="plain" onPress={() => setMode(mode === 'login' ? 'forgot' : 'login')} />
        </Card>
      </View>
    </Screen>
  );
}
