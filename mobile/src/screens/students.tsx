import React, { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { api, download, imageSource, pickAndUpload } from '../api';
import { useAuth, useIsAdmin } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { Badge, Button, Card, Chips, Empty, Input, Line, Loaded, Row, Screen, Sheet, Title, confirm, money, s, useAction, useFeedback, useLoad } from '../ui';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const profileFields: Field[] = [
  { key: 'full_name', label: 'Full name', required: true },
  { key: 'dob', label: 'Date of birth', type: 'date', required: true },
  { key: 'gender', label: 'Gender', type: 'select', options: enumOptions('male', 'female', 'other') },
  { key: 'phone', label: 'Contact number' },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Address', type: 'multiline' },
  { key: 'joining_date', label: 'Joining date', type: 'date' },
  { key: 'emergency_name', label: 'Emergency contact name' },
  { key: 'emergency_phone', label: 'Emergency contact number' },
  { key: 'medical_notes', label: 'Medical and training notes', type: 'multiline' },
  { key: 'guardian_consent', label: 'Parental consent obtained', type: 'bool' },
  { key: 'photo_consent', label: 'Permission to publish photos', type: 'bool' },
];

export function Students({ navigation, route }: any) {
  const isAdmin = useIsAdmin();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [importResult, setImportResult] = useState<any>(null);
  const batchId = route.params?.batch_id;
  const state = useLoad<any[]>(() => api(`/students?q=${encodeURIComponent(q)}&${status ? `status=${status}&` : ''}${batchId ? `batch_id=${batchId}` : ''}`), [q, status, batchId]);
  const lookups = useLoad(async () => (isAdmin ? {
    batches: await api('/batches'), belts: await api('/belts'), plans: await api('/fees/plans'),
  } : null));
  const { run } = useAction();
  const { showCredentials, toast } = useFeedback();

  const l = lookups.data as any;
  const addFields: Field[] = [
    ...profileFields.map((f) => (f.key === 'joining_date' ? { ...f, initial: undefined } : f)),
    { key: 'batch_id', label: 'Batch', type: 'select', required: true, options: toOptions(l?.batches.filter((b: any) => b.active)) },
    { key: 'belt_level_id', label: 'Starting belt', type: 'select', options: toOptions(l?.belts) },
    { key: 'guardian_name', label: 'Parent / guardian name' },
    { key: 'guardian_phone', label: 'Parent mobile number' },
    { key: 'guardian_email', label: 'Parent email' },
    { key: 'relation', label: 'Relation', initial: 'parent' },
    { key: 'fee_plan_ids', label: 'Fee plans', type: 'multi', options: toOptions(l?.plans.filter((p: any) => p.active)) },
    { key: 'discount', label: 'Discount per recurring cycle', type: 'money' },
    { key: 'discount_note', label: 'Discount / scholarship reason', show: (v) => Number(v.discount) > 0 },
    { key: 'admission_amount', label: 'Payment collected now', type: 'money' },
    { key: 'admission_method', label: 'Paid by', type: 'select', initial: 'cash', options: enumOptions('cash', 'upi', 'bank_transfer', 'card'), show: (v) => Number(v.admission_amount) > 0 },
    { key: 'create_login', label: 'Give the student their own login', type: 'bool' },
  ];

  const register = async (d: any) => {
    const { guardian_name, guardian_phone, guardian_email, relation, admission_amount, admission_method, ...rest } = d;
    const out = await api('/students', 'POST', {
      ...rest,
      joining_date: rest.joining_date || undefined,
      guardian: guardian_phone || guardian_name ? { full_name: guardian_name, phone: guardian_phone, email: guardian_email, relation: relation || 'parent' } : undefined,
      admission_payment: admission_amount ? { amount: admission_amount, method: admission_method } : undefined,
    });
    showCredentials(out.credentials);
    toast(`Registered ${out.code}`);
  };

  return (
    <Screen>
      <Input label="Search by name, ID or phone" value={q} onChangeText={setQ} />
      <Chips value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...enumOptions('active', 'inactive', 'suspended', 'graduated', 'left')]} />
      {isAdmin && l && (
        <Row>
          <FormButton title="+ Register student" fields={addFields} onSubmit={register} onDone={state.reload} />
          <Button title="Import from Excel" kind="plain" onPress={() => run(async () => {
            const r = await pickAndUpload('/students/import', [XLSX]);
            if (r) { setImportResult(r); state.reload(); }
          })} />
          <Button title="Excel template" kind="plain" onPress={() => run(() => download('/students/import-template', 'student-import-template.xlsx'))} />
        </Row>
      )}
      <Sheet visible={!!importResult} title="Import result" onClose={() => { showCredentials(importResult.credentials); setImportResult(null); }}>
        <Title>{importResult?.created} students imported</Title>
        {importResult?.errors.map((e: any) => <Line key={e.row} title={`Row ${e.row}`} sub={e.error} />)}
        <Text style={s.muted}>Close to see the new parent passwords.</Text>
      </Sheet>
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((x) => (
        <Line key={x.id} title={x.full_name} sub={`${x.code} · ${x.batch_name ?? 'No batch'} · ${x.belt_name ?? 'No belt'}`} right={<Badge value={x.status} />}
          onPress={() => navigation.navigate('Student', { id: x.id })} />
      ))}</> : <Empty text="No students match." />)}</Loaded>
    </Screen>
  );
}

