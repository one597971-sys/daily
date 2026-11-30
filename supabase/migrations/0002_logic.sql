-- Security helpers, audit, write functions and server-side summaries.
-- Clients get SELECT only (filtered by RLS). Every write goes through a function below.

create function my_role() returns app_role language sql stable security definer set search_path=public as
$$ select role from user_profiles where id = auth.uid() and active $$;
create function can_shop(s uuid) returns boolean language sql stable security definer set search_path=public as
$$ select coalesce(my_role() = 'admin' or exists(
     select 1 from user_shops u join user_profiles p on p.id=u.user_id and p.active
     where u.user_id = auth.uid() and u.shop_id = s), false) $$;
create function need(s uuid, variadic roles app_role[]) returns void language plpgsql stable security definer set search_path=public as $$
begin
  if my_role() is null then raise exception 'Your account is not active'; end if;
  if not (my_role() = any(roles)) then raise exception 'Your role does not allow this action'; end if;
  if s is not null and not can_shop(s) then raise exception 'You do not have access to this shop'; end if;
end $$;
create function nairobi_today() returns date language sql stable as $$ select (now() at time zone 'Africa/Nairobi')::date $$;

create function on_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into user_profiles(id,email) values (new.id,new.email) on conflict do nothing; return new; end $$;
create trigger alma_new_user after insert on auth.users for each row execute function on_new_user();

create function audit_row() returns trigger language plpgsql security definer set search_path=public as $$
declare o jsonb; n jsonb;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  insert into audit_logs(table_name,row_id,shop_id,action,old_data,new_data,user_id)
  values (tg_table_name, coalesce(n->>'id',o->>'id')::uuid, coalesce(n->>'shop_id',o->>'shop_id')::uuid, tg_op, o, n, auth.uid());
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['shops','products','user_profiles','customers','daily_reports','sales','sale_items','money_in','stock_movements','prepaid_accounts','prepaid_collections','tendepay_transactions'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row()', t);
  end loop;
end $$;

-- ---------- internal helpers (not callable by clients) ----------
create function add_sale_line(p_sale uuid, p_product uuid, p_qty numeric, p_price numeric, p_kind text) returns uuid
language plpgsql security definer set search_path=public as $$
declare s sales; item uuid; price numeric;
begin
  select * into s from sales where id = p_sale;
  select coalesce(p_price, pr.price) into price from products pr where pr.id = p_product;
  if price is null then raise exception 'Unknown product'; end if;
  insert into sale_items(sale_id,shop_id,product_id,quantity,unit_price,prepaid) values (s.id,s.shop_id,p_product,p_qty,price,p_kind='prepaid_collection') returning id into item;
  insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,sale_item_id,created_by)
  values (s.shop_id,p_product,s.sales_date,p_kind,-p_qty,item,auth.uid());
  return item;
end $$;

create function reverse_sale(p_sale uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  update sales set voided_at = now() where id = p_sale and voided_at is null;
  if not found then raise exception 'Sale not found or already cancelled'; end if;
  insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,sale_item_id,note,created_by)
  select m.shop_id,m.product_id,m.movement_date,m.kind,-sum(m.quantity),m.sale_item_id,'Reversal of cancelled sale',auth.uid()
  from stock_movements m join sale_items i on i.id=m.sale_item_id where i.sale_id=p_sale
  group by 1,2,3,4,6 having sum(m.quantity) <> 0;
end $$;

