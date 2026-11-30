import React, { useState } from 'react';
import { rpc, select, uuid } from '../lib/api';
import { kes, when } from '../lib/format';
import { useApp } from '../ui/context';
import { Card, Stat, Field, Form, State, Table, Warn, useData } from '../ui/kit';

const active = (rows: any[], source?: string) => rows.filter((r) => r.Status === 'Active' && (!source || r.Source === source));
const sum = (rows: any[]) => rows.reduce((a, r) => a + r.Amount, 0);

export function Money() {
  const { shopId, date, role, refresh } = useApp();
  const [f, setF] = useState({ source: 'cash', amount: '', ref: '', note: '' }), [req, setReq] = useState(uuid);
  const s = useData(() => rpc<any[]>('app_report', { p_kind: 'money_in', p_shop: shopId, p_from: date, p_to: date }), [shopId, date]);
  const input = (k: keyof typeof f, props: object) => <input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} />;
  return <div className="space-y-4">
    <State s={s}>{(rows) => <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Stat label="Total Money In" value={kes(sum(active(rows)))} />
      <Stat label="TENDE PAY" value={kes(sum(active(rows, 'tendepay')))} />
      <Stat label="Manual cash" value={kes(sum(active(rows, 'cash')))} />
      <Stat label="Other" value={kes(sum(active(rows, 'other')))} />
      <Stat label="Transactions" value={active(rows).length} />
    </div>}</State>
    <Card title="Record money received">
      {!shopId ? <Warn>Choose one shop at the top to record money.</Warn> : <Form submit="Save receipt" onSubmit={async () => {
        await rpc('record_money', { p_shop: shopId, p_date: date, p_source: f.source, p_amount: Number(f.amount), p_reference: f.ref, p_note: f.note, p_request: req });
        setF({ ...f, amount: '', ref: '', note: '' }); setReq(uuid()); s.reload(true); refresh();
      }}>
        <Field label="Source"><select className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="cash">Cash</option><option value="other">Other</option></select></Field>
        <Field label={`Amount (KES), received ${date}`}>{input('amount', { type: 'number', min: '0.01', step: '0.01', required: true })}</Field>
        <Field label="Reference (optional, must be unique)">{input('ref', {})}</Field>
        <Field label="Note">{input('note', {})}</Field>
      </Form>}
      <p className="mt-2 text-xs text-neutral-500">TENDE paybill payments arrive automatically. Cash you deposit to the paybill is counted from that message: do NOT also enter it here.</p>
    </Card>
    <Card title="Receipts"><State s={s}>{(rows) => <Table rows={rows} action={role === 'attendant' ? undefined : (r) =>
      r.Status === 'Active' && (role === 'admin' || r.Source !== 'tendepay') && <button className="btn-light" onClick={async () => {
        const why = prompt(`Cancel this ${kes(r.Amount)} receipt? Enter the reason:`);
        if (!why) return;
        try { await rpc('void_money', { p_id: r._id, p_reason: why }); s.reload(true); refresh(); } catch (e) { alert((e as Error).message); }
      }}>Cancel</button>} />}</State></Card>
  </div>;
}

export function Transactions() {
  const { shopId, date, role } = useApp();
  const filter = shopId ? `&shop_id=eq.${shopId}` : '';
  const s = useData(async () => {
    const [tx, devices, uploads] = await Promise.all([
      rpc<any[]>('app_report', { p_kind: 'tendepay', p_shop: shopId, p_from: date, p_to: date }),
      role === 'attendant' ? [] : select('devices', 'select=*&order=device_code'),
      role === 'attendant' ? [] : select('webhook_uploads', `select=*&status=in.(held,rejected)&order=last_received.desc&limit=100${filter}`),
    ]);
    return { tx, devices, uploads };
  }, [shopId, date, role]);
  const t = (x?: string) => (x ? when(x) : 'Never');
  return <State s={s}>{(d) => <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3"><Stat label={`TENDE PAY received ${date}`} value={kes(d.tx.filter((r: any) => r.Status === 'Counted').reduce((a: number, r: any) => a + r.Amount, 0))} />
      <Stat label="Held or rejected messages" value={d.uploads.length} tone={d.uploads.length ? -1 : 0} /></div>
    <Card title="TENDE PAY transactions"><Table rows={d.tx} /></Card>
    {role !== 'attendant' && <>
      <Card title="Connected devices"><Table empty="No phone has connected yet. See docs/MACRODROID.md." rows={d.devices.map((x: any) => ({
        Device: x.device_code, 'Last contact': t(x.last_seen), 'Last successful sync': t(x.last_success), 'Pending on phone': x.pending_count, 'Failed on phone': x.failed_count }))} /></Card>
      <Card title="Messages not counted"><Table empty="None." rows={d.uploads.map((x: any) => ({ Received: t(x.last_received), Status: x.status, Reason: x.error, Attempts: x.attempts, Message: x.message }))} /></Card>
    </>}
  </div>}</State>;
}
