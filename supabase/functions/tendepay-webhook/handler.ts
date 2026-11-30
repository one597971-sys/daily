import { parseMessage, type Rule } from './parser.ts';
export interface Deps { secret: string; rpc: (fn: string, args: unknown) => Promise<any>; rules?: Rule[] }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, error: string) => reply(status, { ok: false, error });

function safeEqual(a: string, b: string) {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return d === 0;
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return fail(405, 'Use POST');
  if (!deps.secret || deps.secret.length < 24) return fail(500, 'Server webhook secret is not configured');
  if (!safeEqual(req.headers.get('x-alma-secret') ?? '', deps.secret)) return fail(401, 'Unauthorised');
  let b: any;
  try { const t = await req.text(); if (t.length > 8000) return fail(413, 'Payload too large'); b = JSON.parse(t); }
  catch { return fail(400, 'Body is not valid JSON'); }
  const device = String(b?.device_id ?? '').trim();
  if (!device) return fail(400, 'device_id is required');
  try {
    if (b.type === 'heartbeat') {
      await deps.rpc('device_heartbeat', { p_code: device, p_pending: Number(b.pending) || 0, p_failed: Number(b.failed) || 0 });
      return reply(200, { ok: true });
    }
    if (b.source !== 'tendepay' || typeof b.message !== 'string' || !b.message.trim()) return fail(400, 'source "tendepay" and message are required');
    const r = parseMessage(b.message, deps.rules);
    const p = r.parsed;
    let status = r.status, error = r.error;
    // Values sent by the phone are only cross-checks; they can never override the message itself.
    const account = p?.account ?? String(b.account_number ?? '');
    if (p) {
      const bad = (m: string) => { status = 'rejected'; error = m; };
      if (b.amount != null && b.amount !== '' && Number(b.amount) !== p.amount) bad('Amount does not match the message');
      if (b.reference && String(b.reference).toUpperCase() !== p.reference.toUpperCase()) bad('Reference does not match the message');
      if (p.account && b.account_number && String(b.account_number) !== p.account) bad('Account number does not match the message');
    }
    const result = await deps.rpc('ingest_tendepay', { p: {
      status, error, device_id: device, message: b.message, account_number: account, reference: p?.reference, amount: p?.amount,
      customer_name: p?.customer ?? b.customer_name ?? null, payment_datetime: p?.datetime ?? b.payment_datetime ?? null } });
    return reply(result.ok ? 200 : 422, result);
  } catch (e) {
    console.error(e);
    return fail(500, 'Could not process the message. Keep it queued and retry');
  }
}
