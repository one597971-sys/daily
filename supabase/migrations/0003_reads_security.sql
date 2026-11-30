-- Read functions run as the caller, so Row Level Security applies to every figure.
create function app_bootstrap() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'role', my_role(), 'today', nairobi_today(),
    'shops', coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from shops s where s.active and can_shop(s.id)),'[]'),
    'products', coalesce((select jsonb_agg(to_jsonb(p) order by p.sort) from products p),'[]'))
$$;

create function daily_totals(p_shop uuid, p_from date, p_to date)
returns table(day date, shop_id uuid, shop text, sales numeric, tendepay numeric, cash numeric, other numeric, money_in numeric, pnl numeric)
language sql stable as $$
  with s as (select x.sales_date d, x.shop_id sid, coalesce(sum(i.total) filter (where not i.prepaid),0) v from sales x join sale_items i on i.sale_id=x.id
             where x.voided_at is null and x.sales_date between p_from and p_to group by 1,2),
  m as (select payment_date d, money_in.shop_id sid,
          coalesce(sum(amount) filter (where source='tendepay'),0) t,
          coalesce(sum(amount) filter (where source='cash'),0) c,
          coalesce(sum(amount) filter (where source='other'),0) o
        from money_in where voided_at is null and payment_date between p_from and p_to group by 1,2),
  k as (select d,sid from s union select d,sid from m)
  select k.d, k.sid, sh.name, coalesce(s.v,0), coalesce(m.t,0), coalesce(m.c,0), coalesce(m.o,0),
         coalesce(m.t+m.c+m.o,0), coalesce(m.t+m.c+m.o,0) - coalesce(s.v,0)
  from k join shops sh on sh.id=k.sid left join s using (d,sid) left join m using (d,sid)
  where (p_shop is null or k.sid=p_shop) and can_shop(k.sid)
  order by k.d, sh.name
$$;

create function stock_position(p_shop uuid, p_date date)
returns table(shop_id uuid, shop text, product_id uuid, product text, opening numeric, received numeric, available numeric,
              sold numeric, prepaid numeric, other numeric, closing numeric, low boolean)
language sql stable as $$
  with a as (
    select sh.id sid, sh.name sn, p.id pid, p.name||' '||p.size pn, p.sort, p.low_stock,
      coalesce(sum(m.quantity) filter (where m.movement_date<p_date or m.kind='opening'),0) o,
      coalesce(sum(m.quantity) filter (where m.movement_date=p_date and m.kind in ('received','transfer_in')),0) r,
      coalesce(-sum(m.quantity) filter (where m.movement_date=p_date and m.kind='sale'),0) s,
      coalesce(-sum(m.quantity) filter (where m.movement_date=p_date and m.kind='prepaid_collection'),0) pc,
      coalesce(-sum(m.quantity) filter (where m.movement_date=p_date and m.kind in ('transfer_out','wastage','own_use','adjustment')),0) ot,
      count(m.id) n
    from shops sh cross join products p
    left join stock_movements m on m.shop_id=sh.id and m.product_id=p.id and m.movement_date<=p_date
    where sh.active and p.active and (p_shop is null or sh.id=p_shop) and can_shop(sh.id)
    group by sh.id, p.id)
  select sid,sn,pid,pn,o,r,o+r,s,pc,ot,o+r-s-pc-ot, (n>0 and o+r-s-pc-ot <= low_stock) from a order by sn, sort
$$;

create function prepaid_summary(p_shop uuid, p_date date)
returns table(id uuid, shop_id uuid, shop text, customer_id uuid, customer text, product_id uuid, product text,
  amount_paid numeric, unit_price numeric, qty_per_day numeric, start_date date, end_date date, payment_date date, payment_source text,
  collected_qty numeric, balance numeric, status text, today_status text)
