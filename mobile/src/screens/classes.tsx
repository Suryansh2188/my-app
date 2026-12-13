import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { api } from '../api';
import { useAuth, useIsAdmin } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { Badge, Button, Card, Chips, Empty, Line, Loaded, Row, Screen, Sheet, Title, confirm, dayNames, hhmm, money, s, todayStr, useAction, useLoad } from '../ui';

const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export function Classes({ navigation }: any) {
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const runsClasses = isAdmin || user.role === 'instructor';
  const [range, setRange] = useState<'day' | 'week' | 'month'>('week');
  const [from, setFrom] = useState(todayStr());
  const span = { day: 1, week: 7, month: 30 }[range];
  const state = useLoad<any[]>(() => api(`/sessions?from=${from}&to=${shift(from, span - 1)}`), [from, range]);
  const instructors = useLoad(async () => (isAdmin ? api('/instructors') : []));
  const { run } = useAction();

  return (
    <Screen>
      <Chips value={range} onChange={setRange} options={enumOptions('day', 'week', 'month')} />
      <Row>
        <Button title="← Earlier" kind="plain" small onPress={() => setFrom(shift(from, -span))} />
        <Button title="Today" kind="plain" small onPress={() => setFrom(todayStr())} />
        <Button title="Later →" kind="plain" small onPress={() => setFrom(shift(from, span))} />
        {isAdmin && <Button title="Create classes for this period" kind="plain" small onPress={() => run(async () => { await api('/sessions/generate', 'POST', { from, to: shift(from, span - 1) }); state.reload(); }, 'Timetable updated')} />}
      </Row>
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((c, i) => (
        <View key={c.id}>
          {c.day !== list[i - 1]?.day && <Title>{dayNames[new Date(`${c.day}T00:00:00Z`).getUTCDay()]} {c.day}</Title>}
          <Card>
            <View style={s.line}>
              <View style={{ flex: 1 }}>
                <Text style={s.bold}>{hhmm(c.start_time)}–{hhmm(c.end_time)}  {c.batch_name}</Text>
                <Text style={s.muted}>{c.instructor_name ?? 'No instructor'}{c.note ? ` · ${c.note}` : ''}</Text>
              </View>
              <Badge value={c.status} />
            </View>
            {runsClasses && (
              <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
                {c.status !== 'cancelled' && c.day <= todayStr() && <Button title={c.submitted_at ? 'View / edit attendance' : 'Mark attendance'} small onPress={() => navigation.navigate('Attendance', { id: c.id })} />}
                {isAdmin && !c.submitted_at && c.status === 'scheduled' && <>
                  <FormButton title="Reschedule" kind="plain" small record={c} onDone={state.reload} fields={[
                    { key: 'day', label: 'Date', type: 'date', required: true },
                    { key: 'start_time', label: 'Start', type: 'time', required: true },
                    { key: 'end_time', label: 'End', type: 'time', required: true },
                    { key: 'instructor_id', label: 'Instructor (or substitute)', type: 'select', options: toOptions(instructors.data as any[], 'full_name') },
                    { key: 'note', label: 'Note' },
                  ]} onSubmit={(d) => api(`/sessions/${c.id}`, 'PATCH', { ...d, instructor_id: d.instructor_id ?? undefined })} />
                  <Button title="Cancel class" kind="danger" small onPress={() => confirm('Cancel this class and notify families?', () => run(async () => { await api(`/sessions/${c.id}`, 'PATCH', { status: 'cancelled' }); state.reload(); }))} />
                </>}
                {isAdmin && c.status === 'cancelled' && <Button title="Restore" kind="plain" small onPress={() => run(async () => { await api(`/sessions/${c.id}`, 'PATCH', { status: 'scheduled' }); state.reload(); })} />}
              </View>
            )}
          </Card>
        </View>
      ))}</> : <Empty text="No classes in this period." />)}</Loaded>
    </Screen>
  );
}

