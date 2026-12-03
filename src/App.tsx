import React, { useCallback, useEffect, useState } from 'react';
import { LuLayoutDashboard, LuShoppingCart, LuWallet, LuArrowLeftRight, LuPackage, LuUsers, LuMilk, LuTrendingUp, LuHistory, LuDownload, LuSparkles, LuSettings, LuMenu, LuX, LuLogOut, LuRefreshCw } from 'react-icons/lu';
import { rpc, getConfig, setConfig, getEmail, signIn, signUp, signOut, requestReset, takeRecovery, setNewPassword, clearConfig, builtIn } from './lib/api';
import { Ctx, type App as AppState } from './ui/context';
import { Field, Form } from './ui/kit';
import Dashboard from './pages/Dashboard';
import Sales from './pages/Sales';
import { Money, Transactions } from './pages/Money';
import Stock from './pages/Stock';
import { Customers, Prepaid } from './pages/People';
import { Pnl, History, Exports } from './pages/Reports';
import Assistant from './pages/Assistant';
import Settings from './pages/Settings';

const NAV = [
  ['dashboard', 'Dashboard', LuLayoutDashboard, Dashboard], ['sales', 'Sales', LuShoppingCart, Sales], ['money', 'Money In', LuWallet, Money],
  ['transactions', 'Transactions', LuArrowLeftRight, Transactions], ['stock', 'Stock Management', LuPackage, Stock], ['customers', 'Customers', LuUsers, Customers],
  ['prepaid', 'Prepaid Payments', LuMilk, Prepaid], ['pnl', 'P&L Reports', LuTrendingUp, Pnl], ['history', 'History', LuHistory, History],
  ['exports', 'Exports', LuDownload, Exports], ['assistant', 'AI Assistant', LuSparkles, Assistant], ['settings', 'Settings', LuSettings, Settings],
] as const;

const Centered = ({ children }: { children: React.ReactNode }) => <main className="flex min-h-screen items-center justify-center bg-emerald-950 p-4">
  <div className="w-full max-w-md rounded-2xl bg-white p-6"><h1 className="mb-1 text-lg font-bold text-emerald-900">ALMA DAILY SALES ASSISTANT</h1>{children}</div></main>;

