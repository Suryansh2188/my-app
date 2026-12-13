import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Chips, Input, Option, Sheet, dayNames, s, useAction } from './ui';

export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'money' | 'date' | 'time' | 'datetime' | 'select' | 'multi' | 'bool' | 'multiline' | 'password' | 'days';
  options?: Option[];
  required?: boolean;
  show?: (values: any) => boolean;
  initial?: any;
};

export const toOptions = (list: any[] | undefined, label = 'name'): Option[] => (list ?? []).map((x) => ({ value: x.id, label: x[label] }));
export const enumOptions = (...values: string[]): Option[] => values.map((v) => ({ value: v, label: v.replace(/_/g, ' ') }));

const fromRecord = (f: Field, v: any) => {
  if (v === undefined || v === null) return f.initial ?? (f.type === 'bool' ? false : f.type === 'multi' || f.type === 'days' ? [] : f.type === 'select' ? null : '');
  if (f.type === 'money') return String(v / 100);
  if (f.type === 'time') return String(v).slice(0, 5);
  if (f.type === 'number') return String(v);
  return v;
};

/** Convert form text into what the API expects. */
function toPayload(fields: Field[], values: any) {
  const out: any = {};
  for (const f of fields) {
    if (f.show && !f.show(values)) continue;
    let v = values[f.key];
    if (typeof v === 'string') v = v.trim();
    if (f.required && (v === '' || v === null || (Array.isArray(v) && !v.length))) throw new Error(`${f.label} is required`);
    if ((f.type === 'money' || f.type === 'number') && v !== '') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${f.label} must be a number`);
      v = f.type === 'money' ? Math.round(n * 100) : n;
    } else if (f.type === 'money' || f.type === 'number') v = undefined;
    if (f.type === 'datetime') {
      if (v) {
        const d = new Date(String(v).replace(' ', 'T'));
        if (Number.isNaN(d.getTime())) throw new Error(`${f.label}: use YYYY-MM-DD HH:MM`);
        v = d.toISOString();
      } else v = undefined;
    }
    out[f.key] = v;
  }
  return out;
}

export function Form({ fields, record, submitLabel = 'Save', onSubmit }: { fields: Field[]; record?: any; submitLabel?: string; onSubmit: (data: any) => Promise<unknown> }) {
  const [values, setValues] = useState<any>(() => Object.fromEntries(fields.map((f) => [f.key, fromRecord(f, record?.[f.key])])));
  const { run, busy } = useAction();
  const set = (k: string) => (v: any) => setValues((x: any) => ({ ...x, [k]: v }));
  const valueOf = (f: Field) => values[f.key] ?? fromRecord(f, undefined);

  return (
    <View>
      {fields.filter((f) => !f.show || f.show(values)).map((f) => {
        const label = f.label + (f.required ? ' *' : '');
        if (f.type === 'select' || f.type === 'multi' || f.type === 'days' || f.type === 'bool') {
          const options = f.type === 'bool' ? [{ value: true, label: 'Yes' }, { value: false, label: 'No' }]
            : f.type === 'days' ? dayNames.map((d, i) => ({ value: i, label: d })) : f.options ?? [];
          return (
            <View key={f.key}>
              <Text style={s.label}>{label}</Text>
              {options.length ? <Chips options={options} multi={f.type === 'multi' || f.type === 'days'} value={valueOf(f)} onChange={set(f.key)} /> : <Text style={[s.muted, { marginBottom: 10 }]}>No options available yet.</Text>}
            </View>
          );
        }
        const hint = { date: 'YYYY-MM-DD', time: 'HH:MM (24h)', datetime: 'YYYY-MM-DD HH:MM', money: '₹', number: '', text: '', multiline: '', password: '' }[f.type ?? 'text'];
        return (
          <Input key={f.key} label={label} placeholder={hint} value={String(valueOf(f))} onChangeText={set(f.key)}
            multiline={f.type === 'multiline'} secureTextEntry={f.type === 'password'}
            autoCapitalize={f.type === 'text' || f.type === 'multiline' || !f.type ? 'sentences' : 'none'}
            keyboardType={f.type === 'money' || f.type === 'number' ? 'decimal-pad' : 'default'} />
        );
      })}
      <Button title={submitLabel} disabled={busy} onPress={() => run(() => onSubmit(toPayload(fields, values)))} />
    </View>
  );
}

/** A button that opens a form in a sheet and closes it on success. */
export function FormButton({ title, heading, fields, record, onSubmit, onDone, kind, small }: {
  title: string; heading?: string; fields: Field[]; record?: any; onSubmit: (data: any) => Promise<unknown>; onDone?: () => void;
  kind?: 'primary' | 'plain' | 'danger'; small?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button title={title} kind={kind} small={small} onPress={() => setOpen(true)} />
      <Sheet visible={open} title={heading ?? title} onClose={() => setOpen(false)}>
        <Form fields={fields} record={record} onSubmit={async (data) => { await onSubmit(data); setOpen(false); onDone?.(); }} />
      </Sheet>
    </>
  );
}
