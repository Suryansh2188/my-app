// Notices, leave requests, notifications and examinations.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { api, download, pickAndUpload } from '../api';
import { useAuth, useIsAdmin } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { Badge, Button, Card, Empty, Line, Loaded, Row, Screen, Sheet, Title, confirm, money, s, todayStr, useAction, useLoad } from '../ui';

export function Notices() {
  const isAdmin = useIsAdmin();
  const state = useLoad<any[]>(() => api('/notices'));
  const targets = useLoad(async () => (isAdmin ? { batches: await api('/batches'), students: await api('/students?status=active') } : null));
  const [reads, setReads] = useState<any[] | null>(null);
  const { run } = useAction();
  const t = targets.data as any;

  const fields: Field[] = [
    { key: 'title', label: 'Title', required: true },
    { key: 'body', label: 'Message', type: 'multiline', required: true },
    { key: 'category', label: 'Category', type: 'select', initial: 'general', options: enumOptions('general', 'holiday', 'cancellation', 'schedule', 'fee', 'examination', 'competition', 'event', 'emergency') },
    { key: 'audience', label: 'Who sees it', type: 'select', initial: 'all', options: enumOptions('all', 'batches', 'students', 'instructors', 'parents') },
    { key: 'batch_ids', label: 'Batches', type: 'multi', options: toOptions(t?.batches), show: (v) => v.audience === 'batches' },
    { key: 'student_ids', label: 'Students', type: 'multi', options: toOptions(t?.students, 'full_name'), show: (v) => v.audience === 'students' },
    { key: 'pinned', label: 'Pin to top', type: 'bool' },
    { key: 'require_ack', label: 'Ask readers to acknowledge', type: 'bool' },
    { key: 'publish_at', label: 'Publish at (blank = now)', type: 'datetime' },
    { key: 'expires_at', label: 'Expires at (optional)', type: 'datetime' },
  ];
  const payload = ({ batch_ids, student_ids, ...d }: any) => ({ ...d, target_ids: batch_ids ?? student_ids ?? [] });
  const editable = (n: any) => ({ ...n, batch_ids: n.audience === 'batches' ? n.target_ids : [], student_ids: n.audience === 'students' ? n.target_ids : [], publish_at: '', expires_at: '' });

  return (
    <Screen>
      {isAdmin && <Row><FormButton title="+ New notice" fields={fields} onSubmit={(d) => api('/notices', 'POST', payload(d))} onDone={state.reload} /></Row>}
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((n) => (
        <Card key={n.id} onPress={isAdmin || n.viewed_at ? undefined : () => run(async () => { await api(`/notices/${n.id}/view`, 'POST'); state.reload(); })}>
          <Text style={s.bold}>{n.pinned ? '📌 ' : ''}{n.title}{!isAdmin && !n.viewed_at ? '  • new' : ''}</Text>
          <Text style={s.muted}>{n.category} · {String(n.publish_at).slice(0, 10)}{isAdmin ? ` · to ${n.audience} · ${n.views} views, ${n.acks} acknowledged` : ''}</Text>
          <Text style={{ marginTop: 6 }}>{n.body}</Text>
          <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
            {n.attachment && <Button title="Attachment" small kind="plain" onPress={() => run(() => download(`/notices/${n.id}/attachment`, `notice-${n.id}${n.attachment.slice(n.attachment.lastIndexOf('.'))}`))} />}
            {!isAdmin && n.require_ack && (n.acked_at ? <Badge value="approved" /> : <Button title="Acknowledge" small onPress={() => run(async () => { await api(`/notices/${n.id}/ack`, 'POST'); state.reload(); })} />)}
            {isAdmin && <>
              <FormButton title="Edit" small kind="plain" record={editable(n)} fields={fields} onDone={state.reload} onSubmit={(d) => api(`/notices/${n.id}`, 'PATCH', payload(d))} />
              <Button title="Attach file" small kind="plain" onPress={() => run(async () => { await pickAndUpload(`/notices/${n.id}/attachment`, ['image/jpeg', 'image/png', 'application/pdf']); state.reload(); })} />
              <Button title="Who read it" small kind="plain" onPress={() => run(async () => setReads(await api(`/notices/${n.id}/reads`)))} />
              <Button title="Delete" small kind="danger" onPress={() => confirm('Delete this notice?', () => run(async () => { await api(`/notices/${n.id}`, 'DELETE'); state.reload(); }))} />
            </>}
          </View>
        </Card>
      ))}</> : <Empty text="No notices." />)}</Loaded>
      <Sheet visible={!!reads} title="Readers" onClose={() => setReads(null)}>
        {reads?.length ? reads.map((r, i) => <Line key={i} title={r.full_name} sub={`${r.role}${r.acked_at ? ' · acknowledged' : ''}`} />) : <Empty text="Nobody has opened it yet." />}
      </Sheet>
    </Screen>
  );
}

