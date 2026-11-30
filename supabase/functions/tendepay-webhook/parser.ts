// TENDE PAY message rules. Based on ONE real incoming sample supplied by the owner:
//   KES <amount> sent to your TENDE PAYBILL (<account>) from <name> on <30th Nov> at <10:26 AM> (M-PESA Reference <code>)
// Anything that does not match exactly is stored as rejected and never counted.
export interface Rule {
  name: string;
  /** Must match ONLY successful INCOMING payments. Named groups: reference, amount; optional: customer, account, datetime */
  pattern: RegExp;
  toIso?: (text: string, now: Date) => string | undefined;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "30th Nov at 10:26 AM" (Nairobi). The message has no year: use the latest such date that is not in the future. */
export function paybillTime(text: string, now: Date): string | undefined {
  const m = /^(\d{1,2})(?:st|nd|rd|th) ([a-z]{3})[a-z]* at (\d{1,2}):(\d{2}) ([ap])m$/i.exec(text);
  if (!m) return;
  const day = +m[1], month = MONTHS.indexOf(m[2].toLowerCase()), hour = (+m[3] % 12) + (m[5].toLowerCase() === 'p' ? 12 : 0), min = +m[4];
  if (month < 0 || +m[3] < 1 || +m[3] > 12 || min > 59) return;
  for (let year = now.getUTCFullYear() + 1; year >= now.getUTCFullYear() - 1; year--) {
    const utc = new Date(Date.UTC(year, month, day, hour - 3, min));
    if (new Date(Date.UTC(year, month, day)).getUTCDate() !== day || utc.getTime() > now.getTime() + 864e5) continue;
    const p = (n: number) => String(n).padStart(2, '0');
    return `${year}-${p(month + 1)}-${p(day)}T${p(hour)}:${p(min)}:00+03:00`;
  }
}
export const RULES: Rule[] = [{
  name: 'paybill-incoming',
  pattern: /^KES ?(?<amount>\d[\d,]*(?:\.\d{1,2})?) sent to your TENDE PAYBILL \((?<account>\d+)\) from (?<customer>.{1,80}?) on (?<datetime>\d{1,2}(?:st|nd|rd|th) [A-Za-z]{3,9} at \d{1,2}:\d{2} [AP]M) \(M-PESA Reference (?<reference>[A-Z0-9]{8,14})\)\.?$/i,
  toIso: paybillTime,
}];

export interface Parsed { reference: string; amount: number; customer?: string; account?: string; datetime?: string }
export function parseMessage(message: string, rules: Rule[] = RULES, now = new Date()): { parsed?: Parsed; status: 'accepted' | 'held' | 'rejected'; error?: string } {
  if (!rules.length) return { status: 'held', error: 'TENDE PAY message format not configured yet; message stored for review' };
  for (const r of rules) {
    const g = r.pattern.exec(message.replace(/\s+/g, ' ').trim())?.groups;
    if (!g) continue;
    const amount = Number(g.amount?.replace(/,/g, ''));
    const datetime = g.datetime && r.toIso ? r.toIso(g.datetime, now) : undefined;
    if (!g.reference || !(amount > 0) || (g.datetime && !datetime)) break;
    return { status: 'accepted', parsed: { reference: g.reference, amount, customer: g.customer?.trim(), account: g.account,
      datetime } };
  }
  return { status: 'rejected', error: 'Not a recognised successful incoming TENDE PAY payment' };
}
