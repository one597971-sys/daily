import React, { useState } from 'react';
import { rpc, uuid } from '../lib/api';
import { kes } from '../lib/format';
import { useApp, label } from '../ui/context';
import { Card, Field, Form, State, Table, Modal, Warn, useData } from '../ui/kit';

export default function Sales() {
  const { shopId, date, products, role, refresh, go } = useApp();
  const [q, setQ] = useState<Record<string, string>>({}), [adv, setAdv] = useState<Record<string, string>>({}), [req, setReq] = useState(uuid), [edit, setEdit] = useState<any>(null);
  const s = useData(() => rpc<any[]>('app_report', { p_kind: 'sales', p_shop: shopId, p_from: date, p_to: date }), [shopId, date]);
  const pos = useData(async () => (shopId ? rpc<any[]>('stock_position', { p_shop: shopId, p_date: date }) : []), [shopId, date]);
  const active = products.filter((p) => p.active);
  // paid-in-advance already on record for this day (tracker, report or earlier entry)
  const recorded = (id: string) => Number(pos.data?.find((x: any) => x.product_id === id)?.prepaid ?? 0);
  const total = active.reduce((a, p) => a + Math.round(Math.max(0, (Number(q[p.id]) || 0) - (Number(adv[p.id]) || 0)) * p.price * 100) / 100, 0);
  const done = () => { s.reload(true); pos.reload(true); refresh(); };
  return <div className="space-y-4">
    <Card title={`Record sales for ${date}`} actions={<button className="btn-light" onClick={() => go('assistant')}>Import a report</button>}>
      {!shopId ? <Warn>Choose one shop at the top to record sales.</Warn> :
        <Form submit="Save sales" onSubmit={async () => {
          const items = active.filter((p) => Number(q[p.id]) > 0).map((p) => ({ product_id: p.id, quantity: Number(q[p.id]), prepaid: adv[p.id] ? Number(adv[p.id]) : null }));
          await rpc('record_sale', { p_shop: shopId, p_date: date, p_items: items, p_request: req });
          setQ({}); setAdv({}); setReq(uuid()); done();
        }} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {active.map((p) => <fieldset key={p.id} className="rounded-lg border border-neutral-200 p-3">
            <legend className="px-1 text-sm font-medium">{label(p)} at {kes(p.price)}</legend>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Total issued"><input className="input" aria-label={`${label(p)} total issued`} type="number" inputMode="decimal" min="0" step="0.001" value={q[p.id] ?? ''} onChange={(e) => setQ({ ...q, [p.id]: e.target.value })} /></Field>
              <Field label="Paid in advance"><input className="input" aria-label={`${label(p)} paid in advance`} type="number" inputMode="decimal" min="0" step="0.001" placeholder={String(recorded(p.id))} value={adv[p.id] ?? ''} onChange={(e) => setAdv({ ...adv, [p.id]: e.target.value })} /></Field>
            </div>
          </fieldset>)}
          <div className="self-end text-lg font-bold">Sales {kes(total)}</div>
        </Form>}
      <p className="mt-2 text-xs text-neutral-500">Sales = (Total issued − Paid in advance) × price. Enter the full total, including advance litres. Leave “Paid in advance” blank to use what is already on record (shown in grey). Tick collections in Prepaid Payments before saving sales.</p>
    </Card>
    <Card title="Sales on this date"><State s={s}>{(rows) => <>
      <p className="mb-2 font-semibold">Day total: {kes(rows.filter((r: any) => r.Status === 'Active').reduce((a: number, r: any) => a + r.Total, 0))}</p>
      <Table rows={rows} columns={['Shop', 'Product', 'Quantity', 'Paid in advance qty', 'Unit price', 'Total', 'Source', 'Recorded by', 'Status']}
        action={role === 'attendant' ? undefined : (r) => r.Status === 'Active' && r.Source !== 'prepaid' && <button className="btn-light" onClick={() => setEdit(r)}>Correct</button>} />
    </>}</State></Card>
    {edit && <Correct row={edit} close={() => setEdit(null)} done={() => { setEdit(null); done(); }} />}
  </div>;
}
function Correct({ row, close, done }: { row: any; close: () => void; done: () => void }) {
  const [n, setN] = useState(String(row.Quantity)), [why, setWhy] = useState(''), [all, setAll] = useState(false);
  return <Modal title={`Correct ${row.Product}`} onClose={close}>
    <Form submit={all ? 'Cancel whole entry' : 'Save correction'} onSubmit={async () => {
      if (all) await rpc('void_sale', { p_sale: row._sale, p_reason: why });
      else await rpc('edit_sale_item', { p_item: row._item, p_qty: Number(n), p_reason: why });
      done();
    }}>
      <Field label="Quantity"><input className="input" type="number" step="0.001" min="0.001" disabled={all} value={n} onChange={(e) => setN(e.target.value)} /></Field>
      <Field label="Reason (required)"><input className="input" required value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
      <label className="flex gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Cancel the whole sales entry (all its products) and restore stock</label>
    </Form>
  </Modal>;
}