-- ---------- sales ----------
-- p_items: [{product_id, quantity, prepaid?, unit_price?}]
--   quantity = TOTAL issued that day; prepaid = how much of it was paid in advance. Sales = quantity - prepaid.
--   Collections already ticked in the tracker are always deducted.
create function record_sale(p_shop uuid, p_date date, p_items jsonb, p_request uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare sid uuid; it jsonb; pid uuid; total numeric; tracked numeric; adv numeric;
begin
  perform need(p_shop,'admin','manager','attendant');
  select id into sid from sales where request_id = p_request and shop_id = p_shop;
  if sid is not null then return sid; end if;             -- double tap / retry
  if p_date > nairobi_today() then raise exception 'Sales date cannot be in the future'; end if;
  if coalesce(jsonb_array_length(p_items),0) = 0 then raise exception 'Enter at least one product'; end if;
  perform pg_advisory_xact_lock(hashtext(p_shop::text || p_date::text));
  insert into sales(shop_id,sales_date,source,request_id,note,created_by) values (p_shop,p_date,'manual',p_request,p_note,auth.uid()) returning id into sid;
  for it in select * from jsonb_array_elements(p_items) loop
    pid := (it->>'product_id')::uuid; total := coalesce((it->>'quantity')::numeric,0);
    if total <= 0 then raise exception 'Quantity must be greater than zero'; end if;
    if it->>'unit_price' is not null and my_role() = 'attendant' then raise exception 'Only a manager can change the unit price'; end if;
    select coalesce(sum(c.quantity),0) into tracked from prepaid_collections c join prepaid_accounts a on a.id=c.account_id
      where c.shop_id=p_shop and c.collection_date=p_date and c.voided_at is null and a.product_id=pid;
    adv := coalesce((it->>'prepaid')::numeric, tracked);
    if adv < tracked then raise exception 'Paid in advance cannot be less than the % already collected in the tracker', tracked; end if;
    if adv > total then raise exception 'Paid in advance (%) is more than the total issued (%)', adv, total; end if;
    if total > adv then perform add_sale_line(sid,pid,total-adv,(it->>'unit_price')::numeric,'sale'); end if;
    if adv > tracked then perform add_sale_line(sid,pid,adv-tracked,null,'prepaid_collection'); end if;
  end loop;
  return sid;
end $$;

create function edit_sale_item(p_item uuid, p_qty numeric, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare i sale_items; s sales;
begin
  select * into i from sale_items where id=p_item for update;
  select * into s from sales where id=i.sale_id;
  if i.id is null or s.voided_at is not null then raise exception 'Sale line not found'; end if;
  perform need(i.shop_id,'admin','manager');
  if s.source = 'prepaid' then raise exception 'Cancel the prepaid collection and record it again'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'A reason is required'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  update sale_items set quantity=p_qty where id=p_item;
  if p_qty <> i.quantity then
    insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,sale_item_id,note,created_by)
    values (i.shop_id,i.product_id,s.sales_date,'sale',i.quantity-p_qty,i.id,'Correction: '||p_reason,auth.uid());
  end if;
  update sales set note = concat_ws(' | ', note, 'Edited: '||p_reason) where id=s.id;
end $$;

create function void_sale(p_sale uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare s sales;
begin
  select * into s from sales where id=p_sale for update;
  if s.id is null then raise exception 'Sale not found'; end if;
  perform need(s.shop_id,'admin','manager');
  if s.source='prepaid' then raise exception 'Cancel the prepaid collection instead'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'A reason is required'; end if;
  perform reverse_sale(p_sale);
  update sales set note = concat_ws(' | ', note, 'Cancelled: '||p_reason) where id=p_sale;
end $$;

-- ---------- money in ----------
create function record_money(p_shop uuid, p_date date, p_source text, p_amount numeric, p_reference text, p_note text, p_request uuid, p_customer uuid default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin
  perform need(p_shop,'admin','manager','attendant');
  if p_source not in ('cash','other') then raise exception 'TENDE PAY receipts are captured only by the webhook'; end if;
  if p_date > nairobi_today() then raise exception 'Payment date cannot be in the future'; end if;
  select id into mid from money_in where request_id=p_request and shop_id=p_shop;
  if mid is not null then return mid; end if;
  if p_customer is not null and not exists(select 1 from customers where id=p_customer and shop_id=p_shop) then raise exception 'Customer belongs to another shop'; end if;
  insert into money_in(shop_id,payment_date,source,amount,reference,note,request_id,customer_id,created_by)
  values (p_shop,p_date,p_source,p_amount,nullif(trim(p_reference),''),p_note,p_request,p_customer,auth.uid()) returning id into mid;
  return mid;
end $$;

create function void_money(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare m money_in;
begin
  select * into m from money_in where id=p_id for update;
  if m.id is null or m.voided_at is not null then raise exception 'Receipt not found or already cancelled'; end if;
  if m.source='tendepay' then perform need(m.shop_id,'admin'); else perform need(m.shop_id,'admin','manager'); end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'A reason is required'; end if;
  if exists(select 1 from prepaid_accounts where money_in_id=p_id) then raise exception 'This receipt pays a prepaid account and cannot be cancelled'; end if;
  update money_in set voided_at=now(), note=concat_ws(' | ',note,'Cancelled: '||p_reason) where id=p_id;
end $$;

-- ---------- stock ----------
create function record_stock(p_shop uuid, p_product uuid, p_date date, p_kind text, p_qty numeric, p_note text, p_request uuid, p_to_shop uuid default null) returns void
language plpgsql security definer set search_path=public as $$
declare signed numeric; tid uuid := gen_random_uuid();
begin
  if p_kind in ('opening','received') then perform need(p_shop,'admin','manager','attendant');
  else perform need(p_shop,'admin','manager'); end if;
  if p_date > nairobi_today() then raise exception 'Date cannot be in the future'; end if;
  if exists(select 1 from stock_movements where request_id=p_request and shop_id=p_shop) then return; end if;
  if p_kind = 'adjustment' then
    if p_qty = 0 then raise exception 'Adjustment cannot be zero'; end if; signed := p_qty;
  elsif p_kind = 'opening' then
    if p_qty < 0 then raise exception 'Opening stock cannot be negative'; end if; signed := p_qty;
  else
    if p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
    signed := case when p_kind='received' then p_qty else -p_qty end;
  end if;
  if p_kind in ('adjustment','wastage','own_use') and coalesce(trim(p_note),'')='' then raise exception 'A reason is required'; end if;
  if p_kind = 'transfer' then
    if p_to_shop is null or p_to_shop = p_shop then raise exception 'Choose a different receiving shop'; end if;
    perform need(p_to_shop,'admin','manager');
    insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,transfer_id,request_id,note,created_by)
    values (p_shop,p_product,p_date,'transfer_out',-p_qty,tid,p_request,p_note,auth.uid());
    insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,transfer_id,note,created_by)
    values (p_to_shop,p_product,p_date,'transfer_in',p_qty,tid,p_note,auth.uid());
  elsif p_kind in ('opening','received','wastage','own_use','adjustment') then
    insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,request_id,note,created_by)
    values (p_shop,p_product,p_date,p_kind,signed,p_request,p_note,auth.uid());
  else raise exception 'Unknown movement type';
  end if;
end $$;

-- ---------- customers and prepaid ----------
create function save_customer(p_id uuid, p_shop uuid, p_name text, p_phone text, p_notes text) returns uuid
language plpgsql security definer set search_path=public as $$
declare cid uuid := p_id;
begin
  if p_id is not null then select shop_id into p_shop from customers where id=p_id; end if;
  perform need(p_shop,'admin','manager','attendant');
  if p_id is null then
    insert into customers(shop_id,name,phone,notes) values (p_shop,trim(p_name),nullif(trim(p_phone),''),p_notes) returning id into cid;
  else update customers set name=trim(p_name), phone=nullif(trim(p_phone),''), notes=p_notes where id=p_id;
  end if;
  return cid;
end $$;

-- p_money_in links an existing receipt (e.g. TENDE PAY already captured) so money is never counted twice.
create function create_prepaid(p_shop uuid, p_customer uuid, p_product uuid, p_qty_per_day numeric, p_start date, p_end date,
  p_money_in uuid, p_amount numeric, p_payment_date date, p_source text, p_reference text, p_request uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare aid uuid; mid uuid := p_money_in; m money_in; price numeric;
begin
  perform need(p_shop,'admin','manager','attendant');
  select id into aid from prepaid_accounts where request_id=p_request and shop_id=p_shop;
  if aid is not null then return aid; end if;
  if not exists(select 1 from customers where id=p_customer and shop_id=p_shop) then raise exception 'Customer belongs to another shop'; end if;
  select pr.price into price from products pr where pr.id=p_product;
  if mid is null then
    mid := record_money(p_shop,p_payment_date,p_source,p_amount,p_reference,'Prepaid payment',p_request,p_customer);
  end if;
  select * into m from money_in where id=mid and shop_id=p_shop and voided_at is null for update;
  if m.id is null then raise exception 'Receipt not found in this shop'; end if;
  update money_in set customer_id=p_customer where id=mid;
  insert into prepaid_accounts(shop_id,customer_id,product_id,amount_paid,unit_price,qty_per_day,start_date,end_date,money_in_id,request_id,created_by)
  values (p_shop,p_customer,p_product,m.amount,price,p_qty_per_day,p_start,p_end,mid,p_request,auth.uid()) returning id into aid;
  return aid;
end $$;

create function record_collection(p_account uuid, p_date date, p_status text, p_qty numeric) returns uuid
language plpgsql security definer set search_path=public as $$
declare a prepaid_accounts; used numeric; sid uuid; cid uuid; r record; rest numeric; take numeric;
begin
  select * into a from prepaid_accounts where id=p_account for update;   -- serialises concurrent collections
  if a.id is null then raise exception 'Prepaid account not found'; end if;
  perform need(a.shop_id,'admin','manager','attendant');
  if p_date > nairobi_today() then raise exception 'Cannot record a future collection'; end if;
  if p_date < a.start_date then raise exception 'Date is before the collection period'; end if;
  if exists(select 1 from prepaid_collections where account_id=a.id and collection_date=p_date and voided_at is null) then
    raise exception 'A collection is already recorded for this date. Cancel it first to correct it'; end if;
  if p_status='collected' then
    select coalesce(sum(round(quantity*a.unit_price,2)),0) into used from prepaid_collections where account_id=a.id and voided_at is null;
    if round(p_qty*a.unit_price,2) > a.amount_paid - used then raise exception 'Not enough prepaid balance (KES % left)', a.amount_paid-used; end if;
    insert into sales(shop_id,sales_date,source,created_by,note) values (a.shop_id,p_date,'prepaid',auth.uid(),'Prepaid collection') returning id into sid;
    perform add_sale_line(sid,a.product_id,p_qty,a.unit_price,'prepaid_collection');
    -- if a report or sales entry already counted this day's prepaid without a customer, move that quantity here (no double count)
    rest := p_qty;
    for r in select i.id, i.quantity from sale_items i join sales s on s.id=i.sale_id join stock_movements m on m.sale_item_id=i.id and m.kind='prepaid_collection'
             where s.source<>'prepaid' and s.voided_at is null and s.shop_id=a.shop_id and s.sales_date=p_date and i.product_id=a.product_id and i.quantity>0
             group by i.id, i.quantity loop
      take := least(rest, r.quantity); exit when take <= 0;
      update sale_items set quantity=quantity-take where id=r.id;
      insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,sale_item_id,note,created_by)
      values (a.shop_id,a.product_id,p_date,'prepaid_collection',take,r.id,'Linked to customer collection',auth.uid());
      rest := rest - take;
    end loop;
  else p_qty := 0;
  end if;
  insert into prepaid_collections(account_id,shop_id,collection_date,status,quantity,sale_id,created_by)
  values (a.id,a.shop_id,p_date,p_status,p_qty,sid,auth.uid()) returning id into cid;
  return cid;
end $$;

create function void_collection(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare c prepaid_collections;
begin
  select * into c from prepaid_collections where id=p_id for update;
  if c.id is null or c.voided_at is not null then raise exception 'Collection not found or already cancelled'; end if;
  perform need(c.shop_id,'admin','manager');
  if coalesce(trim(p_reason),'')='' then raise exception 'A reason is required'; end if;
  update prepaid_collections set voided_at=now() where id=p_id;
  if c.sale_id is not null then perform reverse_sale(c.sale_id); update sales set note=concat_ws(' | ',note,p_reason) where id=c.sale_id; end if;
end $$;

-- ---------- report import ----------
-- p_lines: [{product_id, sold, prepaid, own_use, received, counted_balance, unit_price}]
--   sold    = quantity sold for money on the day (EXCLUDES prepaid collections)
--   prepaid = prepaid quantity collected; whatever the tracker already holds is not added again
create function import_report(p_shop uuid, p_date date, p_raw text, p_parsed jsonb, p_lines jsonb,
  p_confirm_additional boolean default false, p_adjust_to_count boolean default false) returns uuid
language plpgsql security definer set search_path=public as $$
declare rid uuid; sid uuid; psid uuid; l jsonb; pid uuid; tracked numeric; extra numeric; closing numeric; counted numeric;
begin
  perform need(p_shop,'admin','manager');
  if p_date > nairobi_today() then raise exception 'Report date cannot be in the future'; end if;
  perform pg_advisory_xact_lock(hashtext(p_shop::text || p_date::text));
  if not p_confirm_additional and exists(
    select 1 from sales s join sale_items i on i.sale_id=s.id, jsonb_array_elements(p_lines) x
    where s.shop_id=p_shop and s.sales_date=p_date and s.voided_at is null and s.source<>'prepaid'
      and not i.prepaid and i.product_id=(x->>'product_id')::uuid and coalesce((x->>'sold')::numeric,0)>0)
  then raise exception 'ALREADY_RECORDED: sales for these products already exist on this date'; end if;
  if not p_confirm_additional and exists(
    select 1 from stock_movements m, jsonb_array_elements(p_lines) x
    where m.shop_id=p_shop and m.movement_date=p_date and m.kind='received'
      and m.product_id=(x->>'product_id')::uuid and coalesce((x->>'received')::numeric,0)>0)
  then raise exception 'ALREADY_RECORDED: stock received for these products already exists on this date'; end if;
  begin
    insert into daily_reports(shop_id,report_date,raw_text,parsed,imported_by) values (p_shop,p_date,p_raw,p_parsed,auth.uid()) returning id into rid;
  exception when unique_violation then raise exception 'This exact report has already been imported'; end;
  for l in select * from jsonb_array_elements(p_lines) loop
    pid := (l->>'product_id')::uuid;
    -- first ever record for a product: take the report's opening figure as opening stock
    if (l->>'opening') is not null and not exists(select 1 from stock_movements where shop_id=p_shop and product_id=pid) then
      insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,report_id,note,created_by)
      values (p_shop,pid,p_date,'opening',(l->>'opening')::numeric,rid,'Opening stock from report',auth.uid());
    end if;
    if coalesce((l->>'received')::numeric,0) > 0 then
      insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,report_id,created_by)
      values (p_shop,pid,p_date,'received',(l->>'received')::numeric,rid,auth.uid());
    end if;
    if coalesce((l->>'sold')::numeric,0) > 0 then
      if sid is null then insert into sales(shop_id,sales_date,source,report_id,created_by) values (p_shop,p_date,'import',rid,auth.uid()) returning id into sid; end if;
      perform add_sale_line(sid,pid,(l->>'sold')::numeric,(l->>'unit_price')::numeric,'sale');
    end if;
    select coalesce(sum(c.quantity),0) into tracked from prepaid_collections c join prepaid_accounts a on a.id=c.account_id
      where c.shop_id=p_shop and c.collection_date=p_date and c.voided_at is null and a.product_id=pid;
    extra := coalesce((l->>'prepaid')::numeric,0) - tracked;
    if extra > 0 then
      if psid is null then insert into sales(shop_id,sales_date,source,report_id,created_by,note)
        values (p_shop,p_date,'import',rid,auth.uid(),'Prepaid collections from report, not linked to a customer') returning id into psid; end if;
      perform add_sale_line(psid,pid,extra,null,'prepaid_collection');
    end if;
    if coalesce((l->>'own_use')::numeric,0) > 0 then
      insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,report_id,note,created_by)
      values (p_shop,pid,p_date,'own_use',-(l->>'own_use')::numeric,rid,'From report',auth.uid());
    end if;
    counted := (l->>'counted_balance')::numeric;
    if p_adjust_to_count and counted is not null then
      select coalesce(sum(quantity),0) into closing from stock_movements where shop_id=p_shop and product_id=pid and movement_date<=p_date;
      if counted <> closing then
        insert into stock_movements(shop_id,product_id,movement_date,kind,quantity,report_id,note,created_by)
        values (p_shop,pid,p_date,'adjustment',counted-closing,rid,'Adjusted to counted balance in report',auth.uid());
      end if;
    end if;
  end loop;
  return rid;
