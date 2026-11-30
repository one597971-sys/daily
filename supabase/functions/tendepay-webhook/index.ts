import { handle } from './handler.ts';
declare const Deno: any;
const url = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); // provided by Supabase; never leaves the server

Deno.serve((req: Request) => handle(req, {
  secret: Deno.env.get('TENDEPAY_WEBHOOK_SECRET') ?? '',
  rpc: async (fn, args) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(await r.text());
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  },
}));
