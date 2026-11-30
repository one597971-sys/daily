import React, { useState } from 'react';
import { rpc, select, getConfig, clearConfig, builtIn } from '../lib/api';
import { kes, when } from '../lib/format';
import { useApp, label } from '../ui/context';
import { Card, Field, Form, Modal, State, Table, useData } from '../ui/kit';

export default function Settings() {
  const { role, products, shops, refresh } = useApp();
  const [product, setProduct] = useState<any>(null), [user, setUser] = useState<any>(null);
  const s = useData(async () => role !== 'admin' ? null : ({
    users: await select('user_profiles', 'select=*,user_shops(shop_id)&order=email'),
    audit: await select('audit_logs', 'select=*&order=at.desc&limit=100'),
  }), [role]);
  return <div className="space-y-4">
    <Card title="Product catalogue" actions={role === 'admin' && <button className="btn" onClick={() => setProduct({ name: '', size: '', price: '', low_stock: 10, active: true })}>Add product</button>}>
      <Table rows={products.map((p) => ({ Product: p.name, Size: p.size, 'Selling price': kes(p.price), 'Low-stock level': String(p.low_stock), Status: p.active ? 'Active' : 'Hidden', _p: p }))}
        action={role === 'admin' ? (r) => <button className="btn-light" onClick={() => setProduct(r._p)}>Edit</button> : undefined} />
      <p className="mt-2 text-xs text-neutral-500">Price changes apply to new records only. Past sales keep their price.</p>
    </Card>
    <Card title="Shops"><Table rows={shops.map((x) => ({ Shop: x.name, 'TENDE PAY account': x.tendepay_account }))} /></Card>
    {role === 'admin' && <State s={s}>{(d) => <>
      <Card title="Users and permissions">
        <Table rows={d.users.map((u: any) => ({ Email: u.email, Role: u.role, Status: u.active ? 'Active' : 'Waiting for approval', Shops: u.role === 'admin' ? 'All' : u.user_shops.map((x: any) => shops.find((y) => y.id === x.shop_id)?.name).join(', '), _u: u }))}
          action={(r) => <button className="btn-light" onClick={() => setUser(r._u)}>Edit</button>} />
        <p className="mt-2 text-xs text-neutral-500">Create logins in Supabase → Authentication → Add user, then approve them here.</p>
      </Card>
      <Card title="Audit log (latest 100)"><Table rows={d.audit.map((a: any) => ({ When: when(a.at), Action: a.action, Table: a.table_name, User: d.users.find((u: any) => u.id === a.user_id)?.email ?? 'System / webhook', _a: a }))}
        action={(r) => <details className="max-w-xs text-left text-xs"><summary>Details</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify({ before: r._a.old_data, after: r._a.new_data }, null, 1)}</pre></details>} /></Card>
    </>}</State>}
    <Card title="Connection"><p className="break-all text-sm">{getConfig()?.url}</p>{!builtIn && <button className="btn-light mt-2" onClick={() => { clearConfig(); location.reload(); }}>Disconnect this device</button>}</Card>
    {product && <ProductForm p={product} close={() => setProduct(null)} done={() => { setProduct(null); refresh(); }} />}
    {user && <UserForm u={user} close={() => setUser(null)} done={() => { setUser(null); s.reload(); }} />}
  </div>;
}
function ProductForm({ p, close, done }: { p: any; close: () => void; done: () => void }) {
  const [f, setF] = useState(p);
  const input = (k: string, l: string, type = 'text') => <Field label={l}><input className="input" type={type} step="0.01" required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return <Modal title={p.id ? label(p) : 'New product'} onClose={close}><Form submit="Save product" onSubmit={async () => {
    await rpc('save_product', { p_id: f.id ?? null, p_name: f.name, p_size: f.size, p_price: Number(f.price), p_low: Number(f.low_stock), p_active: f.active }); done();
  }}>
    {input('name', 'Name')}{input('size', 'Size')}{input('price', 'Selling price (KES)', 'number')}{input('low_stock', 'Low-stock level', 'number')}
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
  </Form></Modal>;
}
function UserForm({ u, close, done }: { u: any; close: () => void; done: () => void }) {
  const { shops } = useApp();
  const [role, setRole] = useState(u.role), [active, setActive] = useState(u.active), [ids, setIds] = useState<string[]>(u.user_shops.map((x: any) => x.shop_id));
  return <Modal title={u.email} onClose={close}><Form submit="Save user" onSubmit={async () => { await rpc('set_user', { p_user: u.id, p_role: role, p_active: active, p_shops: ids }); done(); }}>
    <Field label="Role"><select className="input" value={role} onChange={(e) => setRole(e.target.value)}><option value="attendant">Attendant</option><option value="manager">Manager</option><option value="admin">Admin</option></select></Field>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active</label>
    {shops.map((s) => <label key={s.id} className="flex gap-2 text-sm"><input type="checkbox" checked={ids.includes(s.id)} onChange={(e) => setIds(e.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />{s.name}</label>)}
  </Form></Modal>;
}