function Scanner({ sessionId, visible, onClose }: { sessionId: number; visible: boolean; onClose: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [result, setResult] = useState('Point the camera at a student ID card');
  const last = useRef({ token: '', at: 0 });

  const scanned = async ({ data }: { data: string }) => {
    // The camera reports the same code many times a second.
    if (data === last.current.token && Date.now() - last.current.at < 5000) return;
    last.current = { token: data, at: Date.now() };
    try {
      const r = await api(`/sessions/${sessionId}/scan`, 'POST', { token: data });
      setResult(`✅ ${r.student}: ${r.status}${r.already ? ' (already marked)' : ''}`);
    } catch (e: any) {
      setResult(`❌ ${e.message}`);
    }
  };

  return (
    <Sheet visible={visible} title="QR attendance" onClose={onClose}>
      {permission?.granted
        ? <CameraView style={{ height: 360, borderRadius: 12, overflow: 'hidden' }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scanned} />
        : <Button title="Allow camera access" onPress={requestPermission} />}
      <Title>{result}</Title>
    </Sheet>
  );
}

export function Attendance({ route, navigation }: any) {
  const id = route.params.id;
  const state = useLoad(() => api(`/sessions/${id}/attendance`), [id]);
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [scanning, setScanning] = useState(false);
  const { run, busy } = useAction();

  useEffect(() => {
    const data = state.data as any;
    if (data) setMarks(Object.fromEntries(data.students.map((x: any) => [x.id, x.status ?? (x.on_leave ? 'leave_approved' : '')])));
  }, [state.data]);

  const save = () => run(async () => {
    const records = Object.entries(marks).filter(([, v]) => v && v !== 'cancelled').map(([sid, status]) => ({ student_id: Number(sid), status }));
    if (!records.length) throw new Error('Mark at least one student');
    const missing = Object.values(marks).filter((v) => !v).length;
    if (missing) throw new Error(`${missing} student(s) are not marked yet`);
    await api(`/sessions/${id}/attendance`, 'POST', { records });
    navigation.goBack();
  }, 'Attendance saved');

  return (
    <Loaded state={state}>{({ session, students }: any) => (
      <Screen>
        <Title>{session.batch_name} · {session.day} {hhmm(session.start_time)}</Title>
        {session.submitted_at && <Text style={s.muted}>Already submitted. Changes are recorded in the audit log.</Text>}
        <Row>
          <Button title="All present" kind="plain" small onPress={() => setMarks(Object.fromEntries(students.map((x: any) => [x.id, x.on_leave ? 'leave_approved' : 'present'])))} />
          {session.day === todayStr() && <Button title="📷 Scan QR" kind="plain" small onPress={() => setScanning(true)} />}
        </Row>
        {students.map((x: any) => (
          <Card key={x.id}>
            <Text style={s.bold}>{x.full_name} <Text style={s.muted}>{x.code}{x.on_leave ? ' · on approved leave' : ''}</Text></Text>
            <View style={{ height: 8 }} />
            <Chips value={marks[x.id]} onChange={(v) => setMarks({ ...marks, [x.id]: v })}
              options={[{ value: 'present', label: 'Present' }, { value: 'late', label: 'Late' }, { value: 'absent', label: 'Absent' }, { value: 'leave_approved', label: 'Leave' }]} />
          </Card>
        ))}
        {students.length ? <Button title="Submit attendance" disabled={busy} onPress={save} /> : <Empty text="No students in this batch." />}
        <Scanner sessionId={id} visible={scanning} onClose={() => { setScanning(false); state.reload(); }} />
      </Screen>
    )}</Loaded>
  );
}

export function Batches({ navigation }: any) {
  const isAdmin = useIsAdmin();
  const state = useLoad<any[]>(() => api('/batches'));
  const instructors = useLoad(async () => (isAdmin ? api('/instructors') : []));
  const fields: Field[] = [
    { key: 'name', label: 'Batch name', required: true },
    { key: 'age_group', label: 'Age group' },
    { key: 'skill_level', label: 'Skill level' },
    { key: 'days', label: 'Training days', type: 'days', required: true },
    { key: 'start_time', label: 'Start time', type: 'time', required: true },
    { key: 'end_time', label: 'End time', type: 'time', required: true },
    { key: 'instructor_id', label: 'Instructor', type: 'select', options: toOptions(instructors.data as any[], 'full_name') },
    { key: 'capacity', label: 'Maximum capacity', type: 'number', required: true },
    { key: 'monthly_fee', label: 'Monthly fee (for reference)', type: 'money' },
    { key: 'active', label: 'Active', type: 'bool', initial: true },
  ];
  return (
    <Screen>
      {isAdmin && <Row><FormButton title="+ New batch" fields={fields} onSubmit={(d) => api('/batches', 'POST', d)} onDone={state.reload} /></Row>}
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((b) => (
        <Card key={b.id}>
          <Text style={s.bold}>{b.name} {b.active ? '' : '(closed)'}</Text>
          <Text style={s.muted}>{b.days.map((d: number) => dayNames[d]).join(', ')} · {hhmm(b.start_time)}–{hhmm(b.end_time)}</Text>
          <Text style={s.muted}>{b.instructor_name ?? 'No instructor'} · {b.students}/{b.capacity} students · {money(b.monthly_fee)}</Text>
          <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
            <Button title="Students" small kind="plain" onPress={() => navigation.navigate('Students', { batch_id: b.id })} />
            {isAdmin && <FormButton title="Edit" small kind="plain" fields={fields} record={b} onSubmit={(d) => api(`/batches/${b.id}`, 'PATCH', d)} onDone={state.reload} />}
          </View>
        </Card>
      ))}</> : <Empty />)}</Loaded>
    </Screen>
  );
}
