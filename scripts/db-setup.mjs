// TEMPORARY one-time database setup, run during a Vercel production build. Removed afterwards.
// Never prints connection details or user emails.
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

const log = (...a) => console.log('[db-setup]', ...a);
const raw = process.env.POSTGRES_URL_NON_POOLING;
if (process.env.VERCEL_ENV !== 'production') { log('skipped: not a production build'); process.exit(0); }
if (!raw) { log('FAILED: database connection variable is not available to the build'); process.exit(1); }

let client;
try {
  const url = new URL(raw);
  url.search = ''; // TLS is configured below, with full certificate verification
  client = new pg.Client({ connectionString: url.toString(), ssl: { ca: await readFile('scripts/supabase-ca.pem', 'utf8'), rejectUnauthorized: true }, connectionTimeoutMillis: 20000 });
  await client.connect();
  await client.query('begin');
  await client.query('select pg_advisory_xact_lock(424242)');
  const exists = (await client.query("select to_regclass('public.shops') is not null as x")).rows[0].x;
  if (exists) log('tables already exist: schema not changed');
  else {
    for (const f of (await readdir('supabase/migrations')).sort()) { log('applying', f); await client.query(await readFile('supabase/migrations/' + f, 'utf8')); }
    await client.query("notify pgrst, 'reload schema'");
  }
  await client.query('insert into user_profiles (id, email) select id, email from auth.users on conflict (id) do nothing');
  await client.query(`update user_profiles set role='admin', active=true
    where (select count(*) from auth.users) = 1 and not exists (select 1 from user_profiles where role='admin' and active)`);
  const r = (await client.query(`select (select count(*) from shops) shops, (select count(*) from products) products,
    (select count(*) from auth.users) logins, (select count(*) from user_profiles where role='admin' and active) admins`)).rows[0];
  await client.query('commit');
  log('DONE', JSON.stringify(r));
} catch (e) {
  log('FAILED, nothing was changed:', e.code ?? '', e.message);
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
}
