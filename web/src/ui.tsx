import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { words } from './format';

type Cred = { name: string; login: string; password: string };
type Feedback = { toast: (m: string, error?: boolean) => void; showCredentials: (c: Cred[]) => void };
const Ctx = createContext<Feedback>(null!);
export const useFeedback = () => useContext(Ctx);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [creds, setCreds] = useState<Cred[]>([]);
  const timer = useRef<number>(0);
  const [value] = useState<Feedback>(() => ({
    toast: (text, error) => {
      clearTimeout(timer.current);
      setMsg({ text, error });
      timer.current = window.setTimeout(() => setMsg(null), error ? 6000 : 3000);
    },
    showCredentials: (c) => { if (c?.length) setCreds(c); },
  }));
  return (
    <Ctx.Provider value={value}>
      {children}
      {creds.length > 0 && (
        <Modal title="Temporary passwords" onClose={() => setCreds([])}>
          <p className="muted">Shown only once. Pass these on; each person must change the password at first sign-in.</p>
          <table>
            <thead><tr><th>Name</th><th>Login</th><th>Password</th></tr></thead>
            <tbody>{creds.map((c, i) => <tr key={i}><td>{c.name}</td><td>{c.login}</td><td><code>{c.password}</code></td></tr>)}</tbody>
          </table>
          <button onClick={() => navigator.clipboard?.writeText(creds.map((c) => `${c.name}: ${c.login} / ${c.password}`).join('\n'))}>Copy all</button>
        </Modal>
      )}
      <Toast msg={msg} />
    </Ctx.Provider>
  );
}

// A popover sits in the browser's top layer, so messages stay visible above an open dialog.
function Toast({ msg }: { msg: { text: string; error?: boolean } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (msg) el.showPopover();
  }, [msg]);
  return <div ref={ref} popover="manual" role="status" className={`toast${msg?.error ? ' error' : ''}`}>{msg?.text}</div>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><h2>{title}</h2><button type="button" onClick={onClose}>Close</button></header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

/** Run an action once at a time and show any error. */
export function useAction() {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>, success?: string) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      await fn();
      if (success) toast(success);
      return true;
    } catch (e: any) {
      toast(e.message, true);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [toast]);
  return { run, busy };
}

export function useLoad<T = any>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((data) => live && setState({ data }), (e) => live && setState({ error: e.message }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function Loaded<T>({ state, children }: { state: { data?: T; error?: string }; children: (data: T) => ReactNode }) {
  if (state.error) return <p className="error-text" role="alert">{state.error}</p>;
  if (state.data === undefined) return <p className="muted">Loading…</p>;
  return <>{children(state.data)}</>;
}

export function Page({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="page-head"><h1>{title}</h1><div className="actions">{actions}</div></div>
      {children}
    </>
  );
}

export const Card = ({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) => (
  <section className="card">
    {(title || actions) && <div className="card-head"><h2>{title}</h2><div className="actions">{actions}</div></div>}
    {children}
  </section>
);

const GOOD = ['active', 'paid', 'present', 'approved', 'completed', 'pass', 'success'];
const WARN = ['pending', 'partial', 'late', 'scheduled', 're_exam'];
const BAD = ['overdue', 'absent', 'rejected', 'cancelled', 'fail', 'suspended'];
export const Badge = ({ value }: { value?: string | null }) =>
  value ? <span className={`badge ${GOOD.includes(value) ? 'good' : WARN.includes(value) ? 'warn' : BAD.includes(value) ? 'bad' : ''}`}>{words(value)}</span> : null;

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map(([v, label]) => <button key={v} role="tab" aria-selected={v === value} onClick={() => onChange(v)}>{label}</button>)}
    </div>
  );
}

export type Column<R = any> = { label: string; value: (r: R) => string | number | null | undefined; render?: (r: R) => ReactNode; numeric?: boolean };

/** Sortable, searchable, paged table. */
export function Table<R = any>({ rows, columns, search, empty = 'Nothing to show.', pageSize = 25 }: { rows: R[]; columns: Column<R>[]; search?: boolean; empty?: string; pageSize?: number }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  let list = q ? rows.filter((r) => columns.some((c) => String(c.value(r) ?? '').toLowerCase().includes(q.toLowerCase()))) : rows;
  if (sort) {
    const c = columns[sort.col];
    list = [...list].sort((a, b) => sort.dir * String(c.value(a) ?? '').localeCompare(String(c.value(b) ?? ''), undefined, { numeric: true }));
  }
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const at = Math.min(page, pages - 1);
  return (
    <>
      {search && <input className="search" type="search" aria-label="Filter table" placeholder="Filter…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>{columns.map((c, i) => (
              <th key={c.label || i} className={c.numeric ? 'num' : ''} aria-sort={sort?.col === i ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                {c.label ? <button type="button" onClick={() => setSort({ col: i, dir: sort?.col === i && sort.dir === 1 ? -1 : 1 })}>{c.label}{sort?.col === i ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button> : null}
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {list.slice(at * pageSize, (at + 1) * pageSize).map((r, i) => (
              <tr key={(r as any).id ?? i}>{columns.map((c, j) => <td key={j} className={c.numeric ? 'num' : ''}>{c.render ? c.render(r) : (c.value(r) ?? '–')}</td>)}</tr>
            ))}
            {list.length === 0 && <tr><td colSpan={columns.length} className="muted">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button>
          <span>Page {at + 1} of {pages} · {list.length} rows</span>
          <button disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</button>
        </div>
      )}
    </>
  );
}

export function ConfirmButton({ children, message, onConfirm, className }: { children: ReactNode; message: string; onConfirm: () => void; className?: string }) {
  return <button type="button" className={className} onClick={() => window.confirm(message) && onConfirm()}>{children}</button>;
}