end $$;

-- ---------- TENDE PAY (service role only: called by the Edge Function) ----------
create function ingest_tendepay(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare did uuid; sh shops; mid uuid; h text; ref text := upper(trim(p->>'reference')); amt numeric; at_ timestamptz; prev tendepay_transactions;
begin
  insert into devices(device_code,last_seen) values (p->>'device_id',now())
    on conflict (device_code) do update set last_seen=now() returning id into did;
  h := md5(coalesce(p->>'message',''));
  select * into sh from shops where tendepay_account=p->>'account_number' and active;
  if p->>'status' <> 'accepted' or sh.id is null then
    insert into webhook_uploads(device_id,shop_id,message_hash,message,status,error)
    values (did,sh.id,h,p->>'message', case when p->>'status'='held' then 'held' else 'rejected' end,
            coalesce(p->>'error','Account number is not a registered shop'))
    on conflict (message_hash) do update set attempts=webhook_uploads.attempts+1, last_received=now(),
      error=excluded.error, status=case when webhook_uploads.status in ('accepted','duplicate') then webhook_uploads.status else excluded.status end;
    return jsonb_build_object('ok',false,'error',coalesce(p->>'error','Account number is not a registered shop'));
  end if;
  amt := (p->>'amount')::numeric; at_ := (p->>'payment_datetime')::timestamptz;
  if ref is null or ref='' or amt is null or amt<=0 or at_ is null then return jsonb_build_object('ok',false,'error','Missing reference, amount or payment time'); end if;
  perform pg_advisory_xact_lock(hashtext(ref));
  select * into prev from tendepay_transactions where upper(reference)=ref;
  if prev.id is not null then
    if prev.amount <> amt or prev.shop_id <> sh.id then
      return jsonb_build_object('ok',false,'error','Reference already used with a different amount or account. Review manually');
    end if;
  else
    insert into money_in(shop_id,payment_date,source,amount,reference,note)
    values (sh.id,(at_ at time zone 'Africa/Nairobi')::date,'tendepay',amt,ref,p->>'customer_name') returning id into mid;
    insert into tendepay_transactions(shop_id,reference,amount,customer_name,paid_at,message,device_id,money_in_id)
    values (sh.id,ref,amt,p->>'customer_name',at_,p->>'message',did,mid);
  end if;
  insert into webhook_uploads(device_id,shop_id,message_hash,message,status)
  values (did,sh.id,h,p->>'message', case when prev.id is null then 'accepted' else 'duplicate' end)
  on conflict (message_hash) do update set attempts=webhook_uploads.attempts+1, last_received=now(), error=null,
    status=case when webhook_uploads.status='accepted' then 'accepted' else excluded.status end;
  update devices set last_success=now() where id=did;
  return jsonb_build_object('ok',true,'duplicate',prev.id is not null);
end $$;

create function device_heartbeat(p_code text, p_pending int, p_failed int) returns void language sql security definer set search_path=public as $$
  insert into devices(device_code,last_seen,pending_count,failed_count) values (p_code,now(),p_pending,p_failed)
  on conflict (device_code) do update set last_seen=now(), pending_count=excluded.pending_count, failed_count=excluded.failed_count;
$$;

-- ---------- administration ----------
create function save_product(p_id uuid, p_name text, p_size text, p_price numeric, p_low numeric, p_active boolean) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform need(null,'admin');
  if p_id is null then insert into products(name,size,price,low_stock,active,sort) values (p_name,p_size,p_price,p_low,p_active,(select coalesce(max(sort),0)+1 from products));
  else update products set name=p_name,size=p_size,price=p_price,low_stock=p_low,active=p_active where id=p_id; end if;
end $$;
create function set_user(p_user uuid, p_role app_role, p_active boolean, p_shops uuid[]) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform need(null,'admin');
  if p_user = auth.uid() and (p_role<>'admin' or not p_active) then raise exception 'You cannot remove your own admin access'; end if;
  update user_profiles set role=p_role, active=p_active where id=p_user;
  delete from user_shops where user_id=p_user;
  insert into user_shops(user_id,shop_id) select p_user, unnest(coalesce(p_shops,'{}'));
end $$;
