-- ALMA Daily Sales Assistant: schema
create type app_role as enum ('admin','manager','attendant');

create table shops (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  tendepay_account text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  size text not null,
  price numeric(12,2) not null check (price > 0),
  low_stock numeric(12,3) not null default 10 check (low_stock >= 0),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name, size)
);
create table user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role app_role not null default 'attendant',
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create table user_shops (
  user_id uuid not null references user_profiles(id) on delete cascade,
  shop_id uuid not null references shops(id) on delete cascade,
  primary key (user_id, shop_id)
);
create table customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  name text not null check (length(trim(name)) > 0),
  phone text,
  notes text,
  created_at timestamptz not null default now(),
  unique (id, shop_id)
);
create table daily_reports (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  report_date date not null,
  raw_text text not null,
  text_hash text generated always as (md5(lower(regexp_replace(raw_text,'\s+','','g')))) stored,
  parsed jsonb not null,
  imported_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
-- the same report text can never be imported twice for a shop
create unique index daily_reports_once on daily_reports (shop_id, text_hash) where voided_at is null;

create table sales (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  sales_date date not null,
  source text not null check (source in ('manual','import','prepaid')),
  report_id uuid references daily_reports(id),
  request_id uuid unique,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create table sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id),
  shop_id uuid not null references shops(id),
  product_id uuid not null references products(id),
  quantity numeric(12,3) not null check (quantity >= 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  total numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  prepaid boolean not null default false     -- paid in advance: leaves stock, NOT part of the day's sales
);
create table money_in (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  payment_date date not null,
  source text not null check (source in ('tendepay','cash','other')),
  amount numeric(14,2) not null check (amount > 0),
  reference text,
  customer_id uuid references customers(id),
  note text,
  request_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create unique index money_in_ref on money_in (shop_id, source, upper(reference)) where reference is not null and voided_at is null;

create table devices (
  id uuid primary key default gen_random_uuid(),
  device_code text not null unique,
  last_seen timestamptz,
  last_success timestamptz,
  pending_count int not null default 0,
  failed_count int not null default 0
);
create table tendepay_transactions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  reference text not null,
  amount numeric(14,2) not null check (amount > 0),
  customer_name text,
  paid_at timestamptz not null,
  message text not null,
  device_id uuid references devices(id),
  money_in_id uuid not null references money_in(id),
  created_at timestamptz not null default now()
);
-- TENDE PAY references are unique across the whole business
create unique index tendepay_reference on tendepay_transactions (upper(reference));

create table webhook_uploads (
  id uuid primary key default gen_random_uuid(),
  device_id uuid references devices(id),
  shop_id uuid references shops(id),
  message_hash text not null unique,
  message text not null,
  status text not null check (status in ('accepted','duplicate','held','rejected')),
  error text,
  attempts int not null default 1,
  first_received timestamptz not null default now(),
  last_received timestamptz not null default now()
);

create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  product_id uuid not null references products(id),
  movement_date date not null,
  kind text not null check (kind in ('opening','received','transfer_in','transfer_out','wastage','own_use','adjustment','sale','prepaid_collection')),
  quantity numeric(12,3) not null,          -- signed: + adds stock, - removes
  sale_item_id uuid references sale_items(id),
  transfer_id uuid,
  report_id uuid references daily_reports(id),
  request_id uuid unique,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index stock_one_opening on stock_movements (shop_id, product_id) where kind = 'opening';

create table prepaid_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  customer_id uuid not null,
  product_id uuid not null references products(id),
  amount_paid numeric(14,2) not null check (amount_paid > 0),
  unit_price numeric(12,2) not null check (unit_price > 0),
  qty_per_day numeric(12,3) not null check (qty_per_day > 0),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  money_in_id uuid not null unique references money_in(id),
  request_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  foreign key (customer_id, shop_id) references customers (id, shop_id)
);
create table prepaid_collections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references prepaid_accounts(id),
  shop_id uuid not null references shops(id),
  collection_date date not null,
  status text not null check (status in ('collected','missed')),
  quantity numeric(12,3) not null check ((status='collected' and quantity > 0) or (status='missed' and quantity = 0)),
  sale_id uuid references sales(id),
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create unique index prepaid_one_per_day on prepaid_collections (account_id, collection_date) where voided_at is null;

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  row_id uuid,
  shop_id uuid,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  user_id uuid,
  at timestamptz not null default now()
);

create index on sales (shop_id, sales_date);
create index on sale_items (sale_id);
create index on sale_items (product_id);
create index on money_in (shop_id, payment_date);
create index on stock_movements (shop_id, product_id, movement_date);
create index on tendepay_transactions (shop_id, paid_at);
create index on customers (shop_id, name);
create index on prepaid_accounts (shop_id, start_date, end_date);
create index on audit_logs (shop_id, at desc);

insert into shops (name, tendepay_account) values ('Karura Shop','19460'), ('Kiamumbi Shop','19461');
insert into products (name, size, price, sort) values
 ('Fresh milk','1L',75,1), ('Yoghurt','250ml',40,2), ('Yoghurt','300ml',50,3),
 ('Yoghurt','500ml',80,4), ('Mala','250ml',30,5), ('Mala','500ml',60,6);