const Info = ({ label, value }: { label: string; value: any }) =>
  value ? <Text style={{ marginBottom: 4 }}><Text style={s.muted}>{label}: </Text>{String(value)}</Text> : null;

function Photo({ id }: { id: number }) {
  // Photos are protected, so they are fetched with the session token.
  const [uri, setUri] = useState<string>();
  React.useEffect(() => {
    let live = true;
    imageSource(`/students/${id}/photo`).then((u) => live && setUri(u)).catch(() => {});
    return () => { live = false; };
  }, [id]);
  return uri ? <Image source={{ uri }} style={{ width: 96, height: 96, borderRadius: 48, marginBottom: 10 }} accessibilityLabel="Student photograph" /> : null;
}

export function Student({ route, navigation }: any) {
  const id = route.params.id;
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const state = useLoad(() => api(`/students/${id}`), [id]);
  const lookups = useLoad(async () => (isAdmin ? { batches: await api('/batches'), belts: await api('/belts') } : null));
  const records = useLoad(async () => (user.role === 'accountant' ? [] : api(`/attendance/student/${id}`)), [id]);
  const { run } = useAction();
  const { showCredentials } = useFeedback();
  const l = lookups.data as any;
  const family = ['student', 'parent'].includes(user.role);
  const act = (fn: () => Promise<unknown>, ok?: string) => run(async () => { await fn(); state.reload(); }, ok);

  return (
    <Loaded state={state}>{(x: any) => (
      <Screen>
        <Card>
          {x.has_photo && <Photo id={id} />}
          <Text style={s.title}>{x.full_name}</Text>
          <Row><Badge value={x.status} /></Row>
          <Info label="Student ID" value={x.code} />
          <Info label="Batch" value={x.batch_name} />
          <Info label="Instructor" value={x.instructor_name} />
          <Info label="Belt" value={x.belt_name} />
          <Info label="Date of birth" value={x.dob} />
          <Info label="Joined" value={x.joining_date} />
          <Info label="Gender" value={x.gender} />
          <Info label="Phone" value={x.phone} />
          <Info label="Email" value={x.email} />
          <Info label="Address" value={x.address} />
          <Info label="Emergency" value={[x.emergency_name, x.emergency_phone].filter(Boolean).join(' · ')} />
          <Info label="Medical notes" value={x.medical_notes} />
        </Card>

        <Row>
          {(isAdmin || user.role === 'accountant' || family) && <Button title="Fees" onPress={() => navigation.navigate('StudentFees', { id })} />}
          {(isAdmin || family) && <Button title="ID card" kind="plain" onPress={() => run(() => download(`/students/${id}/id-card`, `${x.code}-id.pdf`))} />}
          {isAdmin && l && <>
            <FormButton title="Edit" kind="plain" fields={profileFields} record={x} onSubmit={(d) => api(`/students/${id}`, 'PATCH', { ...d, joining_date: d.joining_date || undefined })} onDone={state.reload} />
            <Button title="Photo" kind="plain" onPress={() => act(() => pickAndUpload(`/students/${id}/photo`, ['image/jpeg', 'image/png']))} />
            <FormButton title="Status" kind="plain" record={x} fields={[{ key: 'status', label: 'Status', type: 'select', required: true, options: enumOptions('active', 'inactive', 'suspended', 'graduated', 'left') }]}
              onSubmit={(d) => api(`/students/${id}/status`, 'POST', d)} onDone={state.reload} />
            <FormButton title="Transfer batch" kind="plain" fields={[{ key: 'batch_id', label: 'New batch', type: 'select', required: true, options: toOptions(l.batches.filter((b: any) => b.active && b.id !== x.batch_id)) }]}
              onSubmit={(d) => api(`/students/${id}/transfer`, 'POST', d)} onDone={state.reload} />
            <FormButton title="Promote belt" kind="plain" fields={[
              { key: 'belt_level_id', label: 'New belt', type: 'select', required: true, options: toOptions(l.belts) },
              { key: 'note', label: 'Approval note', required: true },
            ]} onSubmit={(d) => api(`/students/${id}/promote`, 'POST', d)} onDone={state.reload} />
            <FormButton title="Add guardian" kind="plain" fields={[
              { key: 'full_name', label: 'Name', required: true }, { key: 'phone', label: 'Mobile number', required: true },
              { key: 'email', label: 'Email' }, { key: 'relation', label: 'Relation', initial: 'parent', required: true },
            ]} onSubmit={async (d) => showCredentials((await api(`/students/${id}/guardians`, 'POST', d)).credentials)} onDone={state.reload} />
            <Button title="Create student login" kind="plain" onPress={() => run(async () => showCredentials((await api(`/students/${id}/login`, 'POST')).credentials))} />
          </>}
          {(isAdmin || user.role === 'instructor') && (
            <FormButton title="Add feedback" kind="plain" fields={[{ key: 'note', label: 'Performance / feedback', type: 'multiline', required: true }]}
              onSubmit={(d) => api(`/students/${id}/notes`, 'POST', d)} onDone={state.reload} />
          )}
        </Row>

        <Title>Attendance {x.attendance.percent != null ? `· ${x.attendance.percent}%` : ''}</Title>
        <Text style={s.muted}>Present {x.attendance.present} · Late {x.attendance.late} · Absent {x.attendance.absent} · Leave {x.attendance.leave}</Text>
        <View style={{ height: 8 }} />
        {(records.data as any[] | undefined)?.slice(0, 15).map((r, i) => <Line key={i} title={r.day} sub={r.batch_name} right={<Badge value={r.status} />} />)}

        <Title>Parents / guardians</Title>
        {x.guardians.length ? x.guardians.map((g: any) => (
          <Line key={g.id} title={g.full_name} sub={`${g.relation} · ${g.phone ?? ''}`}
            right={isAdmin ? <Button title="Unlink" small kind="danger" onPress={() => confirm(`Unlink ${g.full_name}?`, () => act(() => api(`/students/${id}/guardians/${g.id}`, 'DELETE')))} /> : null} />
        )) : <Empty />}

        <Title>Belt history</Title>
        {x.belts.map((b: any) => (
          <Line key={b.id} title={b.belt_name} sub={`${b.promoted_on} · ${b.source}${b.note ? ` · ${b.note}` : ''}`}
            right={b.source !== 'initial' && (isAdmin || family) ? <Button title="Certificate" small kind="plain" onPress={() => run(() => download(`/belts/certificate/${b.id}`, `certificate-${b.id}.pdf`))} /> : null} />
        ))}

        {x.notes.length > 0 && <><Title>Instructor feedback</Title>{x.notes.map((n: any, i: number) => <Line key={i} title={n.note} sub={`${n.author} · ${String(n.at).slice(0, 10)}`} />)}</>}
        {x.history.length > 0 && <><Title>Admission history</Title>{x.history.map((h: any, i: number) => <Line key={i} title={h.detail} sub={`${h.event} · ${String(h.at).slice(0, 10)}`} />)}</>}
      </Screen>
    )}</Loaded>
  );
}