language sql stable as $$
  select a.id,a.shop_id,sh.name,c.id,c.name,p.id,p.name||' '||p.size,a.amount_paid,a.unit_price,a.qty_per_day,a.start_date,a.end_date,
    m.payment_date, m.source, coalesce(x.q,0), a.amount_paid-coalesce(x.v,0),
    case when a.amount_paid-coalesce(x.v,0) <= 0 then 'Fully collected'
         when p_date > a.end_date then 'Expired / outstanding'
         when coalesce(x.q,0) > 0 then 'Partially collected'
         when p_date < a.start_date then 'Paid in advance'
         else 'Awaiting collection' end,
    t.status
  from prepaid_accounts a
  join shops sh on sh.id=a.shop_id join customers c on c.id=a.customer_id join products p on p.id=a.product_id join money_in m on m.id=a.money_in_id
  left join lateral (select sum(quantity) q, sum(round(quantity*a.unit_price,2)) v from prepaid_collections where account_id=a.id and voided_at is null) x on true
  left join prepaid_collections t on t.account_id=a.id and t.collection_date=p_date and t.voided_at is null
  where (p_shop is null or a.shop_id=p_shop) and can_shop(a.shop_id)
  order by a.start_date desc, c.name
$$;

create function dashboard(p_shop uuid, p_date date) returns jsonb language sql stable as $$
  with series as (select day, sum(sales) sales, sum(money_in) money_in, sum(tendepay) tendepay, sum(cash) cash, sum(other) other, sum(pnl) pnl
                  from daily_totals(p_shop, least(date_trunc('month',p_date)::date, p_date-29), p_date) group by day),
  period as (
    select k, jsonb_build_object('sales',coalesce(sum(sales),0),'money_in',coalesce(sum(money_in),0),'tendepay',coalesce(sum(tendepay),0),
      'cash',coalesce(sum(cash),0),'other',coalesce(sum(other),0),'pnl',coalesce(sum(pnl),0)) v
    from (values ('day',p_date),('week',date_trunc('week',p_date)::date),('month',date_trunc('month',p_date)::date)) r(k,f)
    left join series on day between f and p_date group by k)
  select jsonb_build_object(
    'periods', (select jsonb_object_agg(k,v) from period),
    'trend', coalesce((select jsonb_agg(to_jsonb(t) order by day) from series t where day > p_date-14),'[]'),
    'stock', coalesce((select jsonb_agg(to_jsonb(s)) from stock_position(p_shop,p_date) s),'[]'),
    'prepaid_balance', (select coalesce(sum(balance),0) from prepaid_summary(p_shop,p_date) where payment_date<=p_date),
    'prepaid_litres', (select coalesce(sum(balance/unit_price),0) from prepaid_summary(p_shop,p_date) where payment_date<=p_date),
    'advance_qty', (select coalesce(sum(prepaid),0) from stock_position(p_shop,p_date)),
    'shops', coalesce((select jsonb_agg(to_jsonb(x)) from daily_totals(p_shop,p_date,p_date) x),'[]'),
    'recent', coalesce((select jsonb_agg(to_jsonb(r)) from (
        select m.created_at at, sh.name shop, m.source kind, m.amount, coalesce(m.reference,m.note,'') detail
        from money_in m join shops sh on sh.id=m.shop_id where m.voided_at is null and (p_shop is null or m.shop_id=p_shop)
        union all
        select s.created_at, sh.name, 'sale', coalesce(sum(i.total) filter (where not i.prepaid),0), s.source
        from sales s join sale_items i on i.sale_id=s.id join shops sh on sh.id=s.shop_id
        where s.voided_at is null and (p_shop is null or s.shop_id=p_shop) group by s.id, sh.name having bool_or(not i.prepaid)
        order by 1 desc limit 8) r),'[]'))
$$;

