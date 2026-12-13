// Instructors, parents, users, belts, expenses, reports, settings and profile.
import { useState } from 'react';
import { api, download, pickAndUpload } from '../api';
import { ChangePassword, useAuth } from '../auth';
import { Field, Form, FormButton, enumOptions } from '../form';
import { money, niceDate, today, words } from '../format';
import { Badge, Card, ConfirmButton, Loaded, Page, Table, Tabs, useAction, useFeedback, useLoad } from '../ui';

const instructorFields: Field[] = [
  { key: 'full_name', label: 'Full name', required: true },
  { key: 'phone', label: 'Mobile number', type: 'tel', required: true },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'dan_grade', label: 'Karate rank / Dan grade' },
  { key: 'joining_date', label: 'Joining date', type: 'date' },
  { key: 'salary', label: 'Monthly salary (₹)', type: 'money' },
  { key: 'address', label: 'Address', type: 'multiline' },
  { key: 'certifications', label: 'Certifications' },
  { key: 'experience', label: 'Experience' },
  { key: 'availability', label: 'Availability', wide: true },
];
const instructorBody = (d: any) => ({ ...d, salary: d.salary ?? null });

export function Instructors() {
  const state = useLoad<any[]>(() => api('/instructors'));
  const { showCredentials } = useFeedback();
  return (
    <Page title="Instructors" actions={<FormButton label="Add instructor" className="primary" fields={instructorFields} onDone={state.reload}
      onSubmit={async (d) => showCredentials((await api('/instructors', 'POST', instructorBody(d))).credentials)} />}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search columns={[
            { label: 'Name', value: (i: any) => i.full_name },
            { label: 'Rank', value: (i: any) => i.dan_grade },
            { label: 'Phone', value: (i: any) => i.phone },
            { label: 'Batches', value: (i: any) => i.batches },
            { label: 'Classes this month', value: (i: any) => i.classes_this_month, numeric: true },
            { label: 'Salary', value: (i: any) => i.salary, render: (i: any) => (i.salary == null ? '–' : money(i.salary)), numeric: true },
            { label: '', value: () => '', render: (i: any) => (
              <div className="actions">
                <FormButton label="Edit" fields={instructorFields} record={i} onDone={state.reload} onSubmit={(d) => api(`/instructors/${i.id}`, 'PATCH', instructorBody(d))} />
                <FormButton label="Attendance" title={`Attendance: ${i.full_name}`} fields={[
                  { key: 'day', label: 'Date', type: 'date', required: true, initial: today() },
                  { key: 'status', label: 'Status', type: 'select', required: true, options: enumOptions('present', 'absent', 'late', 'leave_approved') },
                ]} onSubmit={(d) => api(`/instructors/${i.id}/attendance`, 'POST', d)} />
              </div>
            ) },
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

export function Parents() {
  const state = useLoad<any[]>(() => api('/parents'));
  return (
    <Page title="Parents and guardians">
      <Card>
        <p className="muted">Parents are added when a student is registered, or from a student's page.</p>
        <Loaded state={state}>{(rows) => <Table rows={rows} search columns={[
          { label: 'Name', value: (p: any) => p.full_name }, { label: 'Phone', value: (p: any) => p.phone },
          { label: 'Email', value: (p: any) => p.email }, { label: 'Children', value: (p: any) => p.children },
          { label: 'Account', value: (p: any) => (p.active ? 'active' : 'inactive'), render: (p: any) => <Badge value={p.active ? 'active' : 'inactive'} /> },
        ]} />}</Loaded>
      </Card>
    </Page>
  );
}

export function Users() {
  const { user } = useAuth();
  const state = useLoad<any[]>(() => api('/users'));
  const { run } = useAction();
  const { showCredentials } = useFeedback();
  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); state.reload(); });
  return (
    <Page title="User accounts" actions={<FormButton label="Add admin or accountant" className="primary" onDone={state.reload} fields={[
      { key: 'role', label: 'Role', type: 'select', required: true, options: enumOptions(...(user.role === 'super_admin' ? ['admin', 'accountant'] : ['accountant'])) },
      { key: 'full_name', label: 'Full name', required: true },
      { key: 'phone', label: 'Mobile number', type: 'tel', required: true },
      { key: 'email', label: 'Email', type: 'email' },
    ]} onSubmit={async (d) => showCredentials((await api('/users', 'POST', d)).credentials)} />}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search columns={[
            { label: 'Name', value: (u: any) => u.full_name },
            { label: 'Role', value: (u: any) => words(u.role) },
            { label: 'Login', value: (u: any) => u.username ?? u.phone ?? u.email },
            { label: 'Account', value: (u: any) => (u.active ? 'active' : 'inactive'), render: (u: any) => <Badge value={u.active ? 'active' : 'inactive'} /> },
            { label: '', value: () => '', render: (u: any) => u.id !== user.id && (user.role === 'super_admin' || !u.role.includes('admin')) ? (
              <div className="actions">
                <ConfirmButton className={u.active ? 'small danger' : 'small'} message={`${u.active ? 'Deactivate' : 'Activate'} ${u.full_name}?`}
                  onConfirm={() => act(() => api(`/users/${u.id}/active`, 'POST', { active: !u.active }))}>{u.active ? 'Deactivate' : 'Activate'}</ConfirmButton>
                <ConfirmButton className="small" message={`Reset the password for ${u.full_name}?`}
                  onConfirm={() => act(async () => showCredentials((await api(`/users/${u.id}/reset-password`, 'POST')).credentials))}>Reset password</ConfirmButton>
              </div>
            ) : null },
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

const beltFields: Field[] = [
  { key: 'name', label: 'Name (include stripes if used)', required: true },
  { key: 'rank_order', label: 'Order (1 = beginner)', type: 'number', required: true },
  { key: 'color', label: 'Colour', type: 'color' },
  { key: 'min_months', label: 'Months at previous belt before grading', type: 'number', initial: '0' },
  { key: 'min_attendance', label: 'Minimum attendance % to grade', type: 'number', initial: '0' },
];

export function Belts() {
  const state = useLoad<any[]>(() => api('/belts'));
  return (
    <Page title="Belt levels" actions={<FormButton label="Add belt level" className="primary" fields={beltFields} onSubmit={(d) => api('/belts', 'POST', d)} onDone={state.reload} />}>
      <Card>
        <Loaded state={state}>{(rows) => <Table rows={rows} columns={[
          { label: 'Order', value: (b: any) => b.rank_order, numeric: true },
          { label: 'Belt', value: (b: any) => b.name, render: (b: any) => <><span className="swatch" style={{ background: b.color }} />{b.name}</> },
          { label: 'Months before grading', value: (b: any) => b.min_months, numeric: true },
          { label: 'Minimum attendance %', value: (b: any) => b.min_attendance, numeric: true },
          { label: '', value: () => '', render: (b: any) => <FormButton label="Edit" fields={beltFields} record={b} onSubmit={(d) => api(`/belts/${b.id}`, 'PATCH', d)} onDone={state.reload} /> },
        ]} />}</Loaded>
      </Card>
    </Page>
  );
}

const expenseFields: Field[] = [
  { key: 'category', label: 'Category', type: 'select', required: true, options: enumOptions('rent', 'electricity', 'salaries', 'equipment', 'marketing', 'maintenance', 'events', 'other') },
  { key: 'spent_on', label: 'Date', type: 'date', required: true, initial: today() },
  { key: 'description', label: 'Description', required: true },
  { key: 'amount', label: 'Amount (₹)', type: 'money', required: true },
];

export function Expenses() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const state = useLoad<any[]>(() => api(`/expenses${month ? `?month=${month}` : ''}`), [month]);
  const { run } = useAction();
  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); state.reload(); });
  return (
    <Page title="Expenses" actions={<FormButton label="Add expense" className="primary" fields={expenseFields} onSubmit={(d) => api('/expenses', 'POST', d)} onDone={state.reload} />}>
      <Card title={state.data ? `Total: ${money(state.data.reduce((n, e) => n + e.amount, 0))}` : 'Total'}>
        <div className="toolbar"><label>Month (clear for all)<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label></div>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search columns={[
            { label: 'Date', value: (e: any) => e.spent_on, render: (e: any) => niceDate(e.spent_on) },
            { label: 'Category', value: (e: any) => e.category },
            { label: 'Description', value: (e: any) => e.description },
            { label: 'Amount', value: (e: any) => e.amount, render: (e: any) => money(e.amount), numeric: true },
            { label: '', value: () => '', render: (e: any) => (
              <div className="actions">
                <FormButton label="Edit" fields={expenseFields} record={e} onSubmit={(d) => api(`/expenses/${e.id}`, 'PATCH', d)} onDone={state.reload} />
                <button onClick={() => act(() => pickAndUpload(`/expenses/${e.id}/receipt`, 'image/jpeg,image/png,application/pdf'))}>Upload receipt</button>
                {e.receipt_file && <button onClick={() => run(() => download(`/expenses/${e.id}/receipt`, `expense-${e.id}${e.receipt_file.slice(e.receipt_file.lastIndexOf('.'))}`))}>Receipt</button>}
                <ConfirmButton className="small danger" message="Delete this expense?" onConfirm={() => act(() => api(`/expenses/${e.id}`, 'DELETE'))}>Delete</ConfirmButton>
              </div>
            ) },
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

export function Reports() {
  const list = useLoad<any[]>(() => api('/reports'));
  const [key, setKey] = useState('');
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [data, setData] = useState<any>(null);
  const { run, busy } = useAction();
  const chosen = list.data?.find((r) => r.key === key);
  const query = `from=${from}&to=${to}`;

  return (
    <Page title="Reports">
      <Card>
        <Loaded state={list}>{(reports) => (
          <div className="toolbar">
            <label>Report<select value={key} onChange={(e) => { setKey(e.target.value); setData(null); }}><option value="">Choose a report…</option>{reports.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}</select></label>
            {chosen && !chosen.noDates && <>
              <label>From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setData(null); }} /></label>
              <label>To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setData(null); }} /></label>
            </>}
            <button className="primary" disabled={!key || busy} onClick={() => run(async () => setData(await api(`/reports/${key}?${query}`)))}>Show</button>
            <button disabled={!key || busy} onClick={() => run(() => download(`/reports/${key}?${query}&format=xlsx`, `${key}.xlsx`))}>Export Excel</button>
            <button disabled={!key || busy} onClick={() => run(() => download(`/reports/${key}?${query}&format=pdf`, `${key}.pdf`))}>Export PDF</button>
          </div>
        )}</Loaded>
        {data && <>
          <h2>{data.title}</h2>
          <Table key={data.title} search pageSize={50} empty="No records for this period." rows={data.rows} columns={data.columns.map((c: any) => ({
            label: c.label, numeric: c.money, value: (r: any) => r[c.key], render: c.money ? (r: any) => money(r[c.key]) : undefined,
          }))} />
        </>}
      </Card>
    </Page>
  );
}

const settingFields: Field[] = [
  { key: 'academy_name', label: 'Academy name', required: true },
  { key: 'academy_phone', label: 'Phone' },
  { key: 'academy_email', label: 'Email' },
  { key: 'academy_address', label: 'Address' },
  { key: 'late_fee_amount', label: 'Late fee (₹, 0 = none)', type: 'money' },
  { key: 'late_fee_grace_days', label: 'Days after due date before late fee', type: 'number' },
  { key: 'reminder_days_before_due', label: 'Fee reminder: days before due', type: 'number' },
  { key: 'late_after_minutes', label: 'QR scan is late after (minutes)', type: 'number' },
  { key: 'attendance_edit_hours', label: 'Instructor attendance edit window (hours)', type: 'number' },
  { key: 'low_attendance_percent', label: 'Low attendance threshold (%)', type: 'number' },
];

export function Settings() {
  const [tab, setTab] = useState<'academy' | 'messages' | 'audit'>('academy');
  const settings = useLoad(async () => { const s = await api('/settings'); return { ...s, late_fee_amount: Number(s.late_fee_amount) }; });
  const templates = useLoad<any[]>(() => api('/notifications/templates'));
  const audit = useLoad<any[]>(() => api('/audit'));
  const { toast } = useFeedback();
  return (
    <Page title="Settings">
      <Card>
        <Tabs value={tab} onChange={setTab} options={[['academy', 'Academy and rules'], ['messages', 'Notification messages'], ['audit', 'Audit log']]} />
        {tab === 'academy' && <Loaded state={settings}>{(s) => <Form fields={settingFields} record={s} onSubmit={async (v) => {
          await api('/settings', 'PATCH', Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)));
          settings.reload();
          toast('Settings saved');
        }} />}</Loaded>}
        {tab === 'messages' && <Loaded state={templates}>{(rows) => <Table rows={rows} columns={[
          { label: 'Event', value: (t: any) => words(t.event) },
          { label: 'Title', value: (t: any) => t.title },
          { label: 'Message', value: (t: any) => t.body },
          { label: 'Sending', value: (t: any) => (t.enabled ? 'On' : 'Off') },
          { label: '', value: () => '', render: (t: any) => <FormButton label="Edit" record={t} onDone={templates.reload} onSubmit={(v) => api(`/notifications/templates/${t.event}`, 'PATCH', v)} fields={[
            { key: 'title', label: 'Title', required: true, wide: true }, { key: 'body', label: 'Message', type: 'multiline', required: true }, { key: 'enabled', label: 'Enabled', type: 'bool' },
          ]} /> },
        ]} />}</Loaded>}
        {tab === 'audit' && <Loaded state={audit}>{(rows) => <Table rows={rows} search columns={[
          { label: 'When', value: (a: any) => a.at, render: (a: any) => new Date(a.at).toLocaleString('en-IN') },
          { label: 'Who', value: (a: any) => a.full_name ?? 'System' },
          { label: 'Action', value: (a: any) => words(a.action) },
          { label: 'Record', value: (a: any) => `${words(a.entity)} ${a.entity_id ?? ''}` },
        ]} />}</Loaded>}
      </Card>
    </Page>
  );
}

export function Profile() {
  const { user, setUser, isAdmin } = useAuth();
  const academy = useLoad(() => api('/settings'));
  const { toast } = useFeedback();
  return (
    <Page title="My profile">
      <div className="grid">
        <Card title="Details">
          <Form fields={[{ key: 'full_name', label: 'Name', required: true, wide: true }, { key: 'phone', label: 'Mobile number', type: 'tel' }, { key: 'email', label: 'Email', type: 'email' }]} record={user}
            onSubmit={async (d) => { setUser(await api('/auth/me', 'PATCH', d)); toast('Profile saved'); }} />
        </Card>
        <Card title="Password"><ChangePassword onDone={setUser} /></Card>
        {!isAdmin && academy.data && (
          <Card title={`Contact ${academy.data.academy_name}`}>
            {['academy_phone', 'academy_email', 'academy_address'].map((k) => <p key={k}>{academy.data[k]}</p>)}
          </Card>
        )}
      </div>
    </Page>
  );
}
