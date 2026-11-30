export const kes = (n: number | string | null | undefined) => 'KES ' + Number(n ?? 0).toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + kes(Math.abs(n));
export const qty = (n: number | string) => Number(n).toLocaleString('en-KE', { maximumFractionDigits: 3 });
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const monthStart = (d: string) => d.slice(0, 8) + '01';
export const when = (s: string) => new Date(s).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' });
const MONEY = /^(Amount|Total|Unit price|Money In|Sales|P&L|TENDE PAY|Cash|Other|Balance|Amount paid|Value|Paid|Collected value)$/;
export function cell(col: string, v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') return col === 'P&L' ? signed(v) : MONEY.test(col) ? kes(v) : qty(v);
  const s = String(v);
  return /^\d{4}-\d\d-\d\dT/.test(s) ? s.slice(0, 16).replace('T', ' ') : s;
}
