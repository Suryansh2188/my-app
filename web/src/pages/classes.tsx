import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import QrScanner from 'qr-scanner';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, FormButton, toOptions } from '../form';
import { addDays, dayNames, hhmm, money, niceDate, today, weekday } from '../format';
import { Badge, Card, ConfirmButton, Loaded, Modal, Page, Table, Tabs, useAction, useLoad } from '../ui';

export function Classes() {
  const { user, isAdmin } = useAuth();
  const runs = isAdmin || user.role === 'instructor';
  const [range, setRange] = useState<'day' | 'week' | 'month'>('week');
  const [from, setFrom] = useState(today());
  const span = { day: 1, week: 7, month: 30 }[range];
  const to = addDays(from, span - 1);
  const state = useLoad<any[]>(() => api(`/sessions?from=${from}&to=${to}`), [from, to]);
  const instructors = useLoad<any[]>(async () => (isAdmin ? api('/instructors') : []));
  const { run } = useAction();
  const change = (id: number, body: any) => run(async () => { await api(`/sessions/${id}`, 'PATCH', body); state.reload(); });

  return (
    <Page title="Classes and attendance" actions={isAdmin && <button onClick={() => run(async () => { await api('/sessions/generate', 'POST', { from, to }); state.reload(); }, 'Timetable updated')}>Create classes for this period</button>}>
      <Card>
        <Tabs value={range} onChange={setRange} options={[['day', 'Day'], ['week', 'Week'], ['month', 'Month']]} />
        <div className="toolbar">
          <button onClick={() => setFrom(addDays(from, -span))}>← Earlier</button>
          <label>Starting<input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <button onClick={() => setFrom(addDays(from, span))}>Later →</button>
          <button onClick={() => setFrom(today())}>Today</button>
        </div>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} pageSize={50} empty="No classes in this period." columns={[
            { label: 'Date', value: (c: any) => `${c.day} ${c.start_time}`, render: (c: any) => `${weekday(c.day)}, ${niceDate(c.day)}` },
            { label: 'Time', value: (c: any) => hhmm(c.start_time), render: (c: any) => `${hhmm(c.start_time)}–${hhmm(c.end_time)}` },
            { label: 'Batch', value: (c: any) => c.batch_name },
            { label: 'Instructor', value: (c: any) => c.instructor_name },
            { label: 'Status', value: (c: any) => c.status, render: (c: any) => <><Badge value={c.status} /> {c.note && <span className="muted">{c.note}</span>}</> },
            ...(runs ? [{ label: '', value: () => '', render: (c: any) => (
              <div className="actions">
                {c.status !== 'cancelled' && c.day <= today() && <Link to={`/attendance/${c.id}`}>{c.submitted_at ? 'View / edit attendance' : 'Mark attendance'}</Link>}
                {isAdmin && !c.submitted_at && c.status === 'scheduled' && <>
                  <FormButton label="Reschedule" record={c} onDone={state.reload} fields={[
                    { key: 'day', label: 'Date', type: 'date', required: true },
                    { key: 'instructor_id', label: 'Instructor (or substitute)', type: 'select', options: toOptions(instructors.data, 'full_name') },
                    { key: 'start_time', label: 'Start', type: 'time', required: true },
                    { key: 'end_time', label: 'End', type: 'time', required: true },
                    { key: 'note', label: 'Note', wide: true },
                  ]} onSubmit={(d) => api(`/sessions/${c.id}`, 'PATCH', { ...d, instructor_id: d.instructor_id ?? undefined })} />
                  <ConfirmButton className="small danger" message="Cancel this class and notify families?" onConfirm={() => change(c.id, { status: 'cancelled' })}>Cancel class</ConfirmButton>
                </>}
                {isAdmin && c.status === 'cancelled' && <button onClick={() => change(c.id, { status: 'scheduled' })}>Restore</button>}
              </div>
            ) }] : []),
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

function Scanner({ sessionId, onClose }: { sessionId: number; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef({ token: '', at: 0 });
  const [result, setResult] = useState('Point the camera at a student ID card.');
  const [manual, setManual] = useState('');

  const submit = async (token: string) => {
    // The camera reads the same code many times a second.
    if (token === last.current.token && Date.now() - last.current.at < 5000) return;
    last.current = { token, at: Date.now() };
    try {
      const r = await api(`/sessions/${sessionId}/scan`, 'POST', { token });
      setResult(`✔ ${r.student}: ${r.status}${r.already ? ' (already marked)' : ''}`);
    } catch (e: any) {
      setResult(`✖ ${e.message}`);
    }
  };

  useEffect(() => {
    const scanner = new QrScanner(video.current!, (r) => submit(r.data), { returnDetailedScanResult: true, highlightScanRegion: true });
    scanner.start().catch(() => setResult('No camera available. A USB QR scanner can be used in the box below.'));
    return () => scanner.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  return (
    <Modal title="QR attendance" onClose={onClose}>
      <video ref={video} muted playsInline style={{ width: '100%', maxHeight: 340, background: '#000', borderRadius: 8 }} />
      <p role="status"><b>{result}</b></p>
      <form onSubmit={(e) => { e.preventDefault(); if (manual) submit(manual); setManual(''); }} className="toolbar">
        <label>USB scanner input<input autoFocus value={manual} onChange={(e) => setManual(e.target.value)} /></label>
        <button>Mark</button>
      </form>
    </Modal>
  );
}

const MARKS = [['present', 'Present'], ['late', 'Late'], ['absent', 'Absent'], ['leave_approved', 'Leave']];

export function Attendance() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const state = useLoad(() => api(`/sessions/${id}/attendance`), [id]);
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [scanning, setScanning] = useState(false);
  const { run, busy } = useAction();

  useEffect(() => {
    if (state.data) setMarks(Object.fromEntries(state.data.students.map((s: any) => [s.id, s.status ?? (s.on_leave ? 'leave_approved' : '')])));
  }, [state.data]);

  const save = () => run(async () => {
    const missing = Object.values(marks).filter((v) => !v).length;
    if (missing) throw new Error(`${missing} student(s) are not marked yet`);
    const records = Object.entries(marks).filter(([, v]) => v !== 'cancelled').map(([sid, status]) => ({ student_id: Number(sid), status }));
    if (!records.length) throw new Error('There is nothing to submit');
    await api(`/sessions/${id}/attendance`, 'POST', { records });
    navigate('/classes');
  }, 'Attendance saved');

  return (
    <Loaded state={state}>{({ session, students }: any) => (
      <Page title={`${session.batch_name} · ${niceDate(session.day)} ${hhmm(session.start_time)}`} actions={<>
        <button onClick={() => setMarks(Object.fromEntries(students.map((s: any) => [s.id, s.on_leave ? 'leave_approved' : 'present'])))}>Mark all present</button>
        {session.day === today() && <button onClick={() => setScanning(true)}>Scan QR cards</button>}
      </>}>
        <Card>
          {session.submitted_at && <p className="muted">Already submitted. Changes are recorded in the audit log.</p>}
          <Table rows={students} pageSize={500} empty="No students in this batch." columns={[
            { label: 'Student', value: (s: any) => s.full_name, render: (s: any) => <>{s.full_name} <span className="muted">{s.code}{s.on_leave ? ' · on approved leave' : ''}</span></> },
            { label: 'Attendance', value: (s: any) => marks[s.id], render: (s: any) => (
              <fieldset style={{ border: 0, padding: 0 }} aria-label={`Attendance for ${s.full_name}`}>
                {MARKS.map(([v, label]) => (
                  <label key={v} className="check"><input type="radio" name={`s${s.id}`} checked={marks[s.id] === v} onChange={() => setMarks((m) => ({ ...m, [s.id]: v }))} />{label}</label>
                ))}
              </fieldset>
            ) },
          ]} />
          {students.length > 0 && <p><button className="primary" disabled={busy} onClick={save}>Submit attendance</button></p>}
        </Card>
        {scanning && <Scanner sessionId={id} onClose={() => { setScanning(false); state.reload(); }} />}
      </Page>
    )}</Loaded>
  );
}

export function Batches() {
  const { isAdmin } = useAuth();
  const state = useLoad<any[]>(() => api('/batches'));
  const instructors = useLoad<any[]>(async () => (isAdmin ? api('/instructors') : []));
  const fields: Field[] = [
    { key: 'name', label: 'Batch name', required: true },
    { key: 'instructor_id', label: 'Instructor', type: 'select', options: toOptions(instructors.data, 'full_name') },
    { key: 'age_group', label: 'Age group' },
    { key: 'skill_level', label: 'Skill level' },
    { key: 'days', label: 'Training days', type: 'days', required: true },
    { key: 'start_time', label: 'Start time', type: 'time', required: true },
    { key: 'end_time', label: 'End time', type: 'time', required: true },
    { key: 'capacity', label: 'Maximum capacity', type: 'number', required: true },
    { key: 'monthly_fee', label: 'Monthly fee for reference (₹)', type: 'money' },
    { key: 'active', label: 'Active', type: 'bool', initial: true },
  ];
  const save = (path: string, method: string) => (d: any) => api(path, method, { ...d, monthly_fee: d.monthly_fee ?? 0 });
  return (
    <Page title="Batches" actions={isAdmin && <FormButton label="New batch" className="primary" fields={fields} onSubmit={save('/batches', 'POST')} onDone={state.reload} />}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search columns={[
            { label: 'Batch', value: (b: any) => b.name, render: (b: any) => <Link to={`/students?batch=${b.id}`}>{b.name}</Link> },
            { label: 'Days', value: (b: any) => b.days.map((d: number) => dayNames[d]).join(', ') },
            { label: 'Time', value: (b: any) => hhmm(b.start_time), render: (b: any) => `${hhmm(b.start_time)}–${hhmm(b.end_time)}` },
            { label: 'Instructor', value: (b: any) => b.instructor_name },
            { label: 'Students', value: (b: any) => b.students, render: (b: any) => `${b.students} / ${b.capacity}`, numeric: true },
            { label: 'Monthly fee', value: (b: any) => b.monthly_fee, render: (b: any) => money(b.monthly_fee), numeric: true },
            { label: 'Status', value: (b: any) => (b.active ? 'active' : 'closed'), render: (b: any) => <Badge value={b.active ? 'active' : 'closed'} /> },
            ...(isAdmin ? [{ label: '', value: () => '', render: (b: any) => <FormButton label="Edit" fields={fields} record={b} onSubmit={save(`/batches/${b.id}`, 'PATCH')} onDone={state.reload} /> }] : []),
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}
