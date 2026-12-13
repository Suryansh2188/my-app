import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, download, fileUrl, pickAndUpload } from '../api';
import { useAuth } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { niceDate, words } from '../format';
import { Badge, Card, ConfirmButton, Loaded, Modal, Page, Table, useAction, useFeedback, useLoad } from '../ui';

const STATUSES = ['active', 'inactive', 'suspended', 'graduated', 'left'];

const profileFields: Field[] = [
  { key: 'full_name', label: 'Full name', required: true },
  { key: 'dob', label: 'Date of birth', type: 'date', required: true },
  { key: 'gender', label: 'Gender', type: 'select', options: enumOptions('male', 'female', 'other') },
  { key: 'joining_date', label: 'Joining date', type: 'date' },
  { key: 'phone', label: 'Contact number', type: 'tel' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'address', label: 'Address', type: 'multiline' },
  { key: 'emergency_name', label: 'Emergency contact name' },
  { key: 'emergency_phone', label: 'Emergency contact number', type: 'tel' },
  { key: 'medical_notes', label: 'Medical and training notes', type: 'multiline' },
  { key: 'guardian_consent', label: 'Parental consent obtained', type: 'bool' },
  { key: 'photo_consent', label: 'Permission to publish photos', type: 'bool' },
];
const withoutBlankDate = (d: any) => ({ ...d, joining_date: d.joining_date || undefined });

export function Students() {
  const { user, isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const batch = params.get('batch') ?? '';
  const status = params.get('status') ?? '';
  const [q, setQ] = useState('');
  const state = useLoad<any[]>(() => api(`/students?${new URLSearchParams({ ...(q && { q }), ...(status && { status }), ...(batch && { batch_id: batch }) })}`), [q, status, batch]);
  const lookups = useLoad(async () => ({
    batches: user.role === 'parent' ? [] : await api('/batches'),
    belts: isAdmin ? await api('/belts') : [],
    plans: isAdmin ? await api('/fees/plans') : [],
  }));
  const [imported, setImported] = useState<any>(null);
  const { run } = useAction();
  const { showCredentials, toast } = useFeedback();
  const l = lookups.data;
  const filter = (key: string, value: string) => setParams((p) => { value ? p.set(key, value) : p.delete(key); return p; }, { replace: true });

  const registerFields: Field[] = [
    ...profileFields,
    { key: 'batch_id', label: 'Batch', type: 'select', required: true, options: toOptions(l?.batches.filter((b: any) => b.active)) },
    { key: 'belt_level_id', label: 'Starting belt', type: 'select', options: toOptions(l?.belts) },
    { key: 'guardian_name', label: 'Parent / guardian name' },
    { key: 'guardian_phone', label: 'Parent mobile number', type: 'tel' },
    { key: 'guardian_email', label: 'Parent email', type: 'email' },
    { key: 'relation', label: 'Relation', initial: 'parent' },
    { key: 'fee_plan_ids', label: 'Fee plans', type: 'multi', options: toOptions(l?.plans.filter((p: any) => p.active)) },
    { key: 'discount', label: 'Discount per recurring cycle (₹)', type: 'money' },
    { key: 'discount_note', label: 'Discount reason', show: (v) => Number(v.discount) > 0 },
    { key: 'admission_amount', label: 'Payment collected now (₹)', type: 'money' },
    { key: 'admission_method', label: 'Paid by', type: 'select', initial: 'cash', options: enumOptions('cash', 'upi', 'bank_transfer', 'card'), show: (v) => Number(v.admission_amount) > 0 },
    { key: 'create_login', label: 'Give the student their own login', type: 'bool' },
  ];

  const register = async ({ guardian_name, guardian_phone, guardian_email, relation, admission_amount, admission_method, ...rest }: any) => {
    const out = await api('/students', 'POST', {
      ...withoutBlankDate(rest),
      guardian: guardian_phone || guardian_name ? { full_name: guardian_name, phone: guardian_phone, email: guardian_email, relation: relation || 'parent' } : undefined,
      admission_payment: admission_amount ? { amount: admission_amount, method: admission_method } : undefined,
    });
    toast(`Registered ${out.code}`);
    showCredentials(out.credentials);
  };

  return (
    <Page title="Students" actions={isAdmin && l && <>
      <FormButton label="Register student" className="primary" fields={registerFields} onSubmit={register} onDone={state.reload} />
      <button onClick={() => run(async () => {
        const r = await pickAndUpload('/students/import', '.xlsx');
        if (r) { setImported(r); state.reload(); }
      })}>Import from Excel</button>
      <button onClick={() => run(() => download('/students/import-template', 'student-import-template.xlsx'))}>Excel template</button>
    </>}>
      <Card>
        <div className="toolbar">
          <label>Search<input type="search" placeholder="Name, ID or phone" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label>Status<select value={status} onChange={(e) => filter('status', e.target.value)}><option value="">All</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
          {user.role !== 'parent' && <label>Batch<select value={batch} onChange={(e) => filter('batch', e.target.value)}><option value="">All</option>{l?.batches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        </div>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} empty="No students match." columns={[
            { label: 'ID', value: (r: any) => r.code },
            { label: 'Name', value: (r: any) => r.full_name, render: (r: any) => <Link to={`/students/${r.id}`}>{r.full_name}</Link> },
            { label: 'Batch', value: (r: any) => r.batch_name },
            { label: 'Belt', value: (r: any) => r.belt_name },
            { label: 'Phone', value: (r: any) => r.phone },
            { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Badge value={r.status} /> },
          ]} />
        )}</Loaded>
      </Card>
      {imported && (
        <Modal title="Import result" onClose={() => { showCredentials(imported.credentials); setImported(null); }}>
          <p><b>{imported.created}</b> students imported, <b>{imported.errors.length}</b> rows rejected.</p>
          {imported.errors.length > 0 && <Table rows={imported.errors} columns={[{ label: 'Row', value: (e: any) => e.row }, { label: 'Problem', value: (e: any) => e.error }]} />}
          <p className="muted">Close to see the new parent passwords.</p>
        </Modal>
      )}
    </Page>
  );
}

