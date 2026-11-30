# ALMA Daily Sales Assistant

Shop management and daily reconciliation for Karura Shop (TENDE PAY 19460) and Kiamumbi Shop (19461).
React + TypeScript + Tailwind frontend (static), Supabase (PostgreSQL, Auth, RLS, Edge Functions) backend.

**Status: no live backend has been created or deployed.** Follow the steps below.

## 1. Create the Supabase project
1. Create a project at supabase.com (pick a nearby region).
2. SQL Editor: run, in order, `supabase/migrations/0001_schema.sql`, `0002_logic.sql`, `0003_reads_security.sql`.
   (Or `supabase link --project-ref REF && supabase db push`.) The first file also seeds the two shops and six products.
3. Authentication → Sign In / Providers: **turn off "Allow new users to sign up"**.
4. Authentication → Users → Add user (your email and password, auto-confirm).
5. Make yourself administrator (SQL Editor):
   ```sql
   update user_profiles set role='admin', active=true where email='you@example.com';
   ```
   Later users: add them in Authentication, then approve them in the app under Settings.

## 2. Edge Functions
```bash
supabase login
supabase link --project-ref YOUR_REF
supabase secrets set TENDEPAY_WEBHOOK_SECRET="$(openssl rand -hex 32)"   # copy the value into the phone
supabase functions deploy tendepay-webhook --no-verify-jwt
supabase functions deploy parse-report
# optional "Read with AI" button (paid Anthropic API key):
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...      # optional: ALMA_AI_MODEL
```
If you do not keep the value printed by `openssl`, set a new one; secrets cannot be read back.

## 3. Host the frontend
| Variable | Where | Public? |
|---|---|---|
| `SUPABASE_URL` | build (Vercel / GitHub) | yes |
| `SUPABASE_ANON_KEY` (anon or publishable) | build | yes (protected by RLS) |
| `TENDEPAY_WEBHOOK_SECRET` | Supabase secrets + the phone | **no** |
| `ANTHROPIC_API_KEY`, `ALMA_AI_MODEL` | Supabase secrets | **no** |
| service-role key | supplied to functions by Supabase | **never copy anywhere** |

- **Vercel** (project `daily`): add the two build variables under Settings → Environment Variables, push to `main`.
  `vercel.json` already sets the build command and output folder.
- **GitHub Pages**: see `.github/workflows/pages.yml` (run manually).
- Without the variables the app shows a connection screen where URL and anon key can be typed per device.

Install on Android: open the site in Chrome → menu → Add to Home screen / Install app.

## 4. First day of use
1. Stock Management → "Opening stock (once)" per product per shop (or import a first report that states opening figures).
2. Record sales, cash, stock received. Add customers and prepaid plans.
3. Connect the phone: `docs/MACRODROID.md`.

## Rules the system applies
- P&L = Money In (by payment date) − Sales (by sales date). Not net profit.
- Advance payments count as Money In once, on the payment date. On the collection date the litres leave stock but are deducted from that day's sales (Sales = total issued − paid in advance).
- Prices are copied onto each sale. A prepaid plan keeps the price from the day it was created.
- Records are cancelled or reversed, not deleted, and changes are written to the audit log.
- Browsers have read-only table access; all writes go through checked database functions.
- Closing = opening + received/transfers in − sales − paid in advance − transfers out − wastage − own use ± corrections.

| Role | Can |
|---|---|
| attendant | sales, cash, receive/opening stock, customers, prepaid (assigned shops) |
| manager | plus corrections, cancellations, transfers, wastage, report import |
| admin | everything, all shops, prices, users, cancel TENDE PAY receipts, audit log |

## Testing
```bash
npm install
npm test          # report reader and webhook logic
npm run test:db   # calculations, duplicates, security; needs local PostgreSQL 16 (PGBIN=... if elsewhere). Never run against production.
npm run build
```
Before going live, on a separate test Supabase project: record the three P&L examples; submit a form twice; sign in as an attendant of one shop and confirm the other shop is invisible.

## Synchronisation, offline use and backups
Devices share one database; screens refresh every 30 seconds and when reopened. Data entry **needs internet** (only the app shell is cached; the phone's TENDE PAY queue is separate).
Check which automatic backups your Supabase plan includes, and take your own regularly: `supabase db dump --data-only -f backup.sql`.

## Layout
`supabase/migrations` database · `supabase/functions` webhook and AI reader · `src/pages` screens · `src/lib` API, report reader, exports · `src/ui` shared components · `scripts` build · `tests`.

## Not finished
- TENDE PAY: the reader is built from one incoming paybill sample. Confirm it against more real messages. The importable macro is not made yet.
- Charts are lightweight built-in bars (not Recharts); icons are Lucide via `react-icons`; Supabase is called directly over HTTPS (no supabase-js).
- No lock file yet: run `npm install` once and commit `package-lock.json`.
- Expenses and net profit are intentionally not included.
