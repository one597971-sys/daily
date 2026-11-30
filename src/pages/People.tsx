import React, { useState } from 'react';
import { rpc, select, uuid } from '../lib/api';
import { kes, qty, addDays } from '../lib/format';
import { useApp, label } from '../ui/context';
import { Card, Field, Form, State, Table, Modal, Warn, useData } from '../ui/kit';

const customersQ = (shop: string | null) => select('customers', `select=*&order=name${shop ? `&shop_id=eq.${shop}` : ''}`);

export function Customers() {
  const { shopId, shops, date } = useApp();
  const [search, setSearch] = useState(''), [open, setOpen] = useState<any>(null);
  const s = useData(async () => {
    const [list, prepaid] = await Promise.all([customersQ(shopId), rpc<any[]>('prepaid_summary', { p_shop: shopId, p_date: date })]);
    return { list, prepaid };
  }, [shopId, date]);
  const shopName = (id: string) => shops.find((x) => x.id === id)?.name ?? '';
  return <div className="space-y-4">
    <Card title="Customers" actions={shopId && <button className="btn" onClick={() => setOpen({ name: '', phone: '', notes: '' })}>Add customer</button>}>
      {!shopId && <Warn>Choose one shop to add a customer.</Warn>}
      <input className="input mb-3" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
      <State s={s}>{(d) => <Table rows={d.list.filter((c: any) => `${c.name} ${c.phone ?? ''}`.toLowerCase().includes(search.toLowerCase())).map((c: any) => ({
        Name: c.name, Phone: c.phone ?? '', Shop: shopName(c.shop_id), Balance: d.prepaid.filter((p: any) => p.customer_id === c.id).reduce((a: number, p: any) => a + Number(p.balance), 0), _c: c }))}
        action={(r) => <button className="btn-light" onClick={() => setOpen(r._c)}>Open</button>} />}</State>
    </Card>
    {open && <Profile c={open} close={() => setOpen(null)} saved={() => s.reload(true)} />}
  </div>;
}
function Profile({ c, close, saved }: { c: any; close: () => void; saved: () => void }) {
  const { shopId, date, today } = useApp();
  const [f, setF] = useState({ name: c.name, phone: c.phone ?? '', notes: c.notes ?? '' }), [id, setId] = useState<string | null>(c.id ?? null);
  const s = useData(async () => !id ? null : ({
    money: await select('money_in', `select=payment_date,source,amount,reference&customer_id=eq.${id}&voided_at=is.null&order=payment_date.desc`),
    plans: (await rpc<any[]>('prepaid_summary', { p_shop: c.shop_id ?? shopId, p_date: date > today ? date : today })).filter((p) => p.customer_id === id),
  }), [id]);
  return <Modal title={id ? f.name : 'New customer'} onClose={close}>
    <Form submit="Save customer" onSubmit={async () => { setId(await rpc('save_customer', { p_id: id, p_shop: c.shop_id ?? shopId, p_name: f.name, p_phone: f.phone, p_notes: f.notes })); saved(); }}>
      <Field label="Name"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Phone"><input className="input" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    </Form>
    {s.data && <div className="mt-4 space-y-3">
      <h3 className="font-medium">Prepaid plans and schedule</h3>
      <Table empty="No prepaid plans." rows={s.data.plans.map((p: any) => ({ Product: p.product, From: p.start_date, To: p.end_date, 'Per day': +p.qty_per_day, Balance: +p.balance, Status: p.status }))} />
      <h3 className="font-medium">Payment history</h3>
      <Table empty="No payments." rows={s.data.money.map((m: any) => ({ Date: m.payment_date, Source: m.source, Amount: +m.amount, Reference: m.reference ?? '' }))} />
    </div>}
  </Modal>;
}

