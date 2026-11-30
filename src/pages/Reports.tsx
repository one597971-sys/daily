import React, { useState } from 'react';
import { rpc } from '../lib/api';
import { addDays, monthStart, kes, signed } from '../lib/format';
import { csv, xlsx, pdf } from '../lib/exporters';
import { useApp } from '../ui/context';
import { Card, Field, State, Table, Stat, Chart, useData } from '../ui/kit';

function useRange() {
  const { date } = useApp();
  const [from, setFrom] = useState(monthStart(date)), [to, setTo] = useState(date);
  const ui = <><Field label="From"><input className="input" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
    <Field label="To"><input className="input" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field></>;
  return { from, to, ui, setFrom };
}
const fetchReport = (kind: string, shop: string | null, from: string, to: string) => rpc<any[]>('app_report', { p_kind: kind, p_shop: shop, p_from: from, p_to: to });

export function Pnl() {
  const { shopId } = useApp(), r = useRange();
  const s = useData(async () => {
    const [daily, weekly, monthly, shops] = await Promise.all(['pnl', 'weekly', 'monthly', 'shop_comparison'].map((k) => fetchReport(k, shopId, r.from, r.to)));
    return { daily, weekly, monthly, shops };
  }, [shopId, r.from, r.to]);
  return <div className="space-y-4">
    <Card title="P&L reconciliation"><div className="grid grid-cols-2 gap-3">{r.ui}</div><p className="mt-2 text-xs text-neutral-500">P&L = Money In − Sales. It is a cash-versus-sales difference, not net profit. Weeks and months include only days inside the range.</p></Card>
    <State s={s}>{(d) => {
      const t = (k: string) => d.daily.reduce((a: number, x: any) => a + x[k], 0);
      const days = new Map<string, any>();
      for (const x of d.daily) { const y = days.get(x.Date) ?? { day: x.Date, money_in: 0, sales: 0 }; y.money_in += x['Money In']; y.sales += x.Sales; days.set(x.Date, y); }
      return <>
        <div className="grid grid-cols-3 gap-3"><Stat label="Money In" value={kes(t('Money In'))} /><Stat label="Sales" value={kes(t('Sales'))} /><Stat label="P&L" value={signed(t('P&L'))} tone={t('P&L')} /></div>
        <Card title="Money In vs Sales"><Chart data={[...days.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-31)} /></Card>
        <Card title="Shop comparison"><Table rows={d.shops} /></Card>
        <Card title="Daily"><Table rows={d.daily} /></Card>
        <Card title="Weekly"><Table rows={d.weekly} /></Card>
        <Card title="Monthly"><Table rows={d.monthly} /></Card>
      </>;
    }}</State>
  </div>;
}

const HISTORY: [string, string][] = [['sales', 'Sales'], ['money_in', 'Money In'], ['tendepay', 'TENDE PAY transactions'], ['stock_movements', 'Stock movements'], ['prepaid_payments', 'Prepaid payments'], ['prepaid_collections', 'Prepaid collections'], ['pnl', 'P&L']];
const EXPORTS: [string, string][] = [['daily_sales', 'Daily sales'], ['daily_money', 'Daily Money In'], ['pnl', 'Daily P&L'], ['weekly', 'Weekly sales and P&L'], ['monthly', 'Monthly sales and P&L'], ['tendepay', 'TENDE PAY reconciliation'],
  ['stock_balances', 'Stock balances (on "To" date)'], ['stock_movements', 'Stock movements'], ['prepaid_accounts', 'Prepaid accounts'], ['customer_activity', 'Customer activity'], ['shop_comparison', 'Shop comparison'], ['sales', 'Sales detail'], ['money_in', 'Money In detail']];

function Browser({ kinds, exporting }: { kinds: [string, string][]; exporting?: boolean }) {
  const { shopId, shops } = useApp(), r = useRange();
  const [kind, setKind] = useState(kinds[0][0]), [find, setFind] = useState<Record<string, string>>({}), [err, setErr] = useState('');
  const s = useData(() => fetchReport(kind, shopId, r.from, r.to), [kind, shopId, r.from, r.to]);
  const rows: any[] = s.data ?? [];
  const filters = ['Product', 'Customer', 'Reference', 'Source'].filter((c) => rows[0] && c in rows[0]);
  const shown = rows.filter((x) => filters.every((c) => String(x[c] ?? '').toLowerCase().includes((find[c] ?? '').toLowerCase())));
  const title = kinds.find((k) => k[0] === kind)![1];
  const shopName = shops.find((x) => x.id === shopId)?.name ?? 'All shops';
  const sheet = () => ({ title: `ALMA: ${title}`, subtitle: `${shopName} | ${r.from} to ${r.to} | amounts in KES`, columns: Object.keys(shown[0]).filter((c) => !c.startsWith('_')), rows: shown, file: `alma-${kind}-${shopName.replace(/\s+/g, '-')}-${r.from}-${r.to}`.toLowerCase() });
  const out = async (fn: (x: ReturnType<typeof sheet>) => unknown) => { setErr(''); try { await fn(sheet()); } catch (e) { setErr((e as Error).message); } };
  return <div className="space-y-4">
    <Card title={exporting ? 'Export a report' : 'Search history'}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Record type"><select className="input" value={kind} onChange={(e) => { setKind(e.target.value); setFind({}); }}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        {r.ui}
        {filters.map((c) => <Field key={c} label={c}><input className="input" placeholder={`Filter by ${c.toLowerCase()}`} value={find[c] ?? ''} onChange={(e) => setFind({ ...find, [c]: e.target.value })} /></Field>)}
      </div>
      {exporting && <div className="mt-3 flex flex-wrap gap-2">{([['PDF', pdf], ['Excel', xlsx], ['CSV', csv]] as const).map(([n, fn]) => <button key={n} className="btn" disabled={!shown.length || s.loading} onClick={() => out(fn)}>Download {n}</button>)}</div>}
      {err && <div className="notice-bad mt-2">{err}</div>}
      <p className="mt-2 text-xs text-neutral-500">{shopName} (change at the top) · {shown.length} rows</p>
    </Card>
    <Card><State s={s}>{() => <Table rows={shown} />}</State></Card>
  </div>;
}
export const History = () => <Browser kinds={HISTORY} />;
export const Exports = () => <Browser kinds={EXPORTS} exporting />;
