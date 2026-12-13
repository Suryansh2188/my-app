// Instructors, parents, users, belts, expenses, reports, settings and profile.
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { api, download, pickAndUpload } from '../api';
import { ChangePassword, useAuth, useIsAdmin } from '../auth';
import { Field, Form, FormButton, enumOptions } from '../form';
import { Badge, Button, Card, Chips, Empty, Input, Line, Loaded, Row, Screen, Title, colors, money, s, todayStr, useAction, useFeedback, useLoad } from '../ui';

const instructorFields: Field[] = [
  { key: 'full_name', label: 'Full name', required: true },
  { key: 'phone', label: 'Mobile number', required: true },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Address', type: 'multiline' },
  { key: 'dan_grade', label: 'Karate rank / Dan grade' },
  { key: 'certifications', label: 'Certifications' },
  { key: 'experience', label: 'Experience' },
  { key: 'joining_date', label: 'Joining date', type: 'date' },
  { key: 'availability', label: 'Availability' },
  { key: 'salary', label: 'Monthly salary', type: 'money' },
];

export function Instructors() {
  const state = useLoad<any[]>(() => api('/instructors'));
  const { showCredentials } = useFeedback();
  return (
    <Screen>
      <Row><FormButton title="+ Add instructor" fields={instructorFields} onDone={state.reload} onSubmit={async (d) => showCredentials((await api('/instructors', 'POST', d)).credentials)} /></Row>
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((i) => (
        <Card key={i.id}>
          <Text style={s.bold}>{i.full_name} {i.dan_grade ? `· ${i.dan_grade}` : ''}</Text>
          <Text style={s.muted}>{i.phone} · {i.batches ?? 'No batches'}</Text>
          <Text style={s.muted}>{i.classes_this_month} classes this month · salary {i.salary == null ? '–' : money(i.salary)}</Text>
          <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
            <FormButton title="Edit" small kind="plain" fields={instructorFields} record={i} onDone={state.reload} onSubmit={(d) => api(`/instructors/${i.id}`, 'PATCH', d)} />
            <FormButton title="Attendance" small kind="plain" fields={[
              { key: 'day', label: 'Date', type: 'date', required: true, initial: todayStr() },
              { key: 'status', label: 'Status', type: 'select', required: true, options: enumOptions('present', 'absent', 'late', 'leave_approved') },
            ]} onSubmit={(d) => api(`/instructors/${i.id}/attendance`, 'POST', d)} />
          </View>
        </Card>
      ))}</> : <Empty />)}</Loaded>
    </Screen>
  );
}

export function Parents() {
  const state = useLoad<any[]>(() => api('/parents'));
  return (
    <Screen>
      <Text style={s.muted}>Parents are added when a student is registered, or from a student's page.</Text>
      <View style={{ height: 8 }} />
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((p) => <Line key={p.id} title={p.full_name} sub={`${p.phone ?? p.email} · ${p.children ?? 'No children linked'}`} />)}</> : <Empty />)}</Loaded>
    </Screen>
  );
}

export function Users() {
  const { user } = useAuth();
  const state = useLoad<any[]>(() => api('/users'));
  const [q, setQ] = useState('');
  const { run } = useAction();
  const { showCredentials } = useFeedback();
  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); state.reload(); });
  return (
    <Screen>
      <Row><FormButton title="+ Add admin or accountant" onDone={state.reload} fields={[
        { key: 'role', label: 'Role', type: 'select', required: true, options: enumOptions(...(user.role === 'super_admin' ? ['admin', 'accountant'] : ['accountant'])) },
        { key: 'full_name', label: 'Full name', required: true },
        { key: 'phone', label: 'Mobile number', required: true },
        { key: 'email', label: 'Email' },
      ]} onSubmit={async (d) => showCredentials((await api('/users', 'POST', d)).credentials)} /></Row>
      <Input label="Search" value={q} onChangeText={setQ} />
      <Loaded state={state}>{(list) => <>{list.filter((u) => u.full_name.toLowerCase().includes(q.toLowerCase())).map((u) => (
        <Card key={u.id}>
          <Text style={s.bold}>{u.full_name} {u.active ? '' : '(deactivated)'}</Text>
          <Text style={s.muted}>{u.role.replace('_', ' ')} · {u.username ?? u.phone ?? u.email}</Text>
          {u.id !== user.id && (user.role === 'super_admin' || !u.role.includes('admin')) && (
            <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
              <Button title={u.active ? 'Deactivate' : 'Activate'} small kind={u.active ? 'danger' : 'plain'} onPress={() => act(() => api(`/users/${u.id}/active`, 'POST', { active: !u.active }))} />
              <Button title="Reset password" small kind="plain" onPress={() => act(async () => showCredentials((await api(`/users/${u.id}/reset-password`, 'POST')).credentials))} />
            </View>
          )}
        </Card>
      ))}</>}</Loaded>
    </Screen>
  );
}

