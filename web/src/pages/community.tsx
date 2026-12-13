// Notices, leave, notifications and examinations.
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, download, pickAndUpload } from '../api';
import { useAuth } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { money, niceDate, today, words } from '../format';
import { Badge, Card, ConfirmButton, Loaded, Modal, Page, Table, useAction, useLoad } from '../ui';

const localInput = (iso?: string) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

export function Notices() {
  const { isAdmin } = useAuth();
  const state = useLoad<any[]>(() => api('/notices'));
  const targets = useLoad(async () => (isAdmin ? { batches: await api('/batches'), students: await api('/students?status=active') } : null));
  const [reads, setReads] = useState<any[] | null>(null);
  const { run } = useAction();
  const t = targets.data;
  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); state.reload(); });

  const fields: Field[] = [
    { key: 'title', label: 'Title', required: true, wide: true },
    { key: 'body', label: 'Message', type: 'multiline', required: true },
    { key: 'category', label: 'Category', type: 'select', initial: 'general', options: enumOptions('general', 'holiday', 'cancellation', 'schedule', 'fee', 'examination', 'competition', 'event', 'emergency') },
    { key: 'audience', label: 'Who sees it', type: 'select', initial: 'all', options: enumOptions('all', 'batches', 'students', 'instructors', 'parents') },
    { key: 'batch_ids', label: 'Batches', type: 'multi', options: toOptions(t?.batches), show: (v) => v.audience === 'batches' },
    { key: 'student_ids', label: 'Students', type: 'multi', options: toOptions(t?.students, 'full_name'), show: (v) => v.audience === 'students' },
    { key: 'publish_at', label: 'Publish at (blank = now)', type: 'datetime' },
    { key: 'expires_at', label: 'Expires at (optional)', type: 'datetime' },
    { key: 'pinned', label: 'Pin to top', type: 'bool' },
    { key: 'require_ack', label: 'Ask readers to acknowledge', type: 'bool' },
  ];
  const body = ({ batch_ids, student_ids, ...d }: any) => ({ ...d, category: d.category ?? 'general', audience: d.audience ?? 'all', target_ids: batch_ids ?? student_ids ?? [], expires_at: d.expires_at ?? null });
  const editable = (n: any) => ({ ...n, batch_ids: n.audience === 'batches' ? n.target_ids : [], student_ids: n.audience === 'students' ? n.target_ids : [], publish_at: localInput(n.publish_at), expires_at: localInput(n.expires_at) });

  return (
    <Page title="Notices" actions={isAdmin && <FormButton label="New notice" className="primary" fields={fields} onSubmit={(d) => api('/notices', 'POST', body(d))} onDone={state.reload} />}>
      <Loaded state={state}>{(list) => (list.length === 0 ? <p className="muted">No notices.</p> : <>{list.map((n) => (
        <Card key={n.id}>
          <article className="notice">
            <h3>{n.pinned ? '📌 ' : ''}{n.title} {!isAdmin && !n.viewed_at && <span className="badge warn">new</span>}</h3>
            <span className="muted">{words(n.category)} · {niceDate(n.publish_at)}{isAdmin ? ` · to ${n.audience} · ${n.views} views, ${n.acks} acknowledged${new Date(n.publish_at) > new Date() ? ' · scheduled' : ''}` : ''}</span>
            <p>{n.body}</p>
          </article>
          <div className="actions">
            {n.attachment && <button onClick={() => run(() => download(`/notices/${n.id}/attachment`, `notice-${n.id}${n.attachment.slice(n.attachment.lastIndexOf('.'))}`))}>Download attachment</button>}
            {!isAdmin && !n.viewed_at && <button onClick={() => act(() => api(`/notices/${n.id}/view`, 'POST'))}>Mark as read</button>}
            {!isAdmin && n.require_ack && (n.acked_at ? <span className="badge good">acknowledged</span> : <button className="primary" onClick={() => act(() => api(`/notices/${n.id}/ack`, 'POST'))}>Acknowledge</button>)}
            {isAdmin && <>
              <FormButton label="Edit" record={editable(n)} fields={fields} onDone={state.reload} onSubmit={(d) => api(`/notices/${n.id}`, 'PATCH', body(d))} />
              <button onClick={() => act(() => pickAndUpload(`/notices/${n.id}/attachment`, 'image/jpeg,image/png,application/pdf'))}>Attach file</button>
              <button onClick={() => run(async () => setReads(await api(`/notices/${n.id}/reads`)))}>Who read it</button>
              <ConfirmButton className="danger" message="Delete this notice?" onConfirm={() => act(() => api(`/notices/${n.id}`, 'DELETE'))}>Delete</ConfirmButton>
            </>}
          </div>
        </Card>
      ))}</>)}</Loaded>
      {reads && (
        <Modal title="Readers" onClose={() => setReads(null)}>
          <Table rows={reads} empty="Nobody has opened it yet." columns={[
            { label: 'Name', value: (r: any) => r.full_name }, { label: 'Role', value: (r: any) => r.role },
            { label: 'Acknowledged', value: (r: any) => (r.acked_at ? niceDate(r.acked_at) : 'No') },
          ]} />
        </Modal>
      )}
    </Page>
  );
}