function Setup({ done }: { done: () => void }) {
  const [url, setUrl] = useState(''), [key, setKey] = useState('');
  return <Centered><p className="mb-4 text-sm text-neutral-600">No database is connected yet, so nothing can be recorded. Create a Supabase project, run the migrations (see README), then enter its details.</p>
    <Form submit="Connect" done="Connected" className="space-y-3" onSubmit={async () => { setConfig(url, key); done(); }}>
      <Field label="Project URL"><input className="input" type="url" required placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      <Field label="Anon / publishable key (never the secret key)"><input className="input" required value={key} onChange={(e) => setKey(e.target.value)} /></Field>
    </Form></Centered>;
}
const recovery = takeRecovery();
function NewPassword({ done }: { done: () => void }) {
  const [password, setPassword] = useState('');
  return <Centered><p className="mb-4 text-sm text-neutral-600">Choose a new password.</p>
    <Form submit="Save password" done="Password changed" className="space-y-3" onSubmit={async () => { await setNewPassword(recovery!, password); done(); }}>
      <Field label="New password (at least 8 characters)"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </Form></Centered>;
}
function Login({ done }: { done: () => void }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [create, setCreate] = useState(false), [sent, setSent] = useState(false);
  return <Centered><p className="mb-4 text-sm text-neutral-600">{create ? 'Create your account. An administrator must activate it before it can see anything.' : 'Sign in to continue.'}</p>
    {sent && <div className="notice-ok mb-3">Check your email and tap the confirmation link, then sign in here.</div>}
    <Form key={String(create)} submit={create ? 'Create account' : 'Sign in'} done={create ? 'Account request sent' : 'Welcome'} className="space-y-3" onSubmit={async () => {
      if (!create) { await signIn(email, password); done(); return; }
      if (await signUp(email, password)) done(); else { setSent(true); setCreate(false); setPassword(''); }
    }}>
      <Field label="Email"><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label={create ? 'Password (at least 8 characters)' : 'Password'}><input className="input" type="password" autoComplete={create ? 'new-password' : 'current-password'} minLength={create ? 8 : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </Form>
    {!create && <button className="mt-4 block text-sm font-medium text-emerald-800 underline" onClick={async () => {
      if (!email) { setSent(false); alert('Type your email above first, then tap Forgot password.'); return; }
      try { await requestReset(email); alert('If that email has an account, a reset link is on its way. Open it on this phone.'); } catch (e) { alert((e as Error).message); }
    }}>Forgot password?</button>}
    <button className="mt-4 block text-sm font-medium text-emerald-800 underline" onClick={() => { setCreate(!create); setSent(false); }}>{create ? 'I already have an account' : 'Create account'}</button>
    {!builtIn && <button className="mt-3 text-xs underline" onClick={() => { clearConfig(); done(); }}>Change database connection</button>}</Centered>;
}

const page = () => NAV.find((n) => n[0] === location.hash.slice(2)) ?? NAV[0];

export default function App() {
  const [, tick] = useState(0), rerender = () => tick((x) => x + 1);
  const [boot, setBoot] = useState<any>(null), [error, setError] = useState('');
  const [shopId, setShop] = useState<string | null>(null), [date, setDate] = useState(''), [menu, setMenu] = useState(false), [version, setVersion] = useState(0);
  const signedIn = Boolean(getConfig() && getEmail());
  const load = useCallback(async () => {
    try { const b = await rpc('app_bootstrap'); setBoot(b); setError(''); setDate((d) => d || b.today); setShop((s) => s ?? (b.shops.length === 1 ? b.shops[0].id : b.shops[0]?.id ?? null)); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);
  useEffect(() => { const f = () => { setMenu(false); rerender(); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const logout = () => { signOut(); setBoot(null); setError(''); rerender(); };

  if (!getConfig()) return <Setup done={rerender} />;
  if (recovery && !getEmail()) return <NewPassword done={rerender} />;
  if (!getEmail()) return <Login done={rerender} />;
  if (!boot) return <Centered>{error ? <><div className="notice-bad my-3">{error}</div><button className="btn mr-2" onClick={load}>Try again</button><button className="btn-light" onClick={logout}>Sign out</button></> : <p className="py-4">Loading…</p>}</Centered>;
  if (!boot.role) return <Centered><p className="my-3 text-sm">Your account is waiting for an administrator to activate it.</p><button className="btn mr-2" onClick={load}>Check again</button><button className="btn-light" onClick={logout}>Sign out</button></Centered>;

  const [key, title, , Page] = page();
  const app: AppState = { ...boot, products: boot.products, shopId, date, refresh: () => { load(); }, go: (p) => { location.hash = '/' + p; } };
  const nav = <nav className="space-y-1">{NAV.map(([k, l, Icon]) => <a key={k} href={'#/' + k} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${k === key ? 'bg-white font-semibold text-emerald-900' : 'text-emerald-50 hover:bg-emerald-900'}`}><Icon className="shrink-0" />{l}</a>)}</nav>;
  return <Ctx.Provider value={app}>
    <div className="min-h-screen lg:pl-60">
      <aside className="fixed inset-y-0 left-0 hidden w-60 overflow-y-auto bg-emerald-950 p-3 lg:block"><div className="px-3 py-3 font-bold text-white">ALMA<div className="text-xs font-normal text-emerald-300">Daily Sales Assistant</div></div>{nav}</aside>
      {menu && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenu(false)}><div className="h-full w-72 overflow-y-auto bg-emerald-950 p-3" onClick={(e) => e.stopPropagation()}><button className="mb-2 p-2 text-white" aria-label="Close menu" onClick={() => setMenu(false)}><LuX /></button>{nav}</div></div>}
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white px-3 py-2 sm:px-5">
        <div className="flex items-center gap-2">
          <button className="p-2 lg:hidden" aria-label="Menu" onClick={() => setMenu(true)}><LuMenu size={22} /></button>
          <h1 className="min-w-0 flex-1 truncate font-bold">{title}</h1>
          <span className="hidden text-xs text-neutral-500 md:block">{getEmail()} · {boot.role}</span>
          <button className="p-2" aria-label="Refresh" onClick={() => { load(); setVersion((v) => v + 1); }}><LuRefreshCw /></button>
          <button className="p-2" aria-label="Sign out" onClick={logout}><LuLogOut /></button>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <select className="input sm:w-52" aria-label="Shop" value={shopId ?? ''} onChange={(e) => setShop(e.target.value || null)}>
            {boot.shops.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}{boot.shops.length > 1 && <option value="">All shops (combined)</option>}</select>
          <input className="input sm:w-44" type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-3 pb-24 sm:p-5 lg:pb-8">
        {error && <div className="notice-bad mb-3">{error}</div>}
        {!boot.shops.length ? <div className="card">No shop is assigned to your account. Ask an administrator.</div> : <Page key={`${key}-${shopId}-${date}-${version}`} />}
      </main>
      <div className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-neutral-200 bg-white lg:hidden">
        {[NAV[0], NAV[1], NAV[2], NAV[4]].map(([k, l, Icon]) => <a key={k} href={'#/' + k} className={`flex flex-col items-center py-2 text-[11px] ${k === key ? 'text-emerald-800 font-semibold' : 'text-neutral-500'}`}><Icon size={20} />{l.split(' ')[0]}</a>)}
        <button className="flex flex-col items-center py-2 text-[11px] text-neutral-500" onClick={() => setMenu(true)}><LuMenu size={20} />More</button>
      </div>
    </div>
  </Ctx.Provider>;
}
