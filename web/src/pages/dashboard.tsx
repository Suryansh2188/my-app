import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import QRCode from 'qrcode';
import { api } from '../api';
import { useAuth } from '../auth';
import { addDays, hhmm, money, niceDate, today } from '../format';
import { Badge, Card, Loaded, Page, Table, useLoad } from '../ui';

const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => <div className="stat"><b>{value}</b><span>{label}</span></div>;

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

/** Income against expenses for the last six months, one shared rupee axis. */
function RevenueChart() {
  const from = `${addDays(`${today().slice(0, 7)}-15`, -152).slice(0, 7)}-01`;
  const state = useLoad(() => api(`/reports/monthly-revenue?from=${from}&to=${today()}`));
  return (
    <Card title="Income and expenses" actions={<Link to="/reports">Open reports</Link>}>
      <Loaded state={state}>{({ rows }: any) => {
        if (!rows.length) return <p className="muted">No payments or expenses recorded in the last six months.</p>;
        const max = Math.max(...rows.flatMap((r: any) => [r.income, r.expense]), 1) / 100;
        const step = 10 ** Math.floor(Math.log10(max));
        const top = Math.ceil(max / step) * step;
        const W = 560, H = 200, left = 48, base = H - 22, slot = (W - left) / Math.max(rows.length, 6);
        const bar = (v: number, x: number, color: string) => {
          const h = (v / 100 / top) * (base - 10);
          const r = Math.min(4, h);
          return h > 0 ? <path fill={color} d={`M${x} ${base}v${-(h - r)}q0 ${-r} ${r} ${-r}h${18 - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} /> : null;
        };
        const month = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
        return (
          <>
            <div className="legend"><span><i style={{ background: 'var(--series-1)' }} />Income</span><span><i style={{ background: 'var(--series-2)' }} />Expenses</span></div>
            <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Monthly income and expenses">
              {[0, 0.5, 1].map((t) => (
                <g key={t}>
                  <line className="gridline" x1={left} x2={W} y1={base - t * (base - 10)} y2={base - t * (base - 10)} />
                  <text x={left - 6} y={base - t * (base - 10) + 4} textAnchor="end">₹{compact.format(top * t)}</text>
                </g>
              ))}
              {rows.map((r: any, i: number) => {
                const x = left + i * slot + (slot - 38) / 2;
                return (
                  <g className="month" key={r.month}>
                    <title>{`${month(r.month)}\nIncome ${money(r.income)}\nExpenses ${money(r.expense)}\nNet ${money(r.net)}`}</title>
                    <rect className="hit" x={left + i * slot} y={0} width={slot} height={base} />
                    {bar(r.income, x, 'var(--series-1)')}
                    {bar(r.expense, x + 20, 'var(--series-2)')}
                    <text x={x + 19} y={H - 6} textAnchor="middle">{month(r.month)}</text>
                  </g>
                );
              })}
            </svg>
            <details>
              <summary className="muted">View as table</summary>
              <Table rows={rows} columns={[
                { label: 'Month', value: (r: any) => r.month },
                { label: 'Income', value: (r: any) => r.income, render: (r: any) => money(r.income), numeric: true },
                { label: 'Expenses', value: (r: any) => r.expense, render: (r: any) => money(r.expense), numeric: true },
                { label: 'Net', value: (r: any) => r.net, render: (r: any) => money(r.net), numeric: true },
              ]} />
            </details>
          </>
        );
      }}</Loaded>
    </Card>
  );
}

function Occupancy() {
  const state = useLoad(() => api('/batches'));
  return (
    <Card title="Batch occupancy">
      <Loaded state={state}>{(list: any[]) => (
        <>{list.filter((b) => b.active).map((b) => (
          <div key={b.id} style={{ marginBottom: 12 }}>
            <div className="card-head" style={{ marginBottom: 4 }}><span>{b.name}</span><span className="muted">{b.students} of {b.capacity}</span></div>
            <div className="meter" role="meter" aria-label={b.name} aria-valuemin={0} aria-valuemax={b.capacity} aria-valuenow={b.students}><i style={{ width: `${Math.min(100, (b.students / b.capacity) * 100)}%` }} /></div>
          </div>
        ))}</>
      )}</Loaded>
    </Card>
  );
}

function Qr({ value }: { value: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(value, { margin: 1, width: 240 }).then(setSrc); }, [value]);
  return src ? <img src={src} width={120} height={120} alt="Attendance QR code" /> : null;
}

const List = ({ title, items, render, empty = 'Nothing yet.' }: { title: string; items: any[]; render: (x: any) => [React.ReactNode, React.ReactNode]; empty?: string }) => (
  <Card title={title}>
    {items.length === 0 ? <p className="muted">{empty}</p> : (
      <table><tbody>{items.map((x, i) => { const [a, b] = render(x); return <tr key={x.id ?? i}><td>{a}</td><td className="num">{b}</td></tr>; })}</tbody></table>
    )}
  </Card>
);

export function Dashboard() {
  const { user, isAdmin } = useAuth();
  const state = useLoad(() => api('/dashboard'));
  return (
    <Page title="Dashboard">
      <Loaded state={state}>{(d: any) => (
        <>
          {d.stats && (
            <div className="stats">
              {d.stats.total_students !== undefined && <>
                <Stat label="Students" value={d.stats.total_students} />
                <Stat label="Active / inactive" value={`${d.stats.active_students} / ${d.stats.inactive_students}`} />
                <Stat label="Instructors" value={d.stats.instructors} />
                <Stat label="Classes today" value={d.stats.classes_today} />
                <Stat label="Attendance today" value={d.stats.attendance_today == null ? '–' : `${d.stats.attendance_today}%`} />
              </>}
              <Stat label="Collected this month" value={money(d.stats.collected_this_month)} />
              <Stat label="Pending fees" value={money(d.stats.pending_fees)} />
            </div>
          )}
          {(isAdmin || user.role === 'accountant') && (
            <div className="grid"><RevenueChart />{isAdmin && <Occupancy />}</div>
          )}

          {d.children?.length === 0 && <p className="muted">No student is linked to this account.</p>}
          {d.children?.map((k: any) => (
            <Card key={k.id} title={<Link to={`/students/${k.id}`}>{k.full_name}</Link>} actions={<Link to={`/fees/${k.id}`}>Fees and receipts</Link>}>
              <div className="actions" style={{ alignItems: 'start', justifyContent: 'space-between' }}>
                <dl className="details">
                  <dt>Student ID</dt><dd>{k.code}</dd>
                  <dt>Batch</dt><dd>{k.batch_name ?? '–'}</dd>
                  <dt>Belt</dt><dd>{k.belt_name ?? '–'}</dd>
                  <dt>Attendance</dt><dd>{k.attendance.percent == null ? '–' : `${k.attendance.percent}%`}</dd>
                  <dt>Fees</dt><dd className={k.fees.overdue > 0 ? 'error-text' : ''}>{k.fees.due > 0 ? `${money(k.fees.due)} due (next ${niceDate(k.fees.next_due)})` : 'Nothing due'}</dd>
                  <dt>Next classes</dt><dd>{k.upcoming.slice(0, 3).map((c: any) => `${niceDate(c.day)} ${hhmm(c.start_time)}`).join(', ') || '–'}</dd>
                  {k.exams.length > 0 && <><dt>Examinations</dt><dd>{k.exams.map((e: any) => `${e.name} (${niceDate(e.exam_date)})`).join(', ')}</dd></>}
                  {k.achievements.length > 0 && <><dt>Achievements</dt><dd>{k.achievements.map((a: any) => `${a.belt_name} (${niceDate(a.promoted_on)})`).join(', ')}</dd></>}
                </dl>
                <Qr value={k.qr_token} />
              </div>
            </Card>
          ))}

          <div className="grid">
            {d.today && <List title="Today's classes" items={d.today} empty="No classes today." render={(c) => [<Link to={`/attendance/${c.id}`}>{hhmm(c.start_time)} {c.batch_name}</Link>, <Badge value={c.status} />]} />}
            {d.batches && <List title="My batches" items={d.batches} render={(b) => [b.name, `${b.students} students`]} />}
            {d.absent && <List title="Recently absent" items={d.absent} render={(a) => [<Link to={`/students/${a.id}`}>{a.full_name}</Link>, `${niceDate(a.day)} · ${a.batch_name}`]} />}
            {d.admissions && <List title="Recent admissions" items={d.admissions} render={(a) => [<Link to={`/students/${a.id}`}>{a.full_name}</Link>, niceDate(a.joining_date)]} />}
            {d.payments && <List title="Recent payments" items={d.payments} render={(p) => [p.full_name, <>{money(p.amount)} <Badge value={p.status} /></>]} />}
            {d.exams && <List title="Upcoming examinations" items={d.exams} render={(e) => [e.name, niceDate(e.exam_date)]} />}
            {d.notices && <List title="Latest announcements" items={d.notices} render={(n) => [<Link to="/notices">{n.title}</Link>, niceDate(n.publish_at)]} />}
          </div>
        </>
      )}</Loaded>
    </Page>
  );
}
