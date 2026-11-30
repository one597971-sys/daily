\pset footer off
create function public.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function public.fails(q text, like_ text, label text) returns void language plpgsql as $$
begin begin execute q; exception when others then if sqlerrm ilike '%'||like_||'%' then raise notice 'PASS: %',label; return; end if; raise exception 'FAIL: % (got: %)',label,sqlerrm; end; raise exception 'FAIL: % (no error)',label; end $$;
grant execute on function public.ok, public.fails to authenticated, service_role;
begin;
insert into auth.users values ('00000000-0000-0000-0000-0000000000a1','admin@test'),('00000000-0000-0000-0000-0000000000b2','kiamumbi@test');
update user_profiles set role='admin', active=true where email='admin@test';
update user_profiles set active=true where email='kiamumbi@test';
insert into user_shops select '00000000-0000-0000-0000-0000000000b2', id from shops where name='Kiamumbi Shop';
create temp table v as select (select id from shops where tendepay_account='19460') k, (select id from shops where tendepay_account='19461') m,
  (select id from products where name='Fresh milk') milk, nairobi_today() d;
grant select on v to authenticated, service_role;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);

-- P&L examples from the specification
select record_stock(k,milk,d-1,'opening',200,null,gen_random_uuid()) from v;
select record_sale(k,d,jsonb_build_array(jsonb_build_object('product_id',milk,'quantity',10)),'11111111-1111-1111-1111-111111111111') from v;
select record_sale(k,d,jsonb_build_array(jsonb_build_object('product_id',milk,'quantity',10)),'11111111-1111-1111-1111-111111111111') from v;
select record_money(k,d,'cash',1000,null,null,gen_random_uuid()) from v;
select ok((select sales=750 and money_in=1000 and pnl=250 from daily_totals(k,d,d)),'P&L = Money In - Sales; repeated submit counted once') from v;
select ok((select closing=190 from stock_position(k,d) s where s.product_id=v.milk),'sale deducts stock once') from v;

-- price change does not rewrite history
select save_product(milk,'Fresh milk','1L',80,10,true) from v;
select ok((select sales=750 from daily_totals(k,d,d)),'history keeps old price') from v;
select save_product(milk,'Fresh milk','1L',75,10,true) from v;

-- prepaid: money counted on payment date, sale + stock on collection date
select save_customer(null,k,'TEST Customer','','') from v;
select create_prepaid(k,(select id from customers limit 1),milk,1.5,d-1,d+4,null,690,d-1,'cash',null,gen_random_uuid()) from v;
select record_collection((select id from prepaid_accounts),d,'collected',1.5) from v;
select ok((select money_in=1000 and sales=750 from daily_totals(k,d,d)),'advance collection adds neither sales nor Money In') from v;
select ok((select money_in=690 from daily_totals(k,d-1,d-1)),'advance stays on payment date') from v;
select ok((select balance=577.50 and status='Partially collected' from prepaid_summary(k,d)),'prepaid balance reduces') from v;
select ok((select closing=188.5 and prepaid=1.5 from stock_position(k,d) s where s.product_id=v.milk),'prepaid stock deducted once') from v;
select fails(format('select record_collection(%L,%L,''collected'',1.5)',(select id from prepaid_accounts),d),'already recorded','no double collection') from v;
select void_collection((select id from prepaid_collections),'test');
select ok((select closing=190 from stock_position(k,d) s where s.product_id=v.milk) and (select balance=690 from prepaid_summary(k,d)),'cancelled collection restores stock and balance') from v;

-- editing and cancelling sales
select edit_sale_item((select i.id from sale_items i join sales s on s.id=i.sale_id where s.source='manual'),8,'miscount');
select ok((select sales=600 from daily_totals(k,d,d)) and (select closing=192 from stock_position(k,d) s where s.product_id=v.milk),'edit updates sales and stock') from v;
select void_sale((select id from sales where source='manual'),'test');
select ok((select sales=0 from daily_totals(k,d,d)) and (select closing=200 from stock_position(k,d) s where s.product_id=v.milk),'cancel restores stock') from v;

-- report import: duplicates and prepaid not counted twice
select record_collection((select id from prepaid_accounts),d,'collected',1.5) from v;
select import_report(k,d,'TEST report',  '{}', jsonb_build_array(jsonb_build_object('product_id',milk,'sold',45,'prepaid',5,'counted_balance',100)),false,false) from v;
select ok((select sales=3375 from daily_totals(k,d,d)),'report: sales exclude 5L paid in advance') from v;
select fails(format('select import_report(%L,%L,''TEST report'',''{}'',''[]'')',k,d),'already been imported','same report refused') from v;
select fails(format('select import_report(%L,%L,''TEST other'',''{}'',%L)',k,d,jsonb_build_array(jsonb_build_object('product_id',milk,'sold',1))),'ALREADY_RECORDED','overlapping sales need confirmation') from v;

