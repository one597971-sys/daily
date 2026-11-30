import { createContext, useContext } from 'react';
export interface Shop { id: string; name: string; tendepay_account: string }
export interface Product { id: string; name: string; size: string; price: number; low_stock: number; active: boolean }
export interface App { role: 'admin' | 'manager' | 'attendant'; today: string; shops: Shop[]; products: Product[]; shopId: string | null; date: string; refresh: () => void; go: (p: string) => void }
export const Ctx = createContext<App>(null as unknown as App);
export const useApp = () => useContext(Ctx);
export const label = (p: { name: string; size: string }) => `${p.name} ${p.size}`;