function Photo({ id }: { id: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    let live = true;
    fileUrl(`/students/${id}/photo`).then((u) => { url = u; if (live) setSrc(u); }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src ? <img className="avatar" src={src} alt="Student photograph" /> : null;
}

export function Student() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const { user, isAdmin, isFamily } = useAuth();
  const state = useLoad(() => api(`/students/${id}`), [id]);
  const lookups = useLoad(async () => (isAdmin ? { batches: await api('/batches'), belts: await api('/belts') } : null));
  const records = useLoad<any[]>(async () => (user.role === 'accountant' ? [] : api(`/attendance/student/${id}`)), [id]);
  const { run } = useAction();
  const { showCredentials } = useFeedback();
  const l = lookups.data;
  const act = (fn: () => Promise<unknown>, ok?: string) => run(async () => { await fn(); state.reload(); }, ok);

  return (
    <Loaded state={state}>{(x: any) => (
      <Page title={x.full_name} actions={<>
        {(isAdmin || isFamily || user.role === 'accountant') && <button className="primary" onClick={() => navigate(`/fees/${id}`)}>Fees</button>}
        {(isAdmin || isFamily) && <button onClick={() => run(() => download(`/students/${id}/id-card`, `${x.code}-id.pdf`))}>ID card</button>}
        {isAdmin && l && <>
          <FormButton label="Edit" fields={profileFields} record={x} onSubmit={(d) => api(`/students/${id}`, 'PATCH', withoutBlankDate(d))} onDone={state.reload} />
          <button onClick={() => act(() => pickAndUpload(`/students/${id}/photo`, 'image/jpeg,image/png'))}>Photo</button>
          <FormButton label="Change status" record={x} fields={[{ key: 'status', label: 'Status', type: 'select', required: true, options: enumOptions(...STATUSES) }]}
            onSubmit={(d) => api(`/students/${id}/status`, 'POST', d)} onDone={state.reload} />
          <FormButton label="Transfer batch" fields={[{ key: 'batch_id', label: 'New batch', type: 'select', required: true, options: toOptions(l.batches.filter((b: any) => b.active && b.id !== x.batch_id)) }]}
            onSubmit={(d) => api(`/students/${id}/transfer`, 'POST', d)} onDone={state.reload} />
          <FormButton label="Promote belt" fields={[
            { key: 'belt_level_id', label: 'New belt', type: 'select', required: true, options: toOptions(l.belts) },
            { key: 'note', label: 'Approval note', required: true },
          ]} onSubmit={(d) => api(`/students/${id}/promote`, 'POST', { ...d, promoted_on: null })} onDone={state.reload} />
          <FormButton label="Add guardian" fields={[
            { key: 'full_name', label: 'Name', required: true }, { key: 'phone', label: 'Mobile number', type: 'tel', required: true },
            { key: 'email', label: 'Email', type: 'email' }, { key: 'relation', label: 'Relation', initial: 'parent', required: true },
          ]} onSubmit={async (d) => showCredentials((await api(`/students/${id}/guardians`, 'POST', d)).credentials)} onDone={state.reload} />
          <button onClick={() => run(async () => showCredentials((await api(`/students/${id}/login`, 'POST')).credentials))}>Create login</button>
        </>}
        {(isAdmin || user.role === 'instructor') && (
          <FormButton label="Add feedback" fields={[{ key: 'note', label: 'Performance and feedback', type: 'multiline', required: true }]}
            onSubmit={(d) => api(`/students/${id}/notes`, 'POST', d)} onDone={state.reload} />
        )}
      </>}>
        <div className="grid">
          <Card title="Profile">
            {x.has_photo && <Photo id={id} />}
            <dl className="details">
              {([
                ['Student ID', x.code], ['Status', <Badge value={x.status} />], ['Batch', x.batch_name], ['Instructor', x.instructor_name], ['Belt', x.belt_name],
                ['Date of birth', x.dob && niceDate(x.dob)], ['Joined', niceDate(x.joining_date)], ['Gender', x.gender], ['Phone', x.phone], ['Email', x.email], ['Address', x.address],
                ['Emergency', [x.emergency_name, x.emergency_phone].filter(Boolean).join(' · ')], ['Medical notes', x.medical_notes],
              ] as [string, React.ReactNode][]).filter(([, v]) => v).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </Card>
          <Card title={`Attendance${x.attendance.percent != null ? ` · ${x.attendance.percent}%` : ''}`}>
            <p className="muted">Present {x.attendance.present} · Late {x.attendance.late} · Absent {x.attendance.absent} · Leave {x.attendance.leave}</p>
            {records.data && records.data.length > 0 && <Table pageSize={8} rows={records.data} columns={[
              { label: 'Date', value: (r: any) => r.day, render: (r: any) => niceDate(r.day) },
              { label: 'Batch', value: (r: any) => r.batch_name },
              { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Badge value={r.status} /> },
            ]} />}
          </Card>
          <Card title="Parents and guardians">
            <Table rows={x.guardians} empty="None linked." columns={[
              { label: 'Name', value: (g: any) => g.full_name }, { label: 'Relation', value: (g: any) => g.relation }, { label: 'Phone', value: (g: any) => g.phone },
              ...(isAdmin ? [{ label: '', value: () => '', render: (g: any) => <ConfirmButton className="danger" message={`Unlink ${g.full_name}?`} onConfirm={() => act(() => api(`/students/${id}/guardians/${g.id}`, 'DELETE'))}>Unlink</ConfirmButton> }] : []),
            ]} />
          </Card>
          <Card title="Belt history">
            <Table rows={x.belts} columns={[
              { label: 'Belt', value: (b: any) => b.belt_name },
              { label: 'Date', value: (b: any) => b.promoted_on, render: (b: any) => niceDate(b.promoted_on) },
              { label: 'Via', value: (b: any) => words(b.source) },
              { label: '', value: () => '', render: (b: any) => b.source !== 'initial' && (isAdmin || isFamily)
                ? <button onClick={() => run(() => download(`/belts/certificate/${b.id}`, `certificate-${b.id}.pdf`))}>Certificate</button> : null },
            ]} />
          </Card>
          {x.notes.length > 0 && (
            <Card title="Instructor feedback">
              {x.notes.map((n: any, i: number) => <p key={i}>{n.note}<br /><span className="muted">{n.author} · {niceDate(n.at)}</span></p>)}
            </Card>
          )}
          {x.history.length > 0 && (
            <Card title="Admission history">
              <Table rows={x.history} columns={[{ label: 'Date', value: (h: any) => h.at, render: (h: any) => niceDate(h.at) }, { label: 'Event', value: (h: any) => words(h.event) }, { label: 'Detail', value: (h: any) => h.detail }]} />
            </Card>
          )}
        </div>
      </Page>
    )}</Loaded>
  );
}

