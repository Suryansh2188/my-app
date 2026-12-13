const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
/** Amounts arrive from the API in paise. */
export const money = (p?: number | null) => inr.format((p ?? 0) / 100);
export const hhmm = (t?: string) => (t ?? '').slice(0, 5);
export const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const words = (v?: string | null) => (v ?? '').replace(/_/g, ' ');

export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const niceDate = (d?: string | null) =>
  d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
export const weekday = (d: string) => dayNames[new Date(`${d}T00:00:00Z`).getUTCDay()];
