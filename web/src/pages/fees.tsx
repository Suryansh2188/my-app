import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, download } from '../api';
import { useAuth } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { money, niceDate, today, words } from '../format';
import { Badge, Card, ConfirmButton, Loaded, Page, Table, Tabs, useAction, useLoad } from '../ui';

const categories = enumOptions('admission', 'monthly', 'quarterly', 'annual', 'examination', 'competition', 'uniform', 'equipment', 'other');
const methods = enumOptions('cash', 'upi', 'bank_transfer', 'card');
const planFields: Field[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'category', label: 'Category', type: 'select', required: true, options: categories },
  { key: 'frequency', label: 'How often', type: 'select', required: true, options: enumOptions('once', 'monthly', 'quarterly', 'annual') },
  { key: 'amount', label: 'Amount (₹)', type: 'money', required: true },
  { key: 'due_day', label: 'Due on day of month (1-28)', type: 'number', initial: '10' },
  { key: 'active', label: 'Active', type: 'bool', initial: true },
];
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function Fees() {
  const { isFamily } = useAuth();
  return isFamily ? <FamilyFees /> : <Desk />;
}

function FamilyFees() {
  const state = useLoad<any[]>(() => api('/students'));
  return (
    <Page title="Fees and payments">
      <Card>
        <Loaded state={state}>{(rows) => <Table rows={rows} columns={[
          { label: 'Student', value: (r: any) => r.full_name },
          { label: '', value: () => '', render: (r: any) => <Link to={`/fees/${r.id}`}>View dues, payments and receipts</Link> },
        ]} />}</Loaded>
      </Card>
    </Page>
  );
}

