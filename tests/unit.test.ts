import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, analyse } from '../src/lib/reportParser.ts';
import { handle } from '../supabase/functions/tendepay-webhook/handler.ts';
import { parseMessage, paybillTime } from '../supabase/functions/tendepay-webhook/parser.ts';
import { sample, products } from './sample.ts';

test('sample report', () => {
  const r = parseReport(sample), a = analyse(r, products);
  assert.equal(r.shop, 'Karura Shop');
  assert.equal(r.grandTotal, 4885); assert.equal(r.cashDeposit, 2000); assert.equal(r.cashBalance, 100);
  const by = Object.fromEntries(a.lines.map((l) => [l.product, l]));
  assert.equal(a.lines.length, 6);
  assert.equal(by['Fresh milk 1L'].sold, 45);
  assert.equal(by['Fresh milk 1L'].prepaid, 5);
  assert.ok(!('ownUse' in by['Fresh milk 1L']));
  assert.equal(by['Fresh milk 1L'].received, 40);
  assert.equal(by['Fresh milk 1L'].available, 60);
  assert.equal(a.computedTotal, 4885);
  assert.ok(by['Yoghurt 500ml'].warnings.some((w) => w.includes('should be 16')));
  assert.ok(by['Yoghurt 250ml'].warnings.some((w) => w.includes('should be 38')));
  assert.equal(by['Yoghurt 300ml'].warnings.length, 0);
  assert.ok(a.warnings.some((w) => w.includes('received list says 55')));
});
test('figures on separate lines', () => {
  const r = parseReport('Kiamumbi\n12/11/2026\nMala 500ml\nopening 8\nsales 3\nbalance 5\ntotal 180');
  assert.deepEqual([r.shop, r.date], ['Kiamumbi Shop', '2026-11-12']);
  assert.deepEqual(r.rows[0], { product: 'Mala 500ml', opening: 8, sales: 3, balance: 5, value: 180 });
});

const secret = 'x'.repeat(32);
// SYNTHETIC rule for tests only. This is NOT the TENDE PAY format.
const rules = [{ name: 'test', pattern: /^TEST-PAY (?<reference>\w+) KES (?<amount>[\d,.]+)$/ }];
const req = (body: unknown, key = secret) => new Request('http://x', { method: 'POST', headers: { 'x-alma-secret': key }, body: JSON.stringify(body) });
const body = { source: 'tendepay', message: 'TEST-PAY AB1 KES 100', account_number: '19460', device_id: 'D1' };

test('webhook: secret, validation, acknowledgement', async () => {
  const calls: any[] = [];
  const deps = { secret, rules, rpc: async (_: string, a: any) => { calls.push(a.p); return a.p.status === 'accepted' ? { ok: true, duplicate: false } : { ok: false, error: a.p.error }; } };
  assert.equal((await handle(req(body, 'wrong'), deps)).status, 401);
  assert.equal((await handle(req({ source: 'tendepay' }), deps)).status, 400);
  assert.deepEqual(await (await handle(req(body), deps)).json(), { ok: true, duplicate: false });
  assert.equal((await handle(req({ ...body, amount: 999 }), deps)).status, 422);
  assert.equal((await handle(req({ ...body, message: 'You have SENT KES 100' }), deps)).status, 422);
  assert.equal(calls[0].amount, 100);
  assert.equal((await handle(req(body), { ...deps, rpc: async () => { throw new Error('db down'); } })).status, 500);
});
// Same wording as the owner's sample, with a made-up name and reference
const sms = 'KES 80 sent to your TENDE PAYBILL (19460) from TESTNAME on 30th Nov at 10:26 AM (M-PESA Reference TEST123456)';
test('paybill message', () => {
  const now = new Date('2026-11-30T08:00:00Z');
  assert.deepEqual(parseMessage(sms, undefined, now).parsed, { reference: 'TEST123456', amount: 80, customer: 'TESTNAME', account: '19460', datetime: '2026-11-30T10:26:00+03:00' });
  assert.equal(parseMessage(sms.replace('KES 80', 'KES 1,250.50'), undefined, now).parsed?.amount, 1250.5);
  assert.equal(paybillTime('31st Dec at 12:05 AM', new Date('2027-01-01T06:00:00Z')), '2026-12-31T00:05:00+03:00');
  for (const bad of ['KES 80 sent from your TENDE PAYBILL (19460) to X', 'Reversed: ' + sms, sms + ' has been reversed', sms.replace('30th Nov', '31st Nov')])
    assert.equal(parseMessage(bad, undefined, now).status, 'rejected', bad);
});