-- One function feeds History and Exports. Columns beginning with "_" are ids, hidden in the UI.
create function app_report(p_kind text, p_shop uuid, p_from date, p_to date) returns jsonb language plpgsql stable as $$
declare q text; res jsonb;
begin
  q := case p_kind
  when 'sales' then $q$select s.sales_date "Date", sh.name "Shop", p.name||' '||p.size "Product", i.quantity "Quantity", i.unit_price "Unit price", case when i.prepaid then 0 else i.total end "Total",
      case when i.prepaid then i.quantity else 0 end "Paid in advance qty",
      s.source "Source", coalesce(u.email,'') "Recorded by", s.created_at "Entered", coalesce(s.note,'') "Note",
      case when s.voided_at is null then 'Active' else 'Cancelled' end "Status", s.id "_sale", i.id "_item"
      from sales s join sale_items i on i.sale_id=s.id join shops sh on sh.id=s.shop_id join products p on p.id=i.product_id
      left join user_profiles u on u.id=s.created_by
      where s.sales_date between $2 and $3 and ($1 is null or s.shop_id=$1) order by s.sales_date desc, s.created_at desc$q$
  when 'money_in' then $q$select m.payment_date "Date", sh.name "Shop", m.source "Source", m.amount "Amount", coalesce(m.reference,'') "Reference",
      coalesce(c.name,'') "Customer", coalesce(m.note,'') "Note", case when m.voided_at is null then 'Active' else 'Cancelled' end "Status", m.id "_id"
      from money_in m join shops sh on sh.id=m.shop_id left join customers c on c.id=m.customer_id
      where m.payment_date between $2 and $3 and ($1 is null or m.shop_id=$1) order by m.payment_date desc, m.created_at desc$q$
  when 'tendepay' then $q$select (t.paid_at at time zone 'Africa/Nairobi') "Paid at", sh.name "Shop", t.reference "Reference", t.amount "Amount",
      coalesce(t.customer_name,'') "Customer", coalesce(d.device_code,'') "Device",
      case when m.voided_at is null then 'Counted' else 'Cancelled' end "Status", t.message "Original message"
      from tendepay_transactions t join shops sh on sh.id=t.shop_id join money_in m on m.id=t.money_in_id left join devices d on d.id=t.device_id
      where (t.paid_at at time zone 'Africa/Nairobi')::date between $2 and $3 and ($1 is null or t.shop_id=$1) order by t.paid_at desc$q$
  when 'stock_movements' then $q$select m.movement_date "Date", sh.name "Shop", p.name||' '||p.size "Product", m.kind "Movement", m.quantity "Quantity", coalesce(m.note,'') "Note", m.created_at "Entered"
      from stock_movements m join shops sh on sh.id=m.shop_id join products p on p.id=m.product_id
      where m.movement_date between $2 and $3 and ($1 is null or m.shop_id=$1) order by m.movement_date desc, m.created_at desc$q$
  when 'stock_balances' then $q$select shop "Shop", product "Product", opening "Opening", received "Received", available "Available", sold "Sold",
      prepaid "Prepaid collected", other "Other out", closing "Closing" from stock_position($1,$3)$q$
  when 'prepaid_accounts' then $q$select customer "Customer", shop "Shop", product "Product", payment_date "Paid on", payment_source "Source", amount_paid "Amount paid",
      qty_per_day "Qty per day", start_date "From", end_date "To", collected_qty "Collected qty", balance "Balance", status "Status"
      from prepaid_summary($1,$3) where payment_date <= $3 and (end_date >= $2 or balance > 0)$q$
  when 'prepaid_payments' then $q$select payment_date "Date", customer "Customer", shop "Shop", product "Product", amount_paid "Amount", payment_source "Source", status "Status"
      from prepaid_summary($1,$3) where payment_date between $2 and $3$q$
  when 'prepaid_collections' then $q$select c.collection_date "Date", cu.name "Customer", sh.name "Shop", p.name||' '||p.size "Product", c.quantity "Quantity",
      round(c.quantity*a.unit_price,2) "Value", c.status "Result", case when c.voided_at is null then 'Active' else 'Cancelled' end "Status", c.id "_id"
      from prepaid_collections c join prepaid_accounts a on a.id=c.account_id join customers cu on cu.id=a.customer_id
      join shops sh on sh.id=c.shop_id join products p on p.id=a.product_id
      where c.collection_date between $2 and $3 and ($1 is null or c.shop_id=$1) order by c.collection_date desc$q$
  when 'pnl' then $q$select day "Date", shop "Shop", money_in "Money In", sales "Sales", pnl "P&L" from daily_totals($1,$2,$3) order by day desc, shop$q$
  when 'daily_money' then $q$select day "Date", shop "Shop", tendepay "TENDE PAY", cash "Cash", other "Other", money_in "Money In" from daily_totals($1,$2,$3) order by day desc, shop$q$
  when 'daily_sales' then $q$select day "Date", shop "Shop", sales "Sales" from daily_totals($1,$2,$3) where sales<>0 order by day desc, shop$q$
  when 'weekly' then $q$select date_trunc('week',day)::date "Week starting", shop "Shop", sum(money_in) "Money In", sum(sales) "Sales", sum(pnl) "P&L" from daily_totals($1,$2,$3) group by 1,2 order by 1 desc,2$q$
  when 'monthly' then $q$select to_char(day,'YYYY-MM') "Month", shop "Shop", sum(money_in) "Money In", sum(sales) "Sales", sum(pnl) "P&L" from daily_totals($1,$2,$3) group by 1,2 order by 1 desc,2$q$
  when 'shop_comparison' then $q$select shop "Shop", sum(money_in) "Money In", sum(sales) "Sales", sum(pnl) "P&L" from daily_totals($1,$2,$3) group by 1 order by 1$q$
  when 'customer_activity' then $q$select c.name "Customer", sh.name "Shop", coalesce(c.phone,'') "Phone",
      coalesce((select sum(amount) from money_in m where m.customer_id=c.id and m.voided_at is null and m.payment_date between $2 and $3),0) "Paid",
      coalesce((select sum(round(x.quantity*a.unit_price,2)) from prepaid_collections x join prepaid_accounts a on a.id=x.account_id where a.customer_id=c.id and x.voided_at is null and x.collection_date between $2 and $3),0) "Collected value"
      from customers c join shops sh on sh.id=c.shop_id where ($1 is null or c.shop_id=$1) order by c.name$q$
  end;
  if q is null then raise exception 'Unknown report'; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)),''[]'') from (%s) t', q) into res using p_shop, p_from, p_to;
  return res;