function Desk() {
  const { isAdmin } = useAuth();
  const [tab, setTab] = useState<'dues' | 'payments' | 'plans'>('dues');
  const [status, setStatus] = useState('open');
  const path = tab === 'dues' ? `/fees/invoices?status=${status}` : `/fees/${tab}`;
  // The tag keeps one tab's rows from being drawn with another tab's columns while loading.
  const state = useLoad(async () => ({ tab, rows: await api<any[]>(path) }), [path]);
  const { run } = useAction();
  const student = { label: 'Student', value: (r: any) => r.full_name, render: (r: any) => <Link to={`/fees/${r.student_id}`}>{r.full_name}</Link> };
  const columns = {
    dues: [
      student,
      { label: 'Fee', value: (r: any) => r.description },
      { label: 'Due date', value: (r: any) => r.due_date, render: (r: any) => niceDate(r.due_date) },
      { label: 'Balance', value: (r: any) => r.balance, render: (r: any) => money(r.balance), numeric: true },
      { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Badge value={r.status} /> },
    ],
    payments: [
      { label: 'Receipt', value: (r: any) => r.receipt_no },
      student,
      { label: 'Date', value: (r: any) => r.received_on, render: (r: any) => niceDate(r.received_on) },
      { label: 'Method', value: (r: any) => words(r.method) },
      { label: 'Amount', value: (r: any) => r.amount, render: (r: any) => money(r.amount), numeric: true },
      { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Badge value={r.status} /> },
    ],
    plans: [
      { label: 'Plan', value: (r: any) => r.name },
      { label: 'Category', value: (r: any) => r.category },
      { label: 'How often', value: (r: any) => r.frequency },
      { label: 'Amount', value: (r: any) => r.amount, render: (r: any) => money(r.amount), numeric: true },
      { label: 'Status', value: (r: any) => (r.active ? 'active' : 'inactive'), render: (r: any) => <Badge value={r.active ? 'active' : 'inactive'} /> },
      ...(isAdmin ? [{ label: '', value: () => '', render: (r: any) => <FormButton label="Edit" fields={planFields} record={r} onSubmit={(d) => api(`/fees/plans/${r.id}`, 'PATCH', d)} onDone={state.reload} /> }] : []),
    ],
  };

  return (
    <Page title="Fees and payments" actions={<>
      {tab === 'plans' && isAdmin && <FormButton label="New fee plan" className="primary" fields={planFields} onSubmit={(d) => api('/fees/plans', 'POST', d)} onDone={state.reload} />}
      {tab === 'dues' && <button onClick={() => run(async () => { await api('/fees/generate', 'POST', { month: today().slice(0, 7) }); state.reload(); }, 'Dues generated')}>Generate this month's dues</button>}
    </>}>
      <Card>
        <Tabs value={tab} onChange={setTab} options={[['dues', 'Dues'], ['payments', 'Payments'], ['plans', 'Fee plans']]} />
        {tab === 'dues' && <div className="toolbar"><label>Show<select value={status} onChange={(e) => setStatus(e.target.value)}>{['open', 'overdue', 'partial', 'pending', 'paid', 'waived'].map((s) => <option key={s}>{s}</option>)}</select></label><span className="muted">Open a student to record a payment.</span></div>}
        <Loaded state={state}>{(d) => (d.tab === tab ? <Table key={tab} search rows={d.rows} columns={columns[tab]} /> : <p className="muted">Loading…</p>)}</Loaded>
      </Card>
    </Page>
  );
}

export function StudentFees() {
  const id = Number(useParams().id);
  const { user, isAdmin, isFamily } = useAuth();
  const staff = isAdmin || user.role === 'accountant';
  const state = useLoad(() => api(`/fees/students/${id}`), [id]);
  const plans = useLoad<any[]>(async () => (staff ? api('/fees/plans') : []));
  const { run } = useAction();
  // One key per opened payment form, so a repeated submit cannot charge twice.
  const [payKey, setPayKey] = useState(newKey);

  return (
    <Loaded state={state}>{(d: any) => {
      const due = d.invoices.reduce((n: number, i: any) => n + i.balance, 0);
      return (
        <Page title={<>Fees · <Link to={`/students/${id}`}>{d.student.full_name}</Link></>} actions={staff && <>
          <FormButton label="Record payment" className="primary" onOpen={() => setPayKey(newKey())} onDone={state.reload} fields={[
            { key: 'amount', label: 'Amount (₹)', type: 'money', required: true, initial: due ? String(due / 100) : '' },
            { key: 'method', label: 'Method', type: 'select', required: true, options: methods, initial: 'cash' },
            { key: 'reference', label: 'Reference (UPI / bank / card)' },
            { key: 'invoice_id', label: 'Apply to (blank = oldest first)', type: 'select', options: d.invoices.filter((i: any) => i.balance > 0).map((i: any) => ({ value: i.id, label: `${i.description} (${money(i.balance)})` })) },
          ]} onSubmit={(v) => api('/fees/payments', 'POST', { ...v, student_id: id, idempotency_key: payKey })} />
          <FormButton label="Add charge" onDone={state.reload} fields={[
            { key: 'category', label: 'Category', type: 'select', required: true, options: categories },
            { key: 'description', label: 'Description', required: true },
            { key: 'amount', label: 'Amount (₹)', type: 'money', required: true },
            { key: 'discount', label: 'Discount (₹)', type: 'money' },
            { key: 'due_date', label: 'Due date', type: 'date' },
          ]} onSubmit={(v) => api('/fees/invoices', 'POST', { ...v, student_id: id, due_date: v.due_date || undefined })} />
          <FormButton label="Assign fee plan" onDone={state.reload} fields={[
            { key: 'fee_plan_id', label: 'Recurring plan', type: 'select', required: true, options: toOptions(plans.data?.filter((p) => p.active && p.frequency !== 'once')) },
            { key: 'discount', label: 'Discount per cycle (₹)', type: 'money' },
            { key: 'discount_note', label: 'Reason' },
          ]} onSubmit={(v) => api(`/fees/students/${id}/plans`, 'POST', v)} />
        </>}>
          <div className="stats">
            <div className="stat"><b>{money(due)}</b><span>Outstanding</span></div>
            <div className="stat"><b>{money(d.credit)}</b><span>Advance held</span></div>
          </div>
          {d.plans.length > 0 && (
            <Card title="Recurring fees">
              <Table rows={d.plans} columns={[
                { label: 'Plan', value: (p: any) => p.name },
                { label: 'How often', value: (p: any) => p.frequency },
                { label: 'Amount', value: (p: any) => p.amount, render: (p: any) => money(p.amount), numeric: true },
                { label: 'Discount', value: (p: any) => p.discount, render: (p: any) => money(p.discount), numeric: true },
                ...(staff ? [{ label: '', value: () => '', render: (p: any) => <ConfirmButton message="Stop generating this fee?" onConfirm={() => run(async () => { await api(`/fees/students/${id}/plans/${p.fee_plan_id}`, 'DELETE'); state.reload(); })}>Remove</ConfirmButton> }] : []),
              ]} />
            </Card>
          )}
          <Card title="Dues">
            <Table rows={d.invoices} columns={[
              { label: 'Fee', value: (i: any) => i.description },
              { label: 'Due date', value: (i: any) => i.due_date, render: (i: any) => niceDate(i.due_date) },
              { label: 'Amount', value: (i: any) => i.amount, render: (i: any) => money(i.amount), numeric: true },
              { label: 'Discount', value: (i: any) => i.discount, render: (i: any) => money(i.discount), numeric: true },
              { label: 'Late fee', value: (i: any) => i.late_fee, render: (i: any) => money(i.late_fee), numeric: true },
              { label: 'Paid', value: (i: any) => i.paid, render: (i: any) => money(i.paid), numeric: true },
              { label: 'Balance', value: (i: any) => i.balance, render: (i: any) => money(i.balance), numeric: true },
              { label: 'Status', value: (i: any) => i.status, render: (i: any) => <Badge value={i.status} /> },
              ...(isAdmin ? [{ label: '', value: () => '', render: (i: any) => i.balance > 0 ? <FormButton label="Adjust" title={`Adjust or waive: ${i.description}`} record={i} onDone={state.reload} fields={[
                { key: 'discount', label: 'Discount (₹)', type: 'money' },
                { key: 'late_fee', label: 'Late fee (₹)', type: 'money' },
                { key: 'due_date', label: 'Due date', type: 'date' },
                { key: 'waived', label: 'Waive this due', type: 'bool' },
                { key: 'reason', label: 'Reason', required: true, wide: true },
              ]} onSubmit={(v) => api(`/fees/invoices/${i.id}`, 'PATCH', v)} /> : null }] : []),
            ]} />
          </Card>
          <Card title="Payments and receipts">
            <Table rows={d.payments} columns={[
              { label: 'Receipt', value: (p: any) => p.receipt_no },
              { label: 'Date', value: (p: any) => p.received_on, render: (p: any) => niceDate(p.received_on) },
              { label: 'Method', value: (p: any) => words(p.method) },
              { label: 'Reference', value: (p: any) => p.reference },
              { label: 'Amount', value: (p: any) => p.amount, render: (p: any) => money(p.amount), numeric: true },
              { label: 'Status', value: (p: any) => p.status, render: (p: any) => <Badge value={p.status} /> },
              { label: '', value: () => '', render: (p: any) => (
                <div className="actions">
                  <button onClick={() => run(() => download(`/fees/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`))}>Receipt</button>
                  {isAdmin && p.status === 'success' && <FormButton label="Refund / reverse" className="danger" onDone={state.reload} fields={[
                    { key: 'type', label: 'Type', type: 'select', required: true, options: [{ value: 'refund', label: 'Refund (money returned)' }, { value: 'reversal', label: 'Reversal (entry error)' }] },
                    { key: 'reason', label: 'Reason', required: true },
                  ]} onSubmit={(v) => api(`/fees/payments/${p.id}/reverse`, 'POST', v)} />}
                </div>
              ) },
            ]} />
          </Card>
          {isFamily && <p className="muted">To pay, contact the academy. Online payment is not enabled yet.</p>}
        </Page>
      );
    }}</Loaded>
  );
}