-- report first, tracker second: still counted once
select import_report(k,d-1,'TEST earlier report','{}',jsonb_build_array(jsonb_build_object('product_id',milk,'prepaid',5)),false,false) from v;
select record_collection((select id from prepaid_accounts),d-1,'collected',1.5) from v;
select ok((select sales=0 from daily_totals(k,d-1,d-1)) and (select prepaid=5 from stock_position(k,d-1) s where s.product_id=v.milk),'tracker after import does not double count') from v;

-- first import of a product seeds its opening stock
select import_report(m,d,'TEST seed','{}',jsonb_build_array(jsonb_build_object('product_id',(select id from products where name='Mala' and size='500ml'),'opening',20,'sold',5)),false,false) from v;
select ok((select closing=15 from stock_position(m,d) s where s.product='Mala 500ml'),'report opening seeds new stock') from v;

-- paid in advance is deducted from the day's sales; stock loses the full total
select record_stock(m,milk,d-2,'opening',100,null,gen_random_uuid()) from v;
select record_sale(m,d,jsonb_build_array(jsonb_build_object('product_id',milk,'quantity',50,'prepaid',5)),gen_random_uuid()) from v;
select ok((select sales=3675 from daily_totals(m,d,d)),'50L issued - 5L advance = KES 3375 (plus earlier KES 300 mala)') from v;
select ok((select closing=50 and prepaid=5 and sold=45 from stock_position(m,d) s where s.product_id=v.milk),'stock loses all 50L') from v;
select fails(format('select record_sale(%L,%L,%L,gen_random_uuid())',m,d,jsonb_build_array(jsonb_build_object('product_id',milk,'quantity',1,'prepaid',2))),'more than the total','advance cannot exceed total') from v;

-- transfers
select record_stock(k,milk,d,'transfer',5,'move',gen_random_uuid(),m) from v;
select ok((select closing=55 from stock_position(m,d) s where s.product_id=v.milk),'transfer arrives at other shop') from v;

-- security
select fails('insert into money_in(shop_id,payment_date,source,amount) select k,d,''cash'',5 from v','permission denied','no direct table writes');
select fails('select ingest_tendepay(''{}'')','permission denied','users cannot inject TENDE PAY');
select fails(format('select record_money(%L,%L,''tendepay'',5,null,null,gen_random_uuid())',k,d),'only by the webhook','no manual TENDE PAY') from v;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b2',true);
select ok((select count(*)=0 from sales,v where shop_id=v.k) and (select count(*)=1 from shops),'RLS hides the other shop');
select fails(format('select record_money(%L,%L,''cash'',5,null,null,gen_random_uuid())',k,d),'access to this shop','cannot write to other shop') from v;
select fails(format('select record_stock(%L,%L,%L,''adjustment'',5,''x'',gen_random_uuid())',m,milk,d),'role does not allow','attendant cannot adjust stock') from v;
reset role;

-- webhook ingestion (service role); synthetic TEST values
set local role service_role;
create temp table p as select jsonb_build_object('status','accepted','device_id','TEST-DEVICE','account_number','19460','reference','TESTREF1','amount',100,
  'message','TEST ONLY message','payment_datetime','2026-01-15T23:30:00+03:00') j;
select ok(ingest_tendepay(j)='{"ok":true,"duplicate":false}','webhook accepts') from p;
select ok(ingest_tendepay(j)='{"ok":true,"duplicate":true}','webhook duplicate acknowledged') from p;
select ok((ingest_tendepay(j||'{"amount":999}')->>'ok')='false','conflicting reuse of a reference rejected') from p;
select ok((ingest_tendepay(j||'{"account_number":"111","reference":"X2","message":"TEST other"}')->>'ok')='false','unknown account rejected') from p;
select ok((ingest_tendepay(j||'{"status":"held","error":"no parser","message":"TEST held"}')->>'ok')='false','unparsed message held') from p;
reset role;
select ok((select count(*)=1 and sum(amount)=100 and min(payment_date)='2026-01-15' from money_in where source='tendepay'),'counted exactly once on Nairobi date');
select ok((select count(*)>0 from audit_logs where action='UPDATE'),'audit trail written');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
select ok(jsonb_typeof(dashboard(null,nairobi_today())->'periods')='object','dashboard runs');
select ok(bool_and(jsonb_typeof(app_report(x,null,nairobi_today()-30,nairobi_today()))='array'),'all reports run')
  from unnest(array['sales','money_in','tendepay','stock_movements','stock_balances','prepaid_accounts','prepaid_payments','prepaid_collections','pnl','daily_money','daily_sales','weekly','monthly','shop_comparison','customer_activity']) x;
rollback;
