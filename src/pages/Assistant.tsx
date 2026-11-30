import React, { useState } from 'react';
import { rpc, invoke } from '../lib/api';
import { kes, qty } from '../lib/format';
import { parseReport, analyse, type RawReport } from '../lib/reportParser';
import { useApp } from '../ui/context';
import { Card, Field, Table, Warn, useData } from '../ui/kit';

const COLS = [['opening', 'Opening'], ['received', 'Received'], ['sold', 'Sold (paid)'], ['prepaid', 'Prepaid'], ['balance', 'Counted balance']] as const;

export default function Assistant() {
  const { shops, shopId, date, today, products, role, refresh, go } = useApp();
  const [text, setText] = useState(''), [raw, setRaw] = useState<RawReport | null>(null), [shop, setShop] = useState(''), [day, setDay] = useState(date);
  const [edits, setEdits] = useState<Record<string, string>>({}), [adjust, setAdjust] = useState(false), [extra, setExtra] = useState(false);
  const [msg, setMsg] = useState<[boolean, string] | null>(null), [busy, setBusy] = useState(false);
  const existing = useData(async () => (!raw || !shop ? [] : rpc<any[]>('stock_position', { p_shop: shop, p_date: day })), [raw, shop, day]);
  if (role === 'attendant') return <Card><Warn>Only managers and admins can import reports.</Warn></Card>;
  const open = (r: RawReport) => { setRaw(r); setEdits({}); setExtra(false); setMsg(null); setShop(shops.find((s) => s.name === r.shop)?.id ?? shopId ?? ''); setDay(r.date ?? date); };
  const a = raw && analyse(raw, products);
  const value = (l: any, k: string) => edits[l.productId + k] ?? (l[k] == null ? '' : String(l[k]));
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const total = a?.lines.reduce((s, l) => s + (Number(value(l, 'sold')) || 0) * l.price, 0) ?? 0;
  const save = async () => {
    if (busy || !a || !raw) return;
    setBusy(true); setMsg(null);
    try {
      const lines = a.lines.map((l) => ({ product_id: l.productId, opening: num(value(l, 'opening')), received: num(value(l, 'received')), sold: num(value(l, 'sold')), prepaid: num(value(l, 'prepaid')), counted_balance: num(value(l, 'balance')) }));
      await rpc('import_report', { p_shop: shop, p_date: day, p_raw: text, p_parsed: { raw, lines }, p_lines: lines, p_confirm_additional: extra, p_adjust_to_count: adjust });
      setMsg([true, 'Report imported.']); setRaw(null); setText(''); refresh();
    } catch (e) { setMsg([false, (e as Error).message]); } finally { setBusy(false); }
  };
  const overlap = msg?.[1].startsWith('ALREADY_RECORDED');
  return <div className="space-y-4">
    <Card title="Paste a stock or daily sales report">
      <textarea className="input min-h-56 font-mono" value={text} onChange={(e) => { setText(e.target.value); setRaw(null); }} placeholder={'Karura report:\nFresh milk opening 20\nReceived 40\nSales 50\n…'} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn" disabled={!text.trim()} onClick={() => open(parseReport(text))}>Read report</button>
        <button className="btn-light" disabled={!text.trim() || busy} onClick={async () => {
          setBusy(true); setMsg(null);
          try { open(await invoke<RawReport>('parse-report', { text })); } catch (e) { setMsg([false, (e as Error).message]); } finally { setBusy(false); }
        }}>Read with AI</button>
      </div>
      {msg && !raw && <div className={`mt-2 ${msg[0] ? 'notice-ok' : 'notice-bad'}`}>{msg[1]}</div>}
      <p className="mt-2 text-xs text-neutral-500">Nothing is saved until you review and confirm. A product with no stock history takes its opening stock from the report.</p>
    </Card>
    {a && <Card title="Review before saving">
      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <Field label="Shop"><select className="input" value={shop} onChange={(e) => setShop(e.target.value)}><option value="">Choose…</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Report date"><input className="input" type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      </div>
      <div className="mb-3 space-y-2">{a.warnings.map((w) => <Warn key={w}>{w}</Warn>)}{!a.lines.length && <Warn>No products were recognised.</Warn>}</div>
      <div className="space-y-3">{a.lines.map((l) => {
        const sys = existing.data?.find((x: any) => x.product_id === l.productId);
        return <div key={l.productId} className="rounded-lg border border-neutral-200 p-3">
          <div className="flex justify-between font-medium"><span>{l.product}</span><span>{kes((Number(value(l, 'sold')) || 0) * l.price)}</span></div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">{COLS.map(([k, n]) => <Field key={k} label={n}>
            <input className="input" type="number" min="0" step="0.001" value={value(l, k)} onChange={(e) => setEdits({ ...edits, [l.productId + k]: e.target.value })} /></Field>)}</div>
          {sys && <p className="mt-1 text-xs text-neutral-500">In system for {day}: opening {qty(sys.opening)}, received {qty(sys.received)}, sold {qty(sys.sold)}, closing {qty(sys.closing)}{l.opening != null && Number(sys.opening) !== l.opening ? ` · report opening ${qty(l.opening)} differs` : ''}</p>}
          <div className="mt-2 space-y-1">{l.warnings.map((w) => <Warn key={w}>{w}</Warn>)}</div>
        </div>;
      })}</div>
      <p className="mt-3 font-semibold">Paid sales to record: {kes(total)} <span className="text-sm font-normal text-neutral-500">(paid-in-advance litres leave stock but are not counted as sales)</span></p>
      <label className="mt-2 flex gap-2 text-sm"><input type="checkbox" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} />Adjust system stock to the counted balances (logged as an adjustment)</label>
      {(overlap || extra) && <label className="mt-2 flex gap-2 text-sm text-red-700"><input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} />I checked History: these are additional records, not the same sales or delivery again</label>}
      {msg && <div className={`mt-2 ${msg[0] ? 'notice-ok' : 'notice-bad'}`}>{msg[1].replace('ALREADY_RECORDED: ', 'Already recorded: ')}</div>}
      <div className="mt-3 flex gap-2"><button className="btn" disabled={busy || !shop || !a.lines.length} onClick={save}>{busy ? 'Saving…' : 'Confirm and save'}</button><button className="btn-light" onClick={() => go('history')}>View history</button></div>
    </Card>}
  </div>;
}