export function Prepaid() {
  const { shopId, date, today, products, role, refresh } = useApp();
  const blank = { customer: '', product: products[0]?.id ?? '', perDay: '1', start: date, end: addDays(date, 5), receipt: '', amount: '', paid: today, source: 'cash', ref: '' };
  const [f, setF] = useState(blank), [req, setReq] = useState(uuid), [amounts, setAmounts] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const s = useData(async () => {
    const [plans, customers, collections, receipts] = await Promise.all([
      rpc<any[]>('prepaid_summary', { p_shop: shopId, p_date: date }), customersQ(shopId),
      rpc<any[]>('app_report', { p_kind: 'prepaid_collections', p_shop: shopId, p_from: addDays(date, -30), p_to: date }),
      shopId ? select('money_in', `select=id,payment_date,source,amount,reference,note,prepaid_accounts(id)&shop_id=eq.${shopId}&voided_at=is.null&payment_date=gte.${addDays(today, -45)}&order=payment_date.desc&limit=300`) : [],
    ]);
    return { plans, customers, collections, receipts: receipts.filter((r: any) => !r.prepaid_accounts || (Array.isArray(r.prepaid_accounts) && !r.prepaid_accounts.length)) };
  }, [shopId, date]);
  const done = () => { s.reload(true); refresh(); };
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); setErr(''); try { await fn(); done(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const product = products.find((p) => p.id === f.product);
  const days = Math.round((Date.parse(f.end) - Date.parse(f.start)) / 864e5) + 1;
  const cost = product && days > 0 ? days * Number(f.perDay) * product.price : 0;
  return <State s={s}>{(d) => {
    const receipt = d.receipts.find((r: any) => r.id === f.receipt);
    const paid = receipt ? Number(receipt.amount) : Number(f.amount);
    const due = d.plans.filter((p: any) => p.start_date <= date && Number(p.balance) > 0);
    return <div className="space-y-4">
      <Card title={`Daily collection tracker, ${date}`}>
        {err && <div className="notice-bad mb-2">{err}</div>}
        {!due.length && <p className="text-sm text-neutral-500">No collections due.</p>}
        <div className="divide-y divide-neutral-100">{due.map((p: any) => <div key={p.id} className="flex flex-wrap items-center gap-2 py-2">
          <div className="min-w-48 flex-1"><div className="font-medium">{p.customer}</div><div className="text-xs text-neutral-500">{p.shop} · {p.product} · {qty(p.qty_per_day)}/day · {kes(p.balance)} left · {p.status}</div></div>
          {p.today_status ? <span className="text-sm font-medium">{p.today_status === 'collected' ? 'Collected' : 'Missed'}</span> : date <= today && <>
            <input className="input w-24" type="number" step="0.001" min="0.001" aria-label="Quantity" value={amounts[p.id] ?? String(Number(p.qty_per_day))} onChange={(e) => setAmounts({ ...amounts, [p.id]: e.target.value })} />
            <button className="btn" disabled={busy} onClick={() => run(() => rpc('record_collection', { p_account: p.id, p_date: date, p_status: 'collected', p_qty: Number(amounts[p.id] ?? p.qty_per_day) }))}>Collected</button>
            <button className="btn-light" disabled={busy} onClick={() => run(() => rpc('record_collection', { p_account: p.id, p_date: date, p_status: 'missed', p_qty: 0 }))}>Missed</button>
          </>}
        </div>)}</div>
      </Card>
      <Card title="New prepaid plan">
        {!shopId ? <Warn>Choose one shop first.</Warn> : !d.customers.length ? <Warn>Add the customer under Customers first.</Warn> :
          <Form submit="Create plan" onSubmit={async () => {
            await rpc('create_prepaid', { p_shop: shopId, p_customer: f.customer, p_product: f.product, p_qty_per_day: Number(f.perDay), p_start: f.start, p_end: f.end,
              p_money_in: f.receipt || null, p_amount: f.receipt ? null : Number(f.amount), p_payment_date: f.receipt ? null : f.paid, p_source: f.receipt ? null : f.source, p_reference: f.receipt ? null : f.ref, p_request: req });
            setF(blank); setReq(uuid()); done();
          }}>
            <Field label="Customer"><select className="input" required value={f.customer} onChange={set('customer')}><option value="">Choose…</option>{d.customers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="Product"><select className="input" value={f.product} onChange={set('product')}>{products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</select></Field>
            <Field label="Quantity per day"><input className="input" type="number" step="0.001" min="0.001" required value={f.perDay} onChange={set('perDay')} /></Field>
            <Field label="Collect from"><input className="input" type="date" required value={f.start} onChange={set('start')} /></Field>
            <Field label="Collect to"><input className="input" type="date" required min={f.start} value={f.end} onChange={set('end')} /></Field>
            <Field label="Payment"><select className="input" value={f.receipt} onChange={set('receipt')}><option value="">Record a new cash / other payment</option>
              {d.receipts.map((r: any) => <option key={r.id} value={r.id}>Already received: {r.payment_date} {r.source} {kes(r.amount)} {r.reference ?? r.note ?? ''}</option>)}</select></Field>
            {!f.receipt && <>
              <Field label="Amount paid (KES)"><input className="input" type="number" step="0.01" min="0.01" required value={f.amount} onChange={set('amount')} /></Field>
              <Field label="Payment date"><input className="input" type="date" required max={today} value={f.paid} onChange={set('paid')} /></Field>
              <Field label="Payment source"><select className="input" value={f.source} onChange={set('source')}><option value="cash">Cash</option><option value="other">Other</option></select></Field>
              <Field label="Reference"><input className="input" value={f.ref} onChange={set('ref')} /></Field>
            </>}
            <div className="sm:col-span-2 text-sm">Schedule: {days > 0 ? days : 0} days, value {kes(cost)}{paid > 0 && Math.abs(paid - cost) > 0.01 && <Warn>Paid {kes(paid)} differs from schedule value by {kes(paid - cost)}. The balance follows the amount paid.</Warn>}
              <p className="text-xs text-neutral-500">TENDE PAY payment? Select it under “Already received” so it is not counted twice.</p></div>
          </Form>}
      </Card>
      <Card title="Prepaid accounts"><Table rows={d.plans.map((p: any) => ({ Customer: p.customer, Shop: p.shop, Product: p.product, 'Paid on': p.payment_date, 'Amount paid': +p.amount_paid, From: p.start_date, To: p.end_date, Balance: +p.balance, Status: p.status }))} /></Card>
      <Card title="Collections, last 30 days"><Table rows={d.collections} action={role === 'attendant' ? undefined : (r) => r.Status === 'Active' &&
        <button className="btn-light" onClick={() => { const why = prompt('Cancel this collection record? Reason:'); if (why) run(() => rpc('void_collection', { p_id: r._id, p_reason: why })); }}>Cancel</button>} /></Card>
    </div>;
  }}</State>;
}