export function Leave() {
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const family = ['student', 'parent'].includes(user.role);
  const state = useLoad<any[]>(() => api('/leave'));
  const kids = useLoad(async () => (family ? api('/students') : []));
  const { run } = useAction();
  const fields: Field[] = [
    ...(family ? [{ key: 'student_id', label: 'Student', type: 'select', required: true, options: toOptions(kids.data as any[], 'full_name') } as Field] : []),
    { key: 'from_date', label: 'From', type: 'date', required: true, initial: todayStr() },
    { key: 'to_date', label: 'To', type: 'date', required: true, initial: todayStr() },
    { key: 'reason', label: 'Reason', type: 'multiline', required: true },
  ];
  const decide = (id: number, status: string) => run(async () => { await api(`/leave/${id}/decide`, 'POST', { status }); state.reload(); });

  return (
    <Screen>
      {!isAdmin && <Row><FormButton title="+ Request leave" fields={fields} onSubmit={(d) => api('/leave', 'POST', d)} onDone={state.reload} /></Row>}
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((l) => (
        <Card key={l.id}>
          <View style={s.line}>
            <View style={{ flex: 1 }}>
              <Text style={s.bold}>{l.name}{l.kind === 'instructor' ? ' (instructor)' : ''}</Text>
              <Text style={s.muted}>{l.from_date} to {l.to_date}</Text>
              <Text style={s.muted}>{l.reason}</Text>
            </View>
            <Badge value={l.status} />
          </View>
          {isAdmin && l.status === 'pending' && <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
            <Button title="Approve" small onPress={() => decide(l.id, 'approved')} />
            <Button title="Reject" small kind="danger" onPress={() => decide(l.id, 'rejected')} />
          </View>}
        </Card>
      ))}</> : <Empty text="No leave requests." />)}</Loaded>
    </Screen>
  );
}

export function Notifications() {
  const state = useLoad<any[]>(() => api('/notifications'));
  const { run } = useAction();
  return (
    <Screen>
      <Row><Button title="Mark all as read" kind="plain" onPress={() => run(async () => { await api('/notifications/read-all', 'POST'); state.reload(); })} /></Row>
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((n) => (
        <Line key={n.id} title={`${n.read ? '' : '• '}${n.title}`} sub={`${n.body}\n${String(n.created_at).slice(0, 10)}`} />
      ))}</> : <Empty text="No notifications." />)}</Loaded>
    </Screen>
  );
}

export function Exams({ navigation }: any) {
  const isAdmin = useIsAdmin();
  const state = useLoad<any[]>(() => api('/exams'));
  const lookups = useLoad(async () => (isAdmin ? { belts: await api('/belts'), instructors: await api('/instructors') } : null));
  const l = lookups.data as any;
  return (
    <Screen>
      {isAdmin && l && <Row><FormButton title="+ Schedule examination" onDone={state.reload} onSubmit={(d) => api('/exams', 'POST', d)} fields={[
        { key: 'name', label: 'Name', required: true },
        { key: 'exam_date', label: 'Date', type: 'date', required: true },
        { key: 'target_belt_id', label: 'Grading for', type: 'select', required: true, options: toOptions(l.belts) },
        { key: 'fee', label: 'Examination fee', type: 'money' },
        { key: 'examiner_id', label: 'Examiner', type: 'select', options: toOptions(l.instructors, 'full_name') },
        { key: 'venue', label: 'Venue' },
      ]} /></Row>}
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((e) => (
        <Line key={e.id} title={e.name} sub={`${e.exam_date} · ${e.belt_name} · ${money(e.fee)} · ${e.candidates} candidates`}
          right={<Badge value={e.completed ? 'completed' : 'scheduled'} />} onPress={() => navigation.navigate('Exam', { exam: e })} />
      ))}</> : <Empty text="No examinations." />)}</Loaded>
    </Screen>
  );
}

