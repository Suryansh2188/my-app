import React, { createContext, useCallback, useContext, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const colors = { primary: '#b91c1c', bg: '#f4f4f5', card: '#fff', text: '#18181b', muted: '#71717a', border: '#e4e4e7', ok: '#15803d', warn: '#b45309', bad: '#b91c1c' };

export const money = (p?: number | null) => `₹${((p ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
export const hhmm = (t?: string) => (t ?? '').slice(0, 5);
export const todayStr = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function confirm(message: string, yes: () => void) {
  if (Platform.OS === 'web') { if (window.confirm(message)) yes(); }
  else Alert.alert('Please confirm', message, [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', onPress: yes }]);
}

type Cred = { name: string; login: string; password: string };
type Message = { text: string; error?: boolean } | null;
const Feedback = createContext<{ toast: (m: string, error?: boolean) => void; showCredentials: (c: Cred[]) => void; message: Message }>(null!);
export const useFeedback = () => useContext(Feedback);

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState<Message>(null);
  const [creds, setCreds] = useState<Cred[]>([]);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const toast = useCallback((text: string, error?: boolean) => {
    clearTimeout(timer.current);
    setMsg({ text, error });
    timer.current = setTimeout(() => setMsg(null), error ? 5000 : 2500);
  }, []);
  // The delay lets a closing form sheet finish first; iOS cannot open two sheets at once.
  const showCredentials = useCallback((c: Cred[]) => { if (c?.length) setTimeout(() => setCreds(c), 500); }, []);
  const value = React.useMemo(() => ({ toast, showCredentials, message: msg }), [toast, showCredentials, msg]);
  return (
    <Feedback.Provider value={value}>
      <View style={{ flex: 1 }}>
        {children}
        <Toast />
      </View>
      <Sheet visible={creds.length > 0} title="Temporary passwords" onClose={() => setCreds([])}>
        <Text style={s.muted}>Shown only once. Pass these on; each person must change the password at first sign-in.</Text>
        {creds.map((c, i) => (
          <Card key={i}>
            <Text style={s.bold}>{c.name}</Text>
            <Text selectable>Login: {c.login}</Text>
            <Text selectable>Password: {c.password}</Text>
          </Card>
        ))}
      </Sheet>
    </Feedback.Provider>
  );
}

// Drawn both at the root and inside sheets, because a sheet covers the root.
function Toast() {
  const { message } = useFeedback();
  if (!message) return null;
  return (
    <View style={s.toastWrap} accessibilityLiveRegion="polite">
      <Text style={[s.toast, message.error && { backgroundColor: colors.bad }]}>{message.text}</Text>
    </View>
  );
}

/** Run an action with a busy flag and show any error. */
export function useAction() {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try {
      await fn();
      if (success) toast(success);
      return true;
    } catch (e: any) {
      toast(e.message, true);
      return false;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}

/** Load data whenever the screen gains focus or the inputs change. */
export function useLoad<T = any>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useFocusEffect(useCallback(() => {
    let live = true;
    setState((x) => ({ ...x, loading: true }));
    fn().then((data) => live && setState({ data, loading: false }), (e) => live && setState({ error: e.message, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]));
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function Screen({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <View style={s.column}>{children}</View>
    </ScrollView>
  );
}

export function Loaded<T>({ state, children }: { state: { data?: T; error?: string; loading: boolean }; children: (data: T) => React.ReactNode }) {
  if (state.error) return <Screen><Text style={{ color: colors.bad }}>{state.error}</Text></Screen>;
  if (state.data === undefined) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  return <>{children(state.data)}</>;
}

export const Card = ({ children, onPress }: { children: React.ReactNode; onPress?: () => void }) =>
  onPress ? <Pressable accessibilityRole="button" style={s.card} onPress={onPress}>{children}</Pressable> : <View style={s.card}>{children}</View>;

export const Title = ({ children }: { children: React.ReactNode }) => <Text style={s.title}>{children}</Text>;
export const Empty = ({ text = 'Nothing here yet.' }) => <Text style={[s.muted, { paddingVertical: 12 }]}>{text}</Text>;
export const Row = ({ children }: { children: React.ReactNode }) => <View style={s.row}>{children}</View>;

export function Line({ title, sub, right, onPress }: { title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; onPress?: () => void }) {
  return (
    <Card onPress={onPress}>
      <View style={s.line}>
        <View style={{ flex: 1 }}>
          <Text style={s.bold}>{title}</Text>
          {sub ? <Text style={s.muted}>{sub}</Text> : null}
        </View>
        {right}
      </View>
    </Card>
  );
}

export function Button({ title, onPress, kind = 'primary', disabled, small }: { title: string; onPress: () => void; kind?: 'primary' | 'plain' | 'danger'; disabled?: boolean; small?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={[s.button, small && s.small, kind === 'plain' && s.plain, kind === 'danger' && s.danger, disabled && { opacity: 0.5 }]}>
      <Text style={[s.buttonText, kind === 'plain' && { color: colors.text }, kind === 'danger' && { color: colors.bad }]}>{title}</Text>
    </Pressable>
  );
}

const tone: Record<string, string> = {
  active: colors.ok, paid: colors.ok, present: colors.ok, approved: colors.ok, completed: colors.ok, pass: colors.ok, success: colors.ok,
  pending: colors.warn, partial: colors.warn, late: colors.warn, scheduled: colors.warn, re_exam: colors.warn,
  overdue: colors.bad, absent: colors.bad, rejected: colors.bad, cancelled: colors.bad, fail: colors.bad, suspended: colors.bad,
};
export const Badge = ({ value }: { value?: string | null }) =>
  value ? <Text style={[s.badge, { color: tone[value] ?? colors.muted, borderColor: tone[value] ?? colors.border }]}>{value.replace(/_/g, ' ')}</Text> : null;

export const Input = ({ label, ...props }: TextInputProps & { label: string }) => (
  <View style={{ marginBottom: 10 }}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor="#a1a1aa" autoCapitalize="none" {...props} style={[s.input, props.multiline && { minHeight: 90, textAlignVertical: 'top' }]} />
  </View>
);

export type Option = { value: any; label: string };

export function Chips({ options, value, onChange, multi }: { options: Option[]; value: any; onChange: (v: any) => void; multi?: boolean }) {
  return (
    <View style={s.row}>
      {options.map((o) => {
        const on = multi ? (value ?? []).includes(o.value) : value === o.value;
        return (
          <Pressable key={String(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
            onPress={() => onChange(multi ? (on ? value.filter((v: any) => v !== o.value) : [...(value ?? []), o.value]) : o.value)}
            style={[s.chip, on && s.chipOn]}>
            <Text style={{ color: on ? '#fff' : colors.text }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  if (!visible) return null;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={s.sheetHead}>
          <Text style={s.title}>{title}</Text>
          <Button title="Close" kind="plain" small onPress={onClose} />
        </View>
        <Screen>{children}</Screen>
        <Toast />
      </SafeAreaView>
    </Modal>
  );
}

export const s = StyleSheet.create({
  screen: { padding: 16, alignItems: 'center' },
  column: { width: '100%', maxWidth: 860 },
  card: { backgroundColor: colors.card, borderRadius: 10, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: colors.border },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, marginVertical: 10 },
  bold: { fontWeight: '600', color: colors.text, fontSize: 15 },
  muted: { color: colors.muted, marginTop: 2 },
  label: { color: colors.muted, marginBottom: 4, fontSize: 13 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 15, color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { backgroundColor: colors.primary, borderRadius: 8, paddingVertical: 11, paddingHorizontal: 16, alignItems: 'center', borderWidth: 1, borderColor: colors.primary },
  small: { paddingVertical: 6, paddingHorizontal: 10 },
  plain: { backgroundColor: '#fff', borderColor: colors.border },
  danger: { backgroundColor: '#fff', borderColor: colors.bad },
  buttonText: { color: '#fff', fontWeight: '600' },
  badge: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, textTransform: 'capitalize' },
  chip: { borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7 },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: colors.border },
  toastWrap: { position: 'absolute', left: 0, right: 0, bottom: 24, alignItems: 'center', paddingHorizontal: 24, pointerEvents: 'none' },
  toast: { backgroundColor: '#18181b', color: '#fff', padding: 12, borderRadius: 8, maxWidth: 500, overflow: 'hidden' },
});
