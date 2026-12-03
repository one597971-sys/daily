declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;
const CFG = 'alma.config', SES = 'alma.session';
const read = (k: string) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
const write = (k: string, v: unknown) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };

export const builtIn = Boolean(__SUPABASE_URL__ && __SUPABASE_ANON_KEY__);
let config: { url: string; key: string } | null = builtIn ? { url: __SUPABASE_URL__, key: __SUPABASE_ANON_KEY__ } : read(CFG);
let session: { access_token: string; refresh_token: string; expires_at: number; email: string } | null = read(SES);
export const getConfig = () => config;
export const getEmail = () => session?.email ?? null;
export function setConfig(url: string, key: string) {
  if (/service_role/.test(atobSafe(key.split('.')[1])) || key.startsWith('sb_secret_')) throw new Error('That is the secret key. Use the anon / publishable key only.');
  config = { url: url.trim().replace(/\/+$/, ''), key: key.trim() }; write(CFG, config);
}
export function clearConfig() { config = null; write(CFG, null); signOut(); }
function atobSafe(s?: string) { try { return atob((s ?? '').replace(/-/g, '+').replace(/_/g, '/')); } catch { return ''; } }

async function request(path: string, init: RequestInit, token?: string) {
  if (!config) throw new Error('Not connected to a database');
  let res: Response;
  try {
    res = await fetch(config.url + path, { ...init, headers: { apikey: config.key, 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });
  } catch { throw new Error('No connection to the server. Check your internet; nothing was confirmed as saved.'); }
  const text = await res.text();
  let body: any = null; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) throw new Error(body?.message || body?.error_description || body?.msg || body?.error || `Request failed (${res.status})`);
  return body;
}
function store(b: any, email: string) {
  session = { access_token: b.access_token, refresh_token: b.refresh_token, expires_at: Date.now() + b.expires_in * 1000, email }; write(SES, session);
}
export async function signIn(email: string, password: string) {
  store(await request('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }), email);
}
/** Returns true if signed in straight away, false if the email must be confirmed first. */
export async function signUp(email: string, password: string) {
  const b = await request(`/auth/v1/signup?redirect_to=${encodeURIComponent(location.origin)}`, { method: 'POST', body: JSON.stringify({ email, password }) });
  if (b?.access_token) { store(b, email); return true; }
  return false;
}
/** Emails a password-reset link that returns to this site. */
export async function requestReset(email: string) {
  await request(`/auth/v1/recover?redirect_to=${encodeURIComponent(location.origin)}`, { method: 'POST', body: JSON.stringify({ email }) });
}
/** Reads a recovery link's tokens from the address bar (and clears them). */
export function takeRecovery(): { access_token: string; refresh_token: string; expires_in: number } | null {
  const h = new URLSearchParams(location.hash.replace(/^#\/?/, '').replace(/^\?/, ''));
  if (h.get('type') !== 'recovery' || !h.get('access_token')) return null;
  const r = { access_token: h.get('access_token')!, refresh_token: h.get('refresh_token') ?? '', expires_in: Number(h.get('expires_in') ?? 3600) };
  history.replaceState(null, '', location.pathname);
  return r;
}
/** Sets a new password using a recovery token, then signs in. */
export async function setNewPassword(r: { access_token: string; refresh_token: string; expires_in: number }, password: string) {
  const u = await request('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password }) }, r.access_token);
  store(r, u?.email ?? '');
}
export function signOut() { session = null; write(SES, null); }
let refreshing: Promise<void> | null = null;
async function token() {
  if (!session) throw new Error('Please sign in');
  if (session.expires_at - Date.now() < 60_000) {
    refreshing ??= request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) })
      .then((b) => store(b, session!.email)).finally(() => (refreshing = null));
    await refreshing;
  }
  return session!.access_token;
}
export const rpc = async <T = any>(fn: string, args: object = {}): Promise<T> =>
  request(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }, await token());
export const select = async <T = any>(table: string, query: string): Promise<T[]> => request(`/rest/v1/${table}?${query}`, { method: 'GET' }, await token());
export const invoke = async <T = any>(fn: string, body: object): Promise<T> => request(`/functions/v1/${fn}`, { method: 'POST', body: JSON.stringify(body) }, await token());
export const uuid = () => crypto.randomUUID();