const beltFields: Field[] = [
  { key: 'name', label: 'Name (include stripes if used)', required: true },
  { key: 'rank_order', label: 'Order (1 = beginner)', type: 'number', required: true },
  { key: 'color', label: 'Colour (#rrggbb)', initial: '#ffffff' },
  { key: 'min_months', label: 'Months at previous belt before grading', type: 'number', initial: '0' },
  { key: 'min_attendance', label: 'Minimum attendance % to grade', type: 'number', initial: '0' },
];

export function Belts() {
  const state = useLoad<any[]>(() => api('/belts'));
  return (
    <Screen>
      <Row><FormButton title="+ Add belt level" fields={beltFields} onSubmit={(d) => api('/belts', 'POST', d)} onDone={state.reload} /></Row>
      <Loaded state={state}>{(list) => <>{list.map((b) => (
        <Line key={b.id} title={`${b.rank_order}. ${b.name}`} sub={`${b.min_months} months · ${b.min_attendance}% attendance`}
          right={<View style={s.line}><View style={{ width: 28, height: 14, backgroundColor: b.color, borderWidth: 1, borderColor: colors.border }} />
            <FormButton title="Edit" small kind="plain" fields={beltFields} record={b} onSubmit={(d) => api(`/belts/${b.id}`, 'PATCH', d)} onDone={state.reload} /></View>} />
      ))}</>}</Loaded>
    </Screen>
  );
}

const expenseFields: Field[] = [
  { key: 'category', label: 'Category', type: 'select', required: true, options: enumOptions('rent', 'electricity', 'salaries', 'equipment', 'marketing', 'maintenance', 'events', 'other') },
  { key: 'description', label: 'Description', required: true },
  { key: 'amount', label: 'Amount', type: 'money', required: true },
  { key: 'spent_on', label: 'Date', type: 'date', required: true, initial: todayStr() },
];

export function Expenses() {
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const valid = /^\d{4}-\d{2}$/.test(month);
  const state = useLoad<any[]>(async () => (valid ? api(`/expenses?month=${month}`) : []), [month]);
  const { run } = useAction();
  return (
    <Screen>
      <Input label="Month (YYYY-MM)" value={month} onChangeText={setMonth} />
      <Row><FormButton title="+ Add expense" fields={expenseFields} onSubmit={(d) => api('/expenses', 'POST', d)} onDone={state.reload} /></Row>
      <Loaded state={state}>{(list) => <>
        <Title>Total: {money(list.reduce((n, e) => n + e.amount, 0))}</Title>
        {list.map((e) => (
          <Card key={e.id}>
            <Text style={s.bold}>{money(e.amount)} · {e.category}</Text>
            <Text style={s.muted}>{e.spent_on} · {e.description}</Text>
            <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
              <FormButton title="Edit" small kind="plain" fields={expenseFields} record={e} onSubmit={(d) => api(`/expenses/${e.id}`, 'PATCH', d)} onDone={state.reload} />
              <Button title="Upload receipt" small kind="plain" onPress={() => run(async () => { await pickAndUpload(`/expenses/${e.id}/receipt`, ['image/jpeg', 'image/png', 'application/pdf']); state.reload(); })} />
              {e.receipt_file && <Button title="View receipt" small kind="plain" onPress={() => run(() => download(`/expenses/${e.id}/receipt`, `expense-${e.id}${e.receipt_file.slice(e.receipt_file.lastIndexOf('.'))}`))} />}
            </View>
          </Card>
        ))}
      </>}</Loaded>
    </Screen>
  );
}

