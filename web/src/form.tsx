import { useState, type FormEvent, type ReactNode } from 'react';
import { dayNames, words } from './format';
import { Modal, useAction } from './ui';

export type Option = { value: any; label: string };
export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'number' | 'money' | 'date' | 'time' | 'datetime' | 'select' | 'multi' | 'days' | 'bool' | 'multiline' | 'password' | 'color';
  options?: Option[];
  required?: boolean;
  show?: (values: any) => boolean;
  initial?: any;
  wide?: boolean;
};

export const toOptions = (list: any[] | undefined, label = 'name'): Option[] => (list ?? []).map((x) => ({ value: x.id, label: x[label] }));
export const enumOptions = (...values: string[]): Option[] => values.map((v) => ({ value: v, label: words(v) }));

function start(f: Field, v: any) {
  if (v === undefined || v === null) return f.initial ?? (f.type === 'bool' ? false : f.type === 'multi' || f.type === 'days' ? [] : f.type === 'color' ? '#ffffff' : '');
  if (f.type === 'money') return String(v / 100);
  if (f.type === 'time') return String(v).slice(0, 5);
  if (f.type === 'number') return String(v);
  return v;
}

/** Turn what was typed into what the API expects. */
function payload(fields: Field[], values: any) {
  const out: any = {};
  for (const f of fields) {
    if (f.show && !f.show(values)) continue;
    let v = values[f.key] ?? start(f, undefined);
    if (typeof v === 'string') v = v.trim();
    if (f.required && (v === '' || (Array.isArray(v) && !v.length))) throw new Error(`${f.label} is required`);
    if (f.type === 'money' || f.type === 'number') v = v === '' ? undefined : f.type === 'money' ? Math.round(Number(v) * 100) : Number(v);
    else if (f.type === 'datetime') v = v ? new Date(v).toISOString() : undefined;
    else if (f.type === 'select' && v === '') v = null;
    out[f.key] = v;
  }
  return out;
}

export function Form({ fields, record, submitLabel = 'Save', onSubmit, footer }: { fields: Field[]; record?: any; submitLabel?: string; onSubmit: (data: any) => Promise<unknown>; footer?: ReactNode }) {
  const [values, setValues] = useState<any>(() => Object.fromEntries(fields.map((f) => [f.key, start(f, record?.[f.key])])));
  const { run, busy } = useAction();
  const set = (k: string, v: any) => setValues((x: any) => ({ ...x, [k]: v }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => onSubmit(payload(fields, values)));
  };

  return (
    <form onSubmit={submit} className="form">
      {fields.filter((f) => !f.show || f.show(values)).map((f) => {
        const v = values[f.key] ?? start(f, undefined);
        const label = <span>{f.label}{f.required && <em aria-hidden="true"> *</em>}</span>;
        if (f.type === 'multi' || f.type === 'days') {
          const options = f.type === 'days' ? dayNames.map((d, i) => ({ value: i, label: d })) : f.options ?? [];
          return (
            <fieldset key={f.key} className="wide">
              <legend>{label}</legend>
              {options.length === 0 && <span className="muted">No options yet.</span>}
              {options.map((o) => (
                <label key={o.value} className="check">
                  <input type="checkbox" checked={v.includes(o.value)} onChange={(e) => set(f.key, e.target.checked ? [...v, o.value] : v.filter((x: any) => x !== o.value))} />
                  {o.label}
                </label>
              ))}
            </fieldset>
          );
        }
        if (f.type === 'bool') {
          return <label key={f.key} className="check"><input type="checkbox" checked={v} onChange={(e) => set(f.key, e.target.checked)} />{f.label}</label>;
        }
        const common = { required: f.required, value: v, onChange: (e: any) => set(f.key, e.target.value) };
        return (
          <label key={f.key} className={f.wide || f.type === 'multiline' ? 'field wide' : 'field'}>
            {label}
            {f.type === 'select' ? (
              // Options keep their own type (numeric ids), so look the value up rather than using the string.
              <select required={f.required} value={String(v)} onChange={(e) => set(f.key, f.options?.find((o) => String(o.value) === e.target.value)?.value ?? '')}>
                <option value="">Choose…</option>
                {f.options?.map((o) => <option key={o.value} value={String(o.value)}>{o.label}</option>)}
              </select>
            ) : f.type === 'multiline' ? <textarea rows={4} {...common} />
              : <input {...common} type={f.type === 'money' || f.type === 'number' ? 'number' : f.type === 'datetime' ? 'datetime-local' : f.type ?? 'text'}
                  min={f.type === 'money' || f.type === 'number' ? 0 : undefined} step={f.type === 'money' ? '0.01' : undefined}
                  minLength={f.type === 'password' ? 8 : undefined} />}
          </label>
        );
      })}
      <div className="wide actions">
        <button className="primary" disabled={busy}>{submitLabel}</button>
        {footer}
      </div>
    </form>
  );
}

/** A button that opens a form in a dialog and closes it after a successful save. */
export function FormButton({ label, title, fields, record, onSubmit, onDone, onOpen, className }: {
  label: string; title?: string; fields: Field[]; record?: any; onSubmit: (data: any) => Promise<unknown>; onDone?: () => void; onOpen?: () => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => { onOpen?.(); setOpen(true); }}>{label}</button>
      {open && (
        <Modal title={title ?? label} onClose={() => setOpen(false)}>
          <Form fields={fields} record={record} onSubmit={async (data) => { await onSubmit(data); setOpen(false); onDone?.(); }} />
        </Modal>
      )}
    </>
  );
}