export function Leave() {
  const { isAdmin, isFamily } = useAuth();
  const state = useLoad<any[]>(() => api('/leave'));
  const kids = useLoad<any[]>(async () => (isFamily ? api('/students') : []));
  const { run } = useAction();
  const decide = (id: number, status: string) => run(async () => { await api(`/leave/${id}/decide`, 'POST', { status }); state.reload(); }, `Request ${status}`);
  const fields: Field[] = [
    ...(isFamily ? [{ key: 'student_id', label: 'Student', type: 'select', required: true, wide: true, options: toOptions(kids.data, 'full_name') } as Field] : []),
    { key: 'from_date', label: 'From', type: 'date', required: true, initial: today() },
    { key: 'to_date', label: 'To', type: 'date', required: true, initial: today() },
    { key: 'reason', label: 'Reason', type: 'multiline', required: true },
  ];
  return (
    <Page title="Leave" actions={!isAdmin && <FormButton label="Request leave" className="primary" fields={fields} onSubmit={(d) => api('/leave', 'POST', d)} onDone={state.reload} />}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search empty="No leave requests." columns={[
            { label: 'Name', value: (l: any) => l.name },
            { label: 'Type', value: (l: any) => l.kind },
            { label: 'From', value: (l: any) => l.from_date, render: (l: any) => niceDate(l.from_date) },
            { label: 'To', value: (l: any) => l.to_date, render: (l: any) => niceDate(l.to_date) },
            { label: 'Reason', value: (l: any) => l.reason },
            { label: 'Status', value: (l: any) => l.status, render: (l: any) => <Badge value={l.status} /> },
            ...(isAdmin ? [{ label: '', value: () => '', render: (l: any) => l.status === 'pending' ? (
              <div className="actions"><button onClick={() => decide(l.id, 'approved')}>Approve</button><button className="danger" onClick={() => decide(l.id, 'rejected')}>Reject</button></div>
            ) : null }] : []),
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

export function Notifications() {
  const state = useLoad<any[]>(() => api('/notifications'));
  const { run } = useAction();
  return (
    <Page title="Notifications" actions={<button onClick={() => run(async () => { await api('/notifications/read-all', 'POST'); state.reload(); })}>Mark all as read</button>}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search empty="No notifications." columns={[
            { label: 'Title', value: (n: any) => n.title, render: (n: any) => (n.read ? n.title : <b>{n.title}</b>) },
            { label: 'Message', value: (n: any) => n.body },
            { label: 'Date', value: (n: any) => n.created_at, render: (n: any) => niceDate(n.created_at) },
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

export function Exams() {
  const { isAdmin } = useAuth();
  const state = useLoad<any[]>(() => api('/exams'));
  const lookups = useLoad(async () => (isAdmin ? { belts: await api('/belts'), instructors: await api('/instructors') } : null));
  const l = lookups.data;
  return (
    <Page title="Examinations" actions={isAdmin && l && <FormButton label="Schedule examination" className="primary" onDone={state.reload}
      onSubmit={(d) => api('/exams', 'POST', { ...d, fee: d.fee ?? 0 })} fields={[
        { key: 'name', label: 'Name', required: true },
        { key: 'exam_date', label: 'Date', type: 'date', required: true },
        { key: 'target_belt_id', label: 'Grading for', type: 'select', required: true, options: toOptions(l.belts) },
        { key: 'fee', label: 'Examination fee (₹)', type: 'money' },
        { key: 'examiner_id', label: 'Examiner', type: 'select', options: toOptions(l.instructors, 'full_name') },
        { key: 'venue', label: 'Venue' },
      ]} />}>
      <Card>
        <Loaded state={state}>{(rows) => (
          <Table rows={rows} search empty="No examinations." columns={[
            { label: 'Examination', value: (e: any) => e.name, render: (e: any) => <Link to={`/exams/${e.id}`}>{e.name}</Link> },
            { label: 'Date', value: (e: any) => e.exam_date, render: (e: any) => niceDate(e.exam_date) },
            { label: 'Belt', value: (e: any) => e.belt_name },
            { label: 'Examiner', value: (e: any) => e.examiner_name },
            { label: 'Fee', value: (e: any) => e.fee, render: (e: any) => money(e.fee), numeric: true },
            { label: 'Candidates', value: (e: any) => e.candidates, numeric: true },
            { label: 'Status', value: (e: any) => (e.completed ? 'completed' : 'scheduled'), render: (e: any) => <Badge value={e.completed ? 'completed' : 'scheduled'} /> },
          ]} />
        )}</Loaded>
      </Card>
    </Page>
  );
}

const SCORES = ['kihon', 'kata', 'kumite', 'discipline', 'fitness', 'knowledge'];
const assessFields: Field[] = [
  { key: 'attended', label: 'Attended', type: 'bool', initial: true },
  { key: 'result', label: 'Result', type: 'select', options: enumOptions('pass', 'fail', 're_exam') },
  ...SCORES.map((k) => ({ key: k, label: `${k[0].toUpperCase()}${k.slice(1)} (0-10)`, type: 'number' } as Field)),
  { key: 'feedback', label: 'Feedback', type: 'multiline' },
];

export function Exam() {
  const id = Number(useParams().id);
  const { user, isAdmin } = useAuth();
  const staff = isAdmin || user.role === 'instructor';
  const state = useLoad(async () => {
    const exam = (await api<any[]>('/exams')).find((e) => e.id === id);
    if (!exam) throw new Error('Examination not found');
    return {
      exam,
      candidates: await api<any[]>(`/exams/${id}/candidates`),
      eligible: staff && !exam.completed ? await api<any[]>(`/exams/${id}/eligible`) : [],
    };
  }, [id]);
  const { run } = useAction();
  const add = (ids: number[], override_reason?: string) => api(`/exams/${id}/candidates`, 'POST', { student_ids: ids, override_reason });
  const addAndReload = (ids: number[]) => run(async () => { await add(ids); state.reload(); });

  return (
    <Loaded state={state}>{({ exam, candidates, eligible }: any) => {
      const ready = eligible.filter((s: any) => s.eligible);
      return (
        <Page title={exam.name} actions={isAdmin && !exam.completed && candidates.length > 0 && (
          <ConfirmButton className="primary" message="Publish results? Passing students are promoted and results can no longer change."
            onConfirm={() => run(async () => { await api(`/exams/${id}/finalize`, 'POST'); state.reload(); }, 'Results published')}>Publish results and promote</ConfirmButton>
        )}>
          <p className="muted">{niceDate(exam.exam_date)} · {exam.belt_name} · {exam.examiner_name ?? 'No examiner'}{exam.venue ? ` · ${exam.venue}` : ''} {exam.completed && <Badge value="completed" />}</p>
          <Card title="Candidates">
            <Table rows={candidates} pageSize={100} empty="No candidates yet." columns={[
              { label: 'Student', value: (c: any) => c.full_name },
              { label: 'ID', value: (c: any) => c.code },
              ...SCORES.map((k) => ({ label: k[0].toUpperCase() + k.slice(1), value: (c: any) => c[k], numeric: true })),
              { label: 'Result', value: (c: any) => c.result, render: (c: any) => <Badge value={c.result} /> },
              { label: 'Feedback', value: (c: any) => c.feedback },
              ...(staff && !exam.completed ? [{ label: '', value: () => '', render: (c: any) => <FormButton label="Assess" title={`Assess ${c.full_name}`} record={c} fields={assessFields} onDone={state.reload}
                onSubmit={(d) => api(`/exams/${id}/candidates/${c.student_id}`, 'PATCH', d)} /> }] : []),
            ]} />
          </Card>
          {staff && !exam.completed && (
            <Card title="Students at the previous belt" actions={isAdmin && ready.length > 0 && <button onClick={() => addAndReload(ready.map((s: any) => s.id))}>Add all {ready.length} eligible</button>}>
              <Table rows={eligible} empty="No further students at the previous belt." columns={[
                { label: 'Student', value: (s: any) => s.full_name },
                { label: 'Attendance %', value: (s: any) => s.attendance, numeric: true },
                { label: 'Eligibility', value: (s: any) => (s.eligible ? 'Eligible' : s.waited_enough ? 'Attendance too low' : 'Waiting period not complete') },
                ...(isAdmin ? [{ label: '', value: () => '', render: (s: any) => s.eligible
                  ? <button onClick={() => addAndReload([s.id])}>Add</button>
                  : <FormButton label="Add anyway" fields={[{ key: 'reason', label: 'Why is an exception approved?', required: true, wide: true }]} onDone={state.reload} onSubmit={(d) => add([s.id], d.reason)} /> }] : []),
              ]} />
            </Card>
          )}
        </Page>
      );
    }}</Loaded>
  );
}
