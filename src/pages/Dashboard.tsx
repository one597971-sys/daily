import React from 'react';
import { rpc } from '../lib/api';
import { kes, signed, qty, when } from '../lib/format';
import { useApp } from '../ui/context';
import { Card, Stat, State, Table, Chart, useData } from '../ui/kit';

export default function Dashboard() {
  const { shopId, date, go } = useApp();
  const s = useData(() => rpc('dashboard', { p_shop: shopId, p_date: date }), [shopId, date]);
  return <State s={s}>{(d) => {
    const day = d.periods.day, low = d.stock.filter((x: any) => x.low);
    const stock = d.stock.reduce((a: number, x: any) => a + Number(x.closing), 0);
    return <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sales of the day" value={kes(day.sales)} hint={`Excludes ${qty(d.advance_qty)} units paid in advance`} />
        <Stat label="Money In" value={kes(day.money_in)} hint={day.other ? `Includes other: ${kes(day.other)}` : undefined} />
        <Stat label="Daily P&L" value={signed(day.pnl)} tone={day.pnl} hint="Money In − Sales (not net profit)" />
        <Stat label="TENDE PAY received" value={kes(day.tendepay)} />
        <Stat label="Manual cash received" value={kes(day.cash)} />
        <Stat label="Stock on hand" value={`${qty(stock)} units`} hint="Litres and packs added together" />
        <Stat label="Low-stock alerts" value={low.length} tone={low.length ? -1 : 0} />
        <Stat label="Prepaid awaiting collection" value={kes(d.prepaid_balance)} hint={`${qty(Number(d.prepaid_litres).toFixed(1))} units owed`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Money In vs Sales, last 14 days" className="lg:col-span-2"><Chart data={d.trend} /></Card>
        <Card title="Performance">{[['week', 'This week'], ['month', 'This month']].map(([k, l]) => <div key={k} className="mb-3 text-sm">
          <div className="font-medium">{l} (to selected date)</div>
          <div className="flex justify-between"><span>Money In</span><span>{kes(d.periods[k].money_in)}</span></div>
          <div className="flex justify-between"><span>Sales</span><span>{kes(d.periods[k].sales)}</span></div>
          <div className={`flex justify-between font-semibold ${d.periods[k].pnl < 0 ? 'text-red-700' : 'text-emerald-700'}`}><span>P&L</span><span>{signed(d.periods[k].pnl)}</span></div>
        </div>)}</Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Low stock" actions={<button className="btn-light" onClick={() => go('stock')}>Stock</button>}>
          <Table empty="No low-stock alerts." rows={low.map((x: any) => ({ Shop: x.shop, Product: x.product, 'In stock': Number(x.closing) }))} /></Card>
        <Card title="Recent transactions"><Table empty="Nothing recorded yet." rows={d.recent.map((r: any) => ({ When: when(r.at), Shop: r.shop, Type: r.kind, Amount: Number(r.amount) }))} /></Card>
      </div>
    </div>;
  }}</State>;
}