end $$;

-- ---------- Row Level Security: read only, by shop ----------
do $$ declare t text; begin
  foreach t in array array['shops','products','user_profiles','user_shops','customers','daily_reports','sales','sale_items','money_in','devices','tendepay_transactions','webhook_uploads','stock_movements','prepaid_accounts','prepaid_collections','audit_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
  foreach t in array array['customers','daily_reports','sales','sale_items','money_in','tendepay_transactions','stock_movements','prepaid_accounts','prepaid_collections'] loop
    execute format('create policy read_own_shop on %I for select to authenticated using (can_shop(shop_id))', t);
  end loop;
end $$;
create policy read_shops on shops for select to authenticated using (can_shop(id));
create policy read_products on products for select to authenticated using (my_role() is not null);
create policy read_profiles on user_profiles for select to authenticated using (id=auth.uid() or my_role()='admin' or my_role()='manager');
create policy read_user_shops on user_shops for select to authenticated using (user_id=auth.uid() or my_role()='admin');
create policy read_devices on devices for select to authenticated using (my_role() in ('admin','manager'));
create policy read_uploads on webhook_uploads for select to authenticated using (my_role()='admin' or (my_role()='manager' and can_shop(shop_id)));
create policy read_audit on audit_logs for select to authenticated using (my_role()='admin');

-- ---------- function permissions ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function my_role, can_shop, need, nairobi_today, record_sale, edit_sale_item, void_sale, record_money, void_money, record_stock,
  save_customer, create_prepaid, record_collection, void_collection, import_report, save_product, set_user,
  app_bootstrap, daily_totals, stock_position, prepaid_summary, dashboard, app_report to authenticated;
grant execute on function ingest_tendepay, device_heartbeat to service_role;
