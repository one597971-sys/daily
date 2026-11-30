export interface RawRow { product: string; opening?: number | null; received?: number | null; available?: number | null; prepaid?: number | null;
  sales?: number | null; balance?: number | null; value?: number | null }
export interface RawReport { shop?: string | null; date?: string | null; rows: RawRow[]; cashDeposit?: number | null; cashBalance?: number | null; grandTotal?: number | null; notes?: string[] }
export interface Product { id: string; name: string; size: string; price: number }
export interface Line extends RawRow { productId: string; price: number; sold: number; warnings: string[] }

export function productKey(s: string): string | null {
  const t = s.toLowerCase();
  const name = /yogh?urt|youghurt/.test(t) ? 'Yoghurt' : /\bmala\b/.test(t) ? 'Mala' : /milk/.test(t) ? 'Fresh milk' : null;
  if (!name) return null;
  if (name === 'Fresh milk') return 'Fresh milk 1L';
  const size = t.match(/(\d{3})\s*ml/)?.[1];
  return size ? `${name} ${size}ml` : null;
}

const FIELDS: [RegExp, keyof RawRow | 'total' | 'totalSales'][] = [
  [/paid\s*(in)?\s*advance|prepaid/, 'prepaid'], [/total\s*sales/, 'totalSales'],
  [/opening/, 'opening'], [/received/, 'received'], [/balance|closing/, 'balance'], [/sales|sold/, 'sales'], [/total/, 'total'],
];

export function parseReport(text: string): RawReport {
  const out: RawReport = { rows: [], notes: [] };
  const rows = new Map<string, RawRow>();
  const get = (p: string) => rows.get(p) ?? rows.set(p, { product: p }).get(p)!;
  const listReceived = new Map<string, number>();
  let current: string | null = null, receivedList = false, cashSeen = false;

  const iso = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/), dmy = text.match(/\b(\d{1,2})[\/.](\d{1,2})[\/.](20\d\d)\b/);
  if (iso) out.date = iso[0];
  else if (dmy) out.date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim().toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\*/g, '');
    if (!line || /\btea\b/.test(line)) continue; // morning tea is not tracked
    const shop = line.match(/karura|kiamumbi/)?.[0];
    if (shop) {
      const name = shop === 'karura' ? 'Karura Shop' : 'Kiamumbi Shop';
      if (out.shop && out.shop !== name) out.notes!.push('The text mentions more than one shop. Import one shop at a time.');
      out.shop = name; receivedList = /received/.test(line); current = null;
      continue;
    }
    if (/^(stock\s+)?received\s*:?$/.test(line)) { receivedList = true; current = null; continue; }
    line = line.replace(/\b20\d\d-\d\d-\d\d\b|\b\d{1,2}[\/.]\d{1,2}[\/.]20\d\d\b/g, '').trim();
    if (/cash\s*(deposit|banked)/.test(line)) { out.cashDeposit = last(line); cashSeen = true; continue; }
    if (/cash\s*(balance|at hand|in hand)/.test(line)) { out.cashBalance = last(line); cashSeen = true; continue; }

    const p = productKey(line);
    if (p) { current = p; line = line.replace(/fresh\s*milk|milk|yogh?urt|youghurt|mala|\d{3}\s*ml|\b1\s*(l|ltr|litre)s?\b/g, ' ').trim(); }
    const value = last(line);
    const field = FIELDS.find(([re]) => re.test(line))?.[1];
    if (value == null) continue;
    if (field === 'totalSales' && (cashSeen || !current || get(current).value != null)) { out.grandTotal = value; continue; }
    if (!current) continue;
    if (!field) {
      if (receivedList && p) listReceived.set(p, (listReceived.get(p) ?? 0) + value);
      else out.notes!.push(`Line not understood: "${rawLine.trim()}"`);
      continue;
    }
    receivedList = false;
    const row = get(current);
    if (field === 'totalSales') row.value = value;
    else if (field === 'total') { if (row.sales == null && row.balance == null) row.available = value; else row.value = value; }
    else (row as any)[field] = value;
  }
  for (const [p, qty] of listReceived) {
    const row = get(p);
    const inReport = row.opening != null || row.sales != null;
    if (!inReport) row.received = qty;
    else if (row.received == null) out.notes!.push(`${p}: the received list says ${qty} but its report block has no "Received". Not added; enter it under Received if it belongs to this day.`);
    else if (row.received !== qty) out.notes!.push(`${p}: the received list says ${qty} but the report says ${row.received}. Using ${row.received}; check which is right.`);
  }
  out.rows = [...rows.values()];
  return out;
}
function last(s: string): number | null { const m = s.match(/-?\d+(\.\d+)?/g); return m ? Number(m[m.length - 1]) : null; }

const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
const fmt = (n: number) => Number(n.toFixed(3)).toString();

export function analyse(r: RawReport, products: Product[]): { lines: Line[]; warnings: string[]; computedTotal: number } {
  const warnings = [...(r.notes ?? [])], lines: Line[] = [];
  let computedTotal = 0, hasValue = false;
  for (const row of r.rows) {
    const p = products.find((x) => `${x.name} ${x.size}`.toLowerCase() === row.product.toLowerCase());
    if (!p) { warnings.push(`Unknown product "${row.product}"`); continue; }
    const w: string[] = [];
    const sales = row.sales ?? 0, prepaid = row.prepaid ?? 0, value = row.value;
    // "Sales" is the total issued, including paid in advance. The day's sales are what remains.
    let sold = sales - prepaid, issued = sales;
    if (prepaid > 0) {
      if (value != null && !near(sold * p.price, value) && near(sales * p.price, value)) {
        sold = sales; issued = sales + prepaid;
        w.push('The written value suggests Sales does NOT include the paid-in-advance quantity. Check the Sold figure.');
      } else w.push(`Total issued ${fmt(sales)} − paid in advance ${fmt(prepaid)} = ${fmt(sold)} sold.`);
    }
    if (sold < 0) { w.push('Paid in advance is more than total issued. Check both figures.'); sold = 0; }
    if (value != null) { hasValue = true; if (!near(sold * p.price, value)) w.push(`Value written ${fmt(value)}, but ${fmt(sold)} × ${p.price} = ${fmt(sold * p.price)}.`); }
    if (row.available != null && row.opening != null && !near(row.opening + (row.received ?? 0), row.available))
      w.push(`Opening + received = ${fmt(row.opening + (row.received ?? 0))}, report total says ${fmt(row.available)}.`);
    if (row.opening != null && row.balance != null) {
      const expect = row.opening + (row.received ?? 0) - issued;
      if (!near(expect, row.balance)) w.push(`Balance should be ${fmt(expect)} but report says ${fmt(row.balance)} (difference ${fmt(row.balance - expect)}).`);
    }
    computedTotal += value ?? sold * p.price;
    lines.push({ ...row, productId: p.id, price: p.price, sold: Number(sold.toFixed(3)), warnings: w });
  }
  if (r.grandTotal != null && hasValue && !near(computedTotal, r.grandTotal)) warnings.push(`Product values add to ${fmt(computedTotal)}, report total says ${fmt(r.grandTotal)}.`);
  if (r.cashDeposit != null) warnings.push(`Cash deposit ${fmt(r.cashDeposit)}: not added here. Money In comes from the TENDE paybill message, so it is counted once.`);
  if (!r.shop) warnings.push('Shop not written in the report. Choose it below.');
  if (!r.date) warnings.push('Date not written in the report. Check the date below.');
  return { lines, warnings, computedTotal };
}