export function Reports() {
  const list = useLoad<any[]>(() => api('/reports'));
  const [key, setKey] = useState('');
  const [from, setFrom] = useState(`${todayStr().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayStr());
  const [data, setData] = useState<any>(null);
  const { run, busy } = useAction();
  const query = `from=${from}&to=${to}`;
  const show = (k = key) => run(async () => setData(await api(`/reports/${k}?${query}`)));

  return (
    <Screen>
      <Loaded state={list}>{(reports) => (
        <Chips value={key} options={reports.map((r) => ({ value: r.key, label: r.title }))} onChange={(k) => { setKey(k); setData(null); show(k); }} />
      )}</Loaded>
      <Row>
        <View style={{ flex: 1, minWidth: 130 }}><Input label="From" value={from} onChangeText={setFrom} /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Input label="To" value={to} onChangeText={setTo} /></View>
      </Row>
      {key !== '' && (
        <Row>
          <Button title="Show" disabled={busy} onPress={() => show()} />
          <Button title="Export Excel" kind="plain" onPress={() => run(() => download(`/reports/${key}?${query}&format=xlsx`, `${key}.xlsx`))} />
          <Button title="Export PDF" kind="plain" onPress={() => run(() => download(`/reports/${key}?${query}&format=pdf`, `${key}.pdf`))} />
        </Row>
      )}
      {data && <>
        <Title>{data.title}</Title>
        {data.rows.length === 0 ? <Empty text="No records for this period." /> : (
          <ScrollView horizontal>
            <View style={[s.card, { padding: 8 }]}>
              {[null, ...data.rows.slice(0, 300)].map((r, i) => (
                <View key={i} style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 6 }}>
                  {data.columns.map((c: any) => (
                    <Text key={c.key} style={[{ width: 130, paddingRight: 8 }, !r && { fontWeight: '700' }]}>{!r ? c.label : c.money ? money(r[c.key]) : String(r[c.key] ?? '')}</Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        )}
        {data.rows.length > 300 && <Text style={s.muted}>Showing the first 300 rows. Export to see all.</Text>}
      </>}
    </Screen>
  );
}

const settingFields: Field[] = [
  { key: 'academy_name', label: 'Academy name', required: true },
  { key: 'academy_phone', label: 'Phone' },
  { key: 'academy_email', label: 'Email' },
  { key: 'academy_address', label: 'Address', type: 'multiline' },
  { key: 'late_fee_amount', label: 'Late fee (0 = none)', type: 'money' },
  { key: 'late_fee_grace_days', label: 'Days after due date before late fee', type: 'number' },
  { key: 'reminder_days_before_due', label: 'Send fee reminder this many days early', type: 'number' },
  { key: 'late_after_minutes', label: 'QR scan counts as late after (minutes)', type: 'number' },
  { key: 'attendance_edit_hours', label: 'Instructors can edit attendance for (hours)', type: 'number' },
  { key: 'low_attendance_percent', label: 'Low attendance threshold (%)', type: 'number' },
];

export function Settings() {
  const state = useLoad(async () => {
    const x = await api('/settings');
    return { values: { ...x, late_fee_amount: Number(x.late_fee_amount) }, templates: await api('/notifications/templates'), audit: await api('/audit') };
  });
  const { toast } = useFeedback();
  return (
    <Loaded state={state}>{(d: any) => (
      <Screen>
        <Card><Form fields={settingFields} record={d.values} onSubmit={async (v) => {
          const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
          await api('/settings', 'PATCH', body);
          toast('Settings saved');
        }} /></Card>
        <Title>Notification messages</Title>
        {d.templates.map((t: any) => (
          <Line key={t.event} title={`${t.title}${t.enabled ? '' : ' (off)'}`} sub={t.body} right={
            <FormButton title="Edit" small kind="plain" record={t} onDone={state.reload} onSubmit={(v) => api(`/notifications/templates/${t.event}`, 'PATCH', v)} fields={[
              { key: 'title', label: 'Title', required: true }, { key: 'body', label: 'Message', type: 'multiline', required: true }, { key: 'enabled', label: 'Enabled', type: 'bool' },
            ]} />} />
        ))}
        <Title>Recent activity (audit log)</Title>
        {d.audit.slice(0, 40).map((a: any) => <Line key={a.id} title={`${a.action.replace(/_/g, ' ')} · ${a.entity} ${a.entity_id ?? ''}`} sub={`${a.full_name ?? 'System'} · ${new Date(a.at).toLocaleString()}`} />)}
      </Screen>
    )}</Loaded>
  );
}

export function Profile() {
  const { user, setUser, signOut } = useAuth();
  const contact = useLoad(() => api('/settings'));
  const { toast } = useFeedback();
  const isAdmin = useIsAdmin();
  return (
    <Screen>
      <Card>
        <Text style={s.title}>{user.full_name}</Text>
        <Badge value={user.role} />
        <View style={{ height: 10 }} />
        <Form fields={[{ key: 'full_name', label: 'Name', required: true }, { key: 'phone', label: 'Mobile number' }, { key: 'email', label: 'Email' }]} record={user}
          onSubmit={async (d) => { setUser(await api('/auth/me', 'PATCH', d)); toast('Profile saved'); }} />
      </Card>
      <Card><ChangePassword onDone={setUser} /></Card>
      {!isAdmin && contact.data ? (
        <Card>
          <Text style={s.bold}>Contact {(contact.data as any).academy_name}</Text>
          {['academy_phone', 'academy_email', 'academy_address'].map((k) => <Text key={k} selectable style={s.muted}>{(contact.data as any)[k]}</Text>)}
        </Card>
      ) : null}
      <Button title="Sign out of all devices" kind="danger" onPress={signOut} />
    </Screen>
  );
}
