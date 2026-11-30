import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LuX, LuTriangleAlert } from 'react-icons/lu';
import { cell } from '../lib/format';

export function useData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  const reload = useCallback(async (quiet = false) => {
    const id = ++seq.current;
    if (!quiet) set({ loading: true });
    try { const data = await load(); if (id === seq.current) set({ data, loading: false }); }
    catch (e) { if (id === seq.current) set((s) => ({ ...(quiet ? s : {}), error: (e as Error).message, loading: false })); }
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { // keep devices in step with each other
    const f = () => document.visibilityState === 'visible' && reload(true);
    const t = setInterval(f, 30000); window.addEventListener('focus', f);
    return () => { clearInterval(t); window.removeEventListener('focus', f); };
  }, [reload]);
  return { ...state, reload };
}
export function State({ s, children }: { s: { loading: boolean; error?: string; data?: any; reload: () => void }; children: (d: any) => React.ReactNode }) {
  if (s.data === undefined && s.loading) return <div className="card animate-pulse text-center text-neutral-500">Loading…</div>;
  return <>
    {s.error && <div className="notice-bad mb-3">{s.error} <button className="underline" onClick={() => s.reload()}>Try again</button></div>}
    {s.data !== undefined && children(s.data)}
  </>;
}
export const Card = ({ title, actions, children, className = '' }: { title?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) =>
  <section className={`card ${className}`}>
    {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-neutral-900">{title}</h2><div className="flex flex-wrap gap-2">{actions}</div></div>}
    {children}
  </section>;
export const Stat = ({ label, value, tone, hint }: { label: string; value: React.ReactNode; tone?: number; hint?: string }) =>
  <div className="card">
    <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</div>
    <div className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${tone == null || tone === 0 ? 'text-neutral-900' : tone > 0 ? 'text-emerald-700' : 'text-red-700'}`}>{value}</div>
    {hint && <div className="mt-1 text-xs text-neutral-500">{hint}</div>}
  </div>;
export const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="block"><span className="mb-1 block text-xs font-medium text-neutral-600">{label}</span>{children}</label>;

/** Form wrapper: blocks double submits and shows success or error. */
export function Form({ onSubmit, submit, done = 'Saved', children, className = 'grid gap-3 sm:grid-cols-2' }:
  { onSubmit: () => Promise<unknown>; submit: string; done?: string; children: React.ReactNode; className?: string }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<[boolean, string] | null>(null), lock = useRef(false);
  return <form onSubmit={async (e) => {
    e.preventDefault(); if (lock.current) return; lock.current = true; setBusy(true); setMsg(null);
    try { await onSubmit(); setMsg([true, done]); } catch (x) { setMsg([false, (x as Error).message]); }
    finally { lock.current = false; setBusy(false); }
  }}>
    <div className={className}>{children}</div>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button className="btn" disabled={busy}>{busy ? 'Saving…' : submit}</button>
      {msg && <span role="status" className={msg[0] ? 'notice-ok' : 'notice-bad'}>{msg[1]}</span>}
    </div>
  </form>;
}
export const Modal = ({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) =>
  <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-modal="true">
    <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
      <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{title}</h2><button onClick={onClose} aria-label="Close" className="p-2"><LuX /></button></div>
      {children}
    </div>
  </div>;

/** Table on wide screens, stacked cards on phones. Columns starting "_" are hidden. */
export function Table({ rows, columns, action, empty = 'No records for this selection.' }:
  { rows: any[]; columns?: string[]; action?: (r: any) => React.ReactNode; empty?: string }) {
  const [limit, setLimit] = useState(100);
  if (!rows.length) return <p className="py-6 text-center text-sm text-neutral-500">{empty}</p>;
  const cols = columns ?? Object.keys(rows[0]).filter((c) => !c.startsWith('_'));
  const shown = rows.slice(0, limit);
  return <>
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-neutral-200 text-left text-xs uppercase text-neutral-500">{cols.map((c) => <th key={c} className="px-2 py-2 font-medium">{c}</th>)}{action && <th />}</tr></thead>
        <tbody>{shown.map((r, i) => <tr key={i} className="border-b border-neutral-100 align-top">{cols.map((c) => <td key={c} className={`px-2 py-2 ${typeof r[c] === 'number' ? 'whitespace-nowrap tabular-nums' : ''} ${c === 'P&L' ? r[c] < 0 ? 'text-red-700' : r[c] > 0 ? 'text-emerald-700' : '' : ''}`}>{cell(c, r[c])}</td>)}{action && <td className="px-2 py-1 text-right whitespace-nowrap">{action(r)}</td>}</tr>)}</tbody>
      </table>
    </div>
    <div className="space-y-2 md:hidden">{shown.map((r, i) => <div key={i} className="rounded-lg border border-neutral-200 p-3 text-sm">
      {cols.map((c) => <div key={c} className="flex justify-between gap-3 py-0.5"><span className="text-neutral-500">{c}</span><span className="min-w-0 break-words text-right font-medium">{cell(c, r[c])}</span></div>)}
      {action && <div className="mt-2 flex justify-end gap-2">{action(r)}</div>}
    </div>)}</div>
    {rows.length > limit && <button className="btn-light mt-3" onClick={() => setLimit(limit + 200)}>Show more ({rows.length - limit})</button>}
  </>;
}
export const Warn = ({ children }: { children: React.ReactNode }) => <div className="flex gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><LuTriangleAlert className="mt-0.5 shrink-0" /><div>{children}</div></div>;

/** Money In vs Sales bars. */
export function Chart({ data }: { data: { day: string; money_in: number; sales: number }[] }) {
  if (!data.length) return <p className="py-6 text-center text-sm text-neutral-500">No data yet.</p>;
  const max = Math.max(1, ...data.flatMap((d) => [d.money_in, d.sales]));
  return <div>
    <div className="mb-2 flex gap-4 text-xs text-neutral-600"><span><i className="mr-1 inline-block h-2 w-2 bg-emerald-800" />Money In</span><span><i className="mr-1 inline-block h-2 w-2 bg-neutral-400" />Sales</span><span className="ml-auto">max {cell('Amount', max)}</span></div>
    <div className="flex h-40 items-end gap-1">{data.map((d) => <div key={d.day} className="flex h-full min-w-0 max-w-12 flex-1 items-end gap-px" title={`${d.day}\nMoney In ${cell('Amount', d.money_in)}\nSales ${cell('Amount', d.sales)}`}>
      <div className="flex-1 rounded-t bg-emerald-800" style={{ height: `${(d.money_in / max) * 100}%` }} /><div className="flex-1 rounded-t bg-neutral-400" style={{ height: `${(d.sales / max) * 100}%` }} /></div>)}</div>
    <div className="mt-1 flex justify-between text-xs text-neutral-500"><span>{data[0].day}</span><span>{data[data.length - 1].day}</span></div>
  </div>;
}
