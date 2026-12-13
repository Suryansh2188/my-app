import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { api, download } from '../api';
import { useAuth, useIsAdmin } from '../auth';
import { Field, FormButton, enumOptions, toOptions } from '../form';
import { Badge, Button, Card, Chips, Empty, Line, Loaded, Row, Screen, Title, confirm, money, s, todayStr, useAction, useLoad } from '../ui';

const categories = enumOptions('admission', 'monthly', 'quarterly', 'annual', 'examination', 'competition', 'uniform', 'equipment', 'other');
const methods = enumOptions('cash', 'upi', 'bank_transfer', 'card');
const planFields: Field[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'category', label: 'Category', type: 'select', required: true, options: categories },
  { key: 'frequency', label: 'How often', type: 'select', required: true, options: enumOptions('once', 'monthly', 'quarterly', 'annual') },
  { key: 'amount', label: 'Amount', type: 'money', required: true },
  { key: 'due_day', label: 'Due on day of month (1-28)', type: 'number', initial: '10' },
  { key: 'active', label: 'Active', type: 'bool', initial: true },
];

/** Staff see the collection desk; families pick one of their children. */
export function Fees({ navigation }: any) {
  const { user } = useAuth();
  return ['student', 'parent'].includes(user.role) ? <FamilyFees navigation={navigation} /> : <StaffFees navigation={navigation} />;
}

function FamilyFees({ navigation }: any) {
  const state = useLoad<any[]>(() => api('/students'));
  return (
    <Screen>
      <Loaded state={state}>{(list) => <>{list.map((x) => <Line key={x.id} title={x.full_name} sub="View dues, payments and receipts" onPress={() => navigation.navigate('StudentFees', { id: x.id })} />)}</>}</Loaded>
    </Screen>
  );
}

function StaffFees({ navigation }: any) {
  const isAdmin = useIsAdmin();
  const [tab, setTab] = useState<'dues' | 'payments' | 'plans'>('dues');
  const [status, setStatus] = useState('open');
  const state = useLoad<any[]>(() => api(tab === 'dues' ? `/fees/invoices?status=${status}` : `/fees/${tab}`), [tab, status]);
  const { run } = useAction();

  return (
    <Screen>
      <Chips value={tab} onChange={setTab} options={[{ value: 'dues', label: 'Dues' }, { value: 'payments', label: 'Payments' }, { value: 'plans', label: 'Fee plans' }]} />
      {tab === 'dues' && <>
        <Chips value={status} onChange={setStatus} options={enumOptions('open', 'overdue', 'partial', 'pending', 'paid', 'waived')} />
        <Row><Button title="Generate this month's dues" kind="plain" onPress={() => run(async () => { await api('/fees/generate', 'POST', { month: todayStr().slice(0, 7) }); state.reload(); }, 'Dues generated')} /></Row>
        <Text style={s.muted}>To record a payment, open a student from the list.</Text>
      </>}
      {tab === 'plans' && isAdmin && <Row><FormButton title="+ New fee plan" fields={planFields} onSubmit={(d) => api('/fees/plans', 'POST', d)} onDone={state.reload} /></Row>}
      <Loaded state={state}>{(list) => (list.length ? <>{list.map((x) => {
        if (tab === 'dues' && x.balance !== undefined) {
          return <Line key={x.id} title={`${x.full_name} · ${money(x.balance)}`} sub={`${x.description} · due ${x.due_date}`} right={<Badge value={x.status} />} onPress={() => navigation.navigate('StudentFees', { id: x.student_id })} />;
        }
        if (tab === 'payments' && x.receipt_no) {
          return <Line key={x.id} title={`${x.full_name} · ${money(x.amount)}`} sub={`${x.received_on} · ${x.method} · ${x.receipt_no}`} right={<Badge value={x.status} />} onPress={() => navigation.navigate('StudentFees', { id: x.student_id })} />;
        }
        if (tab === 'plans' && x.frequency) {
          return <Line key={x.id} title={`${x.name} · ${money(x.amount)}`} sub={`${x.category} · ${x.frequency}${x.active ? '' : ' · inactive'}`}
            right={isAdmin ? <FormButton title="Edit" small kind="plain" fields={planFields} record={x} onSubmit={(d) => api(`/fees/plans/${x.id}`, 'PATCH', d)} onDone={state.reload} /> : null} />;
        }
        return null;
      })}</> : <Empty />)}</Loaded>
    </Screen>
  );
}

