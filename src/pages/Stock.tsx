import React, { useState } from 'react';
import { rpc, uuid } from '../lib/api';
import { addDays, monthStart } from '../lib/format';
import { useApp, label } from '../ui/context';
import { Card, Field, Form, State, Table, Warn, useData } from '../ui/kit';

export default function Stock() {
  const { shopId, shops, date, products, role, refresh } = useApp();
  const [f, setF] = useState({ kind: 'received', product: products[0]?.id ?? '', qty: '', note: '', to: '' }), [req, setReq] = useState(uuid);
  const s = useData(async () => {
    const [pos, hist] = await Promise.all([rpc<any[]>('stock_position', { p_shop: shopId, p_date: date }),
      rpc<any[]>('app_report', { p_kind: 'stock_movements', p_shop: shopId, p_from: monthStart(addDays(date, -31)), p_to: date })]);
    return { pos, hist };
  }, [shopId, date]);
  const kinds = [['received', 'Receive new stock'], ['opening', 'Opening stock (once)'], ...(role === 'attendant' ? [] : [['transfer', 'Transfer to another shop'], ['wastage', 'Wastage'], ['own_use', 'Own use'], ['adjustment', 'Correction (+ or −)']])];
  return <div className="space-y-4">
    <Card title={`Stock movement on ${date}`}>
      {!shopId ? <Warn>Choose one shop at the top to change stock.</Warn> : <Form submit="Save movement" onSubmit={async () => {
        await rpc('record_stock', { p_shop: shopId, p_product: f.product, p_date: date, p_kind: f.kind, p_qty: Number(f.qty), p_note: f.note, p_request: req, p_to_shop: f.kind === 'transfer' ? f.to : null });
        setF({ ...f, qty: '', note: '' }); setReq(uuid()); s.reload(true); refresh();
      }}>
        <Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Product"><select className="input" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}>{products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</select></Field>
        <Field label="Quantity"><input className="input" type="number" step="0.001" required value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        {f.kind === 'transfer' && <Field label="To shop"><select className="input" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}><option value="">Choose…</option>{shops.filter((x) => x.id !== shopId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        <Field label="Note / reason"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </Form>}
    </Card>
    <State s={s}>{(d) => <>
      <Card title={`Stock position, ${date}`}><Table rows={d.pos.map((x: any) => ({ Shop: x.shop, Product: x.product, Opening: +x.opening, Received: +x.received, Available: +x.available,
        Sold: +x.sold, 'Prepaid out': +x.prepaid, 'Other out': +x.other, Closing: +x.closing, Alert: +x.closing < 0 ? 'NEGATIVE: check records' : x.low ? 'Low' : '' }))} /></Card>
      <Card title="Stock history"><Table rows={d.hist} /></Card>
    </>}</State>
  </div>;
}