const marks = ['kihon', 'kata', 'kumite', 'discipline', 'fitness', 'knowledge'];
const assessFields: Field[] = [
  { key: 'attended', label: 'Attended', type: 'bool', initial: true },
  ...marks.map((m) => ({ key: m, label: `${m[0].toUpperCase()}${m.slice(1)} (0-10)`, type: 'number' } as Field)),
  { key: 'result', label: 'Result', type: 'select', options: enumOptions('pass', 'fail', 're_exam') },
  { key: 'feedback', label: 'Feedback', type: 'multiline' },
];

export function Exam({ route, navigation }: any) {
  const [exam, setExam] = useState(route.params.exam);
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const staff = isAdmin || user.role === 'instructor';
  const state = useLoad(async () => ({
    candidates: await api(`/exams/${exam.id}/candidates`),
    eligible: staff && !exam.completed ? await api(`/exams/${exam.id}/eligible`) : [],
  }), [exam.id, exam.completed]);
  const { run } = useAction();
  const add = (ids: number[], override_reason?: string) => api(`/exams/${exam.id}/candidates`, 'POST', { student_ids: ids, override_reason });

  return (
    <Loaded state={state}>{({ candidates, eligible }: any) => (
      <Screen>
        <Title>{exam.name}</Title>
        <Text style={s.muted}>{exam.exam_date} · {exam.belt_name} · {exam.examiner_name ?? 'No examiner'}{exam.venue ? ` · ${exam.venue}` : ''}</Text>
        <Title>Candidates</Title>
        {candidates.length === 0 && <Empty />}
        {candidates.map((c: any) => (
          <Line key={c.student_id} title={c.full_name}
            sub={c.kihon !== undefined ? `${marks.map((m) => c[m] ?? '–').join(' / ')}${c.feedback ? `\n${c.feedback}` : ''}` : c.code}
            right={<View style={s.line}><Badge value={c.result} />
              {staff && !exam.completed && <FormButton title="Assess" small kind="plain" record={c} fields={assessFields} onDone={state.reload}
                onSubmit={(d) => api(`/exams/${exam.id}/candidates/${c.student_id}`, 'PATCH', d)} />}</View>} />
        ))}
        {isAdmin && !exam.completed && candidates.length > 0 && <Button title="Publish results and promote" onPress={() => confirm('Publish results? Passing students are promoted and results can no longer change.', () => run(async () => {
          await api(`/exams/${exam.id}/finalize`, 'POST');
          setExam({ ...exam, completed: true });
        }, 'Results published'))} />}

        {staff && !exam.completed && <>
          <Title>Students at the previous belt</Title>
          {eligible.length === 0 && <Empty text="No further students at the previous belt." />}
          {eligible.map((x: any) => (
            <Line key={x.id} title={x.full_name} sub={`Attendance ${x.attendance ?? '–'}% · ${x.eligible ? 'eligible' : x.waited_enough ? 'attendance too low' : 'waiting period not complete'}`}
              right={!isAdmin ? null : x.eligible
                ? <Button title="Add" small onPress={() => run(async () => { await add([x.id]); state.reload(); })} />
                : <FormButton title="Add anyway" small kind="plain" fields={[{ key: 'reason', label: 'Why is an exception approved?', required: true }]} onDone={state.reload} onSubmit={(d) => add([x.id], d.reason)} />} />
          ))}
        </>}
      </Screen>
    )}</Loaded>
  );
}