export function StudentFees({ route }: any) {
  const id = route.params.id;
  const { user } = useAuth();
  const isAdmin = useIsAdmin();
  const staff = isAdmin || user.role === 'accountant';
  const state = useLoad(() => api(`/fees/students/${id}`), [id]);
  const plans = useLoad(async () => (staff ? api('/fees/plans') : []));
  const { run } = useAction();
  // One key per opened payment form, so a double tap cannot charge twice.
  const [payKey, setPayKey] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  return (
    <Loaded state={state}>{(d: any) => {
      const due = d.invoices.reduce((n: number, i: any) => n + i.balance, 0);
      return (
        <Screen>
          <Card>
            <Text style={s.title}>{d.student.full_name}</Text>
            <Text style={s.bold}>Outstanding: {money(due)}</Text>
            {d.credit > 0 && <Text style={s.muted}>Advance held: {money(d.credit)}</Text>}
            {d.plans.map((p: any) => (
              <View key={p.fee_plan_id} style={s.line}>
                <Text style={[s.muted, { flex: 1 }]}>{p.name}: {money(p.amount)} {p.frequency}{p.discount ? `, less ${money(p.discount)}` : ''}</Text>
                {staff && <Button title="Remove" small kind="plain" onPress={() => confirm('Stop generating this fee?', () => run(async () => { await api(`/fees/students/${id}/plans/${p.fee_plan_id}`, 'DELETE'); state.reload(); }))} />}
              </View>
            ))}
          </Card>
          {staff && (
            <Row>
              <FormButton title="Record payment" onDone={() => { setPayKey(`${Date.now()}-${Math.random().toString(36).slice(2)}`); state.reload(); }} fields={[
                { key: 'amount', label: 'Amount', type: 'money', required: true, initial: due ? String(due / 100) : '' },
                { key: 'method', label: 'Method', type: 'select', required: true, options: methods, initial: 'cash' },
                { key: 'reference', label: 'Reference (UPI / bank / card)' },
              ]} onSubmit={(v) => api('/fees/payments', 'POST', { ...v, student_id: id, idempotency_key: payKey })} />
              <FormButton title="Add charge" kind="plain" onDone={state.reload} fields={[
                { key: 'category', label: 'Category', type: 'select', required: true, options: categories },
                { key: 'description', label: 'Description', required: true },
                { key: 'amount', label: 'Amount', type: 'money', required: true },
                { key: 'discount', label: 'Discount', type: 'money' },
                { key: 'due_date', label: 'Due date', type: 'date' },
              ]} onSubmit={(v) => api('/fees/invoices', 'POST', { ...v, student_id: id, due_date: v.due_date || undefined })} />
              <FormButton title="Assign fee plan" kind="plain" onDone={state.reload} fields={[
                { key: 'fee_plan_id', label: 'Recurring plan', type: 'select', required: true, options: toOptions((plans.data as any[] | undefined)?.filter((p) => p.active && p.frequency !== 'once')) },
                { key: 'discount', label: 'Discount / scholarship per cycle', type: 'money' },
                { key: 'discount_note', label: 'Reason' },
              ]} onSubmit={(v) => api(`/fees/students/${id}/plans`, 'POST', v)} />
            </Row>
          )}

          <Title>Dues</Title>
          {d.invoices.length === 0 && <Empty />}
          {d.invoices.map((i: any) => (
            <Card key={i.id}>
              <View style={s.line}>
                <View style={{ flex: 1 }}>
                  <Text style={s.bold}>{i.description}</Text>
                  <Text style={s.muted}>Due {i.due_date} · {money(i.amount)}{i.discount ? ` − ${money(i.discount)}` : ''}{i.late_fee ? ` + ${money(i.late_fee)} late` : ''}</Text>
                  <Text style={s.muted}>Paid {money(i.paid)} · Balance {money(i.balance)}</Text>
                </View>
                <Badge value={i.status} />
              </View>
              {isAdmin && i.balance > 0 && (
                <Row>
                  <FormButton title="Adjust / waive" small kind="plain" record={i} onDone={state.reload} fields={[
                    { key: 'discount', label: 'Discount', type: 'money' },
                    { key: 'late_fee', label: 'Late fee', type: 'money' },
                    { key: 'due_date', label: 'Due date', type: 'date' },
                    { key: 'waived', label: 'Waive this due', type: 'bool' },
                    { key: 'reason', label: 'Reason', required: true, initial: '' },
                  ]} onSubmit={(v) => api(`/fees/invoices/${i.id}`, 'PATCH', v)} />
                </Row>
              )}
            </Card>
          ))}

          <Title>Payments and receipts</Title>
          {d.payments.length === 0 && <Empty />}
          {d.payments.map((p: any) => (
            <Card key={p.id}>
              <View style={s.line}>
                <View style={{ flex: 1 }}>
                  <Text style={s.bold}>{money(p.amount)} · {p.method.replace('_', ' ')}</Text>
                  <Text style={s.muted}>{p.received_on} · {p.receipt_no}{p.reference ? ` · ${p.reference}` : ''}</Text>
                </View>
                <Badge value={p.status} />
              </View>
              <View style={[s.row, { marginBottom: 0, marginTop: 8 }]}>
                <Button title="Receipt" small kind="plain" onPress={() => run(() => download(`/fees/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`))} />
                {isAdmin && p.status === 'success' && (
                  <FormButton title="Refund / reverse" small kind="danger" onDone={state.reload} fields={[
                    { key: 'type', label: 'Type', type: 'select', required: true, options: [{ value: 'refund', label: 'Refund (money returned)' }, { value: 'reversal', label: 'Reversal (entry error)' }] },
                    { key: 'reason', label: 'Reason', required: true },
                  ]} onSubmit={(v) => api(`/fees/payments/${p.id}/reverse`, 'POST', v)} />
                )}
              </View>
            </Card>
          ))}
          {!staff && <Text style={s.muted}>To pay, contact the academy. Online payment is not enabled yet.</Text>}
        </Screen>
      );
    }}</Loaded>
  );
}
