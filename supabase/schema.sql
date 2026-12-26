-- Ifaniwura Limited — inventory schema for Supabase (Postgres).
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to run again: it only creates what is missing and replaces functions.
--
-- The rule this whole schema serves: stock on hand is never typed in. It is the
-- sum of dated, attributed movements (received, sold, returned, damaged,
-- transferred, adjusted) at one store. Movements cannot be edited or deleted
-- through the app, so a wrong entry is corrected with a new "adjust" line and
-- the history always explains the count.

-- ── Stores ─────────────────────────────────────────────────────────────────
create table if not exists public.locations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  currency   text not null default 'NGN' check (currency in ('NGN', 'GBP', 'USD', 'EUR')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.locations (name, currency) values
  ('Lagos', 'NGN'), ('Abuja', 'NGN'), ('UK', 'GBP')
on conflict (name) do nothing;

-- ── People ─────────────────────────────────────────────────────────────────
-- Staff belong to one store and record stock only there; owners work anywhere.
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  role        text not null default 'staff' check (role in ('owner', 'staff')),
  location_id uuid references public.locations (id),
  created_at  timestamptz not null default now()
);

-- Patient records are health data: only the owner and staff the owner allows.
alter table public.profiles add column if not exists can_see_patients boolean not null default false;

-- Every new login gets a staff profile with no store. Make yourself owner with:
--   update public.profiles set role = 'owner' where id =
--     (select id from auth.users where email = 'you@example.com');
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner');
$$;

-- A member is an owner, or staff the owner has assigned to a store. A new
-- login is not a member until then, so an account created by anyone other
-- than the owner (if sign-ups were ever left open) can read nothing.
create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'owner' or location_id is not null)
  );
$$;

-- May the signed-in person record stock at this store?
create or replace function public.can_work_at(loc uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'owner' or location_id = loc)
  );
$$;

-- Your own profile: you may set your name, never your role or store.
create or replace function public.guard_profile_change()
returns trigger language plpgsql as $$
begin
  -- No app login: the SQL Editor or a service key, i.e. the database admin.
  if auth.uid() is null then return new; end if;
  if (new.role is distinct from old.role or new.location_id is distinct from old.location_id
      or new.can_see_patients is distinct from old.can_see_patients)
     and not public.is_owner() then
    raise exception 'Only the owner can change roles and stores' using errcode = '42501';
  end if;
  if new.role is distinct from old.role and old.id = auth.uid() and old.role = 'owner' then
    raise exception 'You cannot remove your own owner role' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard_role on public.profiles;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile_change();

-- ── Products ───────────────────────────────────────────────────────────────
-- Two kinds share this table: a "product" is something you make or buy and
-- sell; a "material" is something used up to make products (fabric, beads,
-- oil, packaging). Both are counted the same way, per store.
--
-- cost_price is in Naira so all stock is valued in one currency. It is the
-- average cost of what is on hand, and it updates itself: receiving stock at a
-- cost, or making a batch, blends the new cost into it. Selling prices are kept
-- per currency: Nigerian stores sell in ₦, the UK in £.
create table if not exists public.products (
  id             uuid primary key default gen_random_uuid(),
  sku            text not null unique,
  name           text not null,
  category       text not null default '',
  unit           text not null default 'pcs',
  kind           text not null default 'product' check (kind in ('product', 'material')),
  cost_price     numeric(14, 4) not null default 0 check (cost_price >= 0),
  sell_price     numeric(14, 2) not null default 0 check (sell_price >= 0),
  sell_price_gbp numeric(14, 2) not null default 0 check (sell_price_gbp >= 0),
  reorder_level  numeric(14, 3) not null default 0 check (reorder_level >= 0),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) default auth.uid()
);

create index if not exists products_name_idx on public.products (lower(name));

-- ── Exchange rates ─────────────────────────────────────────────────────────
-- Naira per unit of a foreign currency, set by the owner. Each sale and each
-- expense keeps the rate of its day, so changing the rate never rewrites past
-- profit.
-- A photo of the product or material (a public link in Storage, see the end).
alter table public.products add column if not exists image_url text;

create table if not exists public.exchange_rates (
  currency     text primary key check (currency in ('GBP', 'USD', 'EUR')),
  ngn_per_unit numeric(14, 4) not null check (ngn_per_unit > 0),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references public.profiles (id) default auth.uid()
);

create or replace function public.ngn_rate(cur text)
returns numeric language sql stable security definer set search_path = public as $$
  select case when cur = 'NGN' then 1::numeric
              else (select ngn_per_unit from public.exchange_rates where currency = cur) end;
$$;

-- ── Recipes: the materials one finished item uses ──────────────────────────
create table if not exists public.product_materials (
  product_id  uuid not null references public.products (id) on delete cascade,
  material_id uuid not null references public.products (id) on delete restrict,
  quantity    numeric(14, 3) not null check (quantity > 0),
  primary key (product_id, material_id),
  check (product_id <> material_id)
);

create or replace function public.guard_recipe_line()
returns trigger language plpgsql as $$
begin
  if (select kind from public.products where id = new.product_id) <> 'product' then
    raise exception 'Only a product can have a recipe' using errcode = '23514';
  end if;
  if (select kind from public.products where id = new.material_id) <> 'material' then
    raise exception 'A recipe can only use materials' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists recipe_line_guard on public.product_materials;
create trigger recipe_line_guard
  before insert or update on public.product_materials
  for each row execute function public.guard_recipe_line();

-- A product in a recipe cannot quietly become the other kind.
create or replace function public.guard_product_kind()
returns trigger language plpgsql as $$
begin
  if new.kind is distinct from old.kind and exists (
    select 1 from public.product_materials where product_id = old.id or material_id = old.id) then
    raise exception 'Remove % from recipes before changing whether it is a product or a material', old.name
      using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists product_kind_guard on public.products;
create trigger product_kind_guard
  before update on public.products
  for each row execute function public.guard_product_kind();

-- ── Production runs: one batch made at one store ───────────────────────────
-- What the batch cost: the materials it used (at their average cost), plus the
-- labour and other costs entered for it. unit_cost becomes the cost of each
-- item made, so selling one later counts the right cost.
create table if not exists public.production_runs (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products (id) on delete restrict,
  location_id    uuid not null references public.locations (id),
  quantity       numeric(14, 3) not null check (quantity > 0),
  materials_cost numeric(14, 2) not null check (materials_cost >= 0),
  labour_cost    numeric(14, 2) not null default 0 check (labour_cost >= 0),
  other_cost     numeric(14, 2) not null default 0 check (other_cost >= 0),
  unit_cost      numeric(14, 4) not null check (unit_cost >= 0),
  note           text not null default '',
  created_by     uuid not null references public.profiles (id),
  created_at     timestamptz not null default now()
);

create index if not exists production_runs_created_idx on public.production_runs (created_at desc);

-- ── Transfers between stores ───────────────────────────────────────────────
-- Sending takes the stock out of the origin at once; it is added to the
-- destination only when someone there confirms it arrived. Until then it is
-- "in transit" and counted in neither store.
create table if not exists public.transfers (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references public.products (id) on delete restrict,
  from_location_id uuid not null references public.locations (id),
  to_location_id   uuid not null references public.locations (id),
  quantity         numeric(14, 3) not null check (quantity > 0),
  status           text not null default 'in_transit' check (status in ('in_transit', 'received', 'cancelled')),
  note             text not null default '',
  sent_by          uuid not null references public.profiles (id),
  sent_at          timestamptz not null default now(),
  closed_by        uuid references public.profiles (id),
  closed_at        timestamptz,
  check (from_location_id <> to_location_id)
);

create index if not exists transfers_open_idx on public.transfers (status, sent_at desc);

-- ── Movements (the ledger) ─────────────────────────────────────────────────
-- quantity is signed: + adds stock, − removes it. The kind fixes the sign so
-- a "sale" can never add stock by a typo. unit_price is in the store's currency
-- (what a customer paid, or what a delivery cost). unit_cost is the ₦ cost of
-- one unit at that moment and fx_rate the ₦ value of the store's currency that
-- day; the database fills both in, so profit never depends on today's numbers.
create table if not exists public.stock_movements (
  id          bigint generated always as identity primary key,
  product_id  uuid not null references public.products (id) on delete restrict,
  location_id uuid not null references public.locations (id),
  kind        text not null check (kind in ('opening', 'receive', 'sale', 'return', 'damage', 'adjust', 'transfer_out', 'transfer_in', 'produce', 'consume')),
  quantity    numeric(14, 3) not null check (quantity <> 0),
  unit_price  numeric(14, 2),
  unit_cost   numeric(14, 4),
  fx_rate     numeric(14, 4),
  transfer_id uuid references public.transfers (id),
  production_id uuid references public.production_runs (id),
  note        text not null default '',
  created_by  uuid not null references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint sign_matches_kind check (
    (kind in ('opening', 'receive', 'return', 'transfer_in', 'produce') and quantity > 0) or
    (kind in ('sale', 'damage', 'transfer_out', 'consume') and quantity < 0) or
    (kind = 'adjust')
  ),
  constraint transfer_lines_name_transfer check ((kind like 'transfer%') = (transfer_id is not null)),
  constraint production_lines_name_run check ((kind in ('produce', 'consume')) = (production_id is not null))
);

create index if not exists movements_product_idx on public.stock_movements (product_id, location_id, created_at desc);
create index if not exists movements_created_idx on public.stock_movements (created_at desc);

-- Undo: a mistake is reversed by a line of the same kind and opposite quantity
-- that names the line it reverses. Both stay in the history and cancel out.
alter table public.stock_movements add column if not exists reverses bigint references public.stock_movements (id);
create unique index if not exists movements_reverses_idx on public.stock_movements (reverses) where reverses is not null;
alter table public.stock_movements drop constraint if exists sign_matches_kind;
alter table public.stock_movements add constraint sign_matches_kind check (
  reverses is not null or
  (kind in ('opening', 'receive', 'return', 'transfer_in', 'produce') and quantity > 0) or
  (kind in ('sale', 'damage', 'transfer_out', 'consume') and quantity < 0) or
  (kind = 'adjust')
);
alter table public.production_runs add column if not exists undone_at timestamptz;
alter table public.production_runs add column if not exists undone_by uuid references public.profiles (id);
alter table public.production_runs add column if not exists undo_reason text not null default '';

-- Every new ledger line passes through here. It
--  1. refuses a line at a store the person does not work at;
--  2. refuses to take a store below zero (the item's row is locked first, so
--     two staff selling the last one at the same moment cannot both succeed);
--  3. stamps the line with the item's ₦ cost and the day's exchange rate;
--  4. for stock coming in at a known cost (a delivery, opening stock, a batch
--     made), blends that cost into the item's average cost.
-- It runs with the database's rights so staff can move the average cost, which
-- they cannot edit by hand.
create or replace function public.check_stock_not_negative()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  item     public.products;
  on_hand  numeric;
  held     numeric;
  incoming numeric;
begin
  if auth.uid() is not null and not public.can_work_at(new.location_id) then
    raise exception 'You can only record stock at your own store' using errcode = '42501';
  end if;
  select * into item from public.products where id = new.product_id for update;
  select coalesce(sum(quantity), 0) into on_hand
    from public.stock_movements
   where product_id = new.product_id and location_id = new.location_id;
  if on_hand + new.quantity < 0 then
    raise exception 'Not enough stock of % at this store: % % on hand, needs %',
      item.name, trim_scale(on_hand), item.unit, trim_scale(-new.quantity) using errcode = 'P0001';
  end if;

  -- An undo line carries the original's prices, and takes its quantity back out
  -- of (or puts it back into) the average cost at the original's cost.
  if new.reverses is not null then
    select unit_price, unit_cost, fx_rate into new.unit_price, new.unit_cost, new.fx_rate
      from public.stock_movements where id = new.reverses;
    select coalesce(sum(quantity), 0) into held from public.stock_movements where product_id = item.id;
    held := greatest(held + coalesce((select sum(quantity) from public.transfers
                                       where product_id = item.id and status = 'in_transit'), 0), 0);
    if new.unit_cost is not null and held + new.quantity > 0 then
      update public.products
         set cost_price = greatest(round((held * item.cost_price + new.quantity * new.unit_cost) / (held + new.quantity), 4), 0)
       where id = item.id;
    end if;
    return new;
  end if;

  new.fx_rate := public.ngn_rate((select currency from public.locations where id = new.location_id));
  -- The ₦ cost of what is coming in, when it is known. A batch's cost is set by
  -- record_production (the only way to write one); a delivery's from its price.
  incoming := case
    when new.kind = 'produce' then new.unit_cost
    when new.kind in ('receive', 'opening') and new.unit_price is not null then new.unit_price * new.fx_rate
  end;
  if incoming is null then
    new.unit_cost := item.cost_price;
  else
    new.unit_cost := incoming;
    -- Everything already owned, in every store and in transit.
    select coalesce(sum(quantity), 0) into held from public.stock_movements where product_id = item.id;
    held := greatest(held + coalesce((select sum(quantity) from public.transfers
                                       where product_id = item.id and status = 'in_transit'), 0), 0);
    update public.products
       set cost_price = round((held * item.cost_price + new.quantity * incoming) / (held + new.quantity), 4)
     where id = item.id;
  end if;
  return new;
end $$;

drop trigger if exists stock_not_negative on public.stock_movements;
create trigger stock_not_negative
  before insert on public.stock_movements
  for each row execute function public.check_stock_not_negative();

-- ── Transfer actions ───────────────────────────────────────────────────────
-- Run as functions so the transfer row and its ledger line are written
-- together or not at all.
drop function if exists public.send_transfer(uuid, uuid, uuid, integer, text);
create or replace function public.send_transfer(p_product uuid, p_from uuid, p_to uuid, p_quantity numeric, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare t_id uuid;
begin
  if not public.can_work_at(p_from) then
    raise exception 'You can only send stock from your own store' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be above 0' using errcode = '22023';
  end if;
  insert into public.transfers (product_id, from_location_id, to_location_id, quantity, note, sent_by)
  values (p_product, p_from, p_to, p_quantity, coalesce(p_note, ''), auth.uid())
  returning id into t_id;
  insert into public.stock_movements (product_id, location_id, kind, quantity, transfer_id, note, created_by)
  values (p_product, p_from, 'transfer_out', -p_quantity, t_id, coalesce(p_note, ''), auth.uid());
  return t_id;
end $$;

-- Receive at the destination, or cancel (owner only) and put it back at the origin.
create or replace function public.close_transfer(p_transfer uuid, p_receive boolean)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers;
begin
  select * into t from public.transfers where id = p_transfer for update;
  if not found then raise exception 'Transfer not found'; end if;
  if t.status <> 'in_transit' then
    raise exception 'This transfer was already %', t.status using errcode = 'P0001';
  end if;
  if p_receive and not public.can_work_at(t.to_location_id) then
    raise exception 'Only the receiving store can confirm it arrived' using errcode = '42501';
  end if;
  if not p_receive and not public.is_owner() then
    raise exception 'Only the owner can cancel a transfer' using errcode = '42501';
  end if;
  update public.transfers
     set status = case when p_receive then 'received' else 'cancelled' end,
         closed_by = auth.uid(), closed_at = now()
   where id = p_transfer;
  insert into public.stock_movements (product_id, location_id, kind, quantity, transfer_id, note, created_by)
  values (t.product_id, case when p_receive then t.to_location_id else t.from_location_id end,
          'transfer_in', t.quantity, t.id,
          case when p_receive then 'Received' else 'Transfer cancelled, returned to stock' end, auth.uid());
end $$;

revoke all on function public.send_transfer(uuid, uuid, uuid, numeric, text) from public, anon;
revoke all on function public.close_transfer(uuid, boolean) from public, anon;
grant execute on function public.send_transfer(uuid, uuid, uuid, numeric, text) to authenticated;
grant execute on function public.close_transfer(uuid, boolean) to authenticated;

-- ── Making a batch ─────────────────────────────────────────────────────────
-- Takes the recipe's materials out of the store's stock and adds the finished
-- items, all at once or not at all. Anyone who works at the store may record it.
create or replace function public.record_production(
  p_product uuid, p_location uuid, p_quantity numeric,
  p_labour numeric default 0, p_other numeric default 0, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  item   public.products;
  run_id uuid;
  mats   numeric;
  each_  numeric;
  line   record;
begin
  if not public.can_work_at(p_location) then
    raise exception 'You can only record production at your own store' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be above 0' using errcode = '22023';
  end if;
  if coalesce(p_labour, 0) < 0 or coalesce(p_other, 0) < 0 then
    raise exception 'Costs cannot be negative' using errcode = '22023';
  end if;
  select * into item from public.products where id = p_product;
  if not found or item.kind <> 'product' then
    raise exception 'Only a finished product can be made' using errcode = '22023';
  end if;
  if not item.active then
    raise exception 'This product is archived' using errcode = '22023';
  end if;

  select coalesce(sum(round(pm.quantity * p_quantity, 3) * m.cost_price), 0) into mats
    from public.product_materials pm join public.products m on m.id = pm.material_id
   where pm.product_id = p_product;
  each_ := (mats + coalesce(p_labour, 0) + coalesce(p_other, 0)) / p_quantity;

  insert into public.production_runs (product_id, location_id, quantity, materials_cost, labour_cost, other_cost, unit_cost, note, created_by)
  values (p_product, p_location, p_quantity, round(mats, 2), coalesce(p_labour, 0), coalesce(p_other, 0), round(each_, 4), coalesce(p_note, ''), auth.uid())
  returning id into run_id;

  for line in
    select pm.material_id, round(pm.quantity * p_quantity, 3) as need
      from public.product_materials pm join public.products m on m.id = pm.material_id
     where pm.product_id = p_product order by m.name
  loop
    insert into public.stock_movements (product_id, location_id, kind, quantity, production_id, note, created_by)
    values (line.material_id, p_location, 'consume', -line.need, run_id,
            'Used to make ' || trim_scale(p_quantity) || ' ' || item.unit || ' of ' || item.name, auth.uid());
  end loop;

  insert into public.stock_movements (product_id, location_id, kind, quantity, unit_cost, production_id, note, created_by)
  values (p_product, p_location, 'produce', p_quantity, round(each_, 4), run_id, coalesce(p_note, ''), auth.uid());
  return run_id;
end $$;

-- Replace a product's whole recipe in one step (owner only).
-- p_lines: [{"material_id": "...", "quantity": 1.5}, ...]
create or replace function public.set_recipe(p_product uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change a recipe' using errcode = '42501';
  end if;
  delete from public.product_materials where product_id = p_product;
  insert into public.product_materials (product_id, material_id, quantity)
  select p_product, (l ->> 'material_id')::uuid, (l ->> 'quantity')::numeric
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l;
end $$;

-- ── Sales and receipts ─────────────────────────────────────────────────────
-- The letterhead each store prints at the top of its receipts, and a closing line.
alter table public.locations add column if not exists address        text not null default '';
alter table public.locations add column if not exists phone          text not null default '';
alter table public.locations add column if not exists receipt_footer text not null default '';
-- A second letterhead line: email, website, RC number.
alter table public.locations add column if not exists letterhead     text not null default '';

-- One receipt per sale, numbered 1, 2, 3… at each store. Its lines are the
-- sale movements that carry its id. Written only by record_sale.
create table if not exists public.receipts (
  id             uuid primary key default gen_random_uuid(),
  location_id    uuid not null references public.locations (id),
  number         integer not null check (number > 0),
  customer_name  text not null default '',
  customer_phone text not null default '',
  payment_method text not null default 'cash' check (payment_method in ('cash', 'transfer', 'card', 'other')),
  total          numeric(14, 2) not null default 0,
  currency       text not null,
  note           text not null default '',
  created_by     uuid not null references public.profiles (id) default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (location_id, number)
);
create index if not exists receipts_location_idx on public.receipts (location_id, created_at desc);

alter table public.stock_movements add column if not exists receipt_id uuid references public.receipts (id);
alter table public.stock_movements drop constraint if exists receipt_lines_are_sales;
alter table public.stock_movements add constraint receipt_lines_are_sales check ((kind = 'sale') = (receipt_id is not null));
create index if not exists movements_receipt_idx on public.stock_movements (receipt_id) where receipt_id is not null;

-- Sell one or more items at a store and write their receipt, all together or
-- not at all (one item short of stock and nothing is recorded).
-- p_lines: [{"product_id": "...", "quantity": 2, "unit_price": 15000}, ...]
create or replace function public.record_sale(
  p_location uuid, p_lines jsonb,
  p_customer_name text default '', p_customer_phone text default '',
  p_payment text default 'cash', p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  store   public.locations;
  item    public.products;
  r_id    uuid;
  next_no integer;
  line    jsonb;
  q       numeric;
  price   numeric;
  sum_    numeric := 0;
begin
  if not public.can_work_at(p_location) then
    raise exception 'You can only record sales at your own store' using errcode = '42501';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'A sale needs at least one item' using errcode = '22023';
  end if;
  -- Locking the store row hands out receipt numbers one at a time.
  select * into store from public.locations where id = p_location for update;
  if not found then raise exception 'Store not found' using errcode = '22023'; end if;
  select coalesce(max(number), 0) + 1 into next_no from public.receipts where location_id = p_location;

  insert into public.receipts (location_id, number, customer_name, customer_phone, payment_method, currency, note, created_by)
  values (p_location, next_no, trim(coalesce(p_customer_name, '')), trim(coalesce(p_customer_phone, '')),
          coalesce(p_payment, 'cash'), store.currency, coalesce(p_note, ''), auth.uid())
  returning id into r_id;

  for line in select * from jsonb_array_elements(p_lines) loop
    q := (line ->> 'quantity')::numeric;
    price := (line ->> 'unit_price')::numeric;
    select * into item from public.products where id = (line ->> 'product_id')::uuid;
    if not found then raise exception 'Product not found' using errcode = '22023'; end if;
    if item.kind <> 'product' then
      raise exception '% is a material; only products are sold', item.name using errcode = '22023';
    end if;
    if not item.active then raise exception '% is archived', item.name using errcode = '22023'; end if;
    if q is null or q <= 0 or q <> trunc(q) then
      raise exception 'Sell % in whole numbers above 0', item.name using errcode = '22023';
    end if;
    if price is null or price < 0 then
      raise exception 'Enter a price for %', item.name using errcode = '22023';
    end if;
    insert into public.stock_movements (product_id, location_id, kind, quantity, unit_price, receipt_id, note, created_by)
    values (item.id, p_location, 'sale', -q, price, r_id, coalesce(p_note, ''), auth.uid());
    sum_ := sum_ + round(q * price, 2);
  end loop;

  update public.receipts set total = sum_ where id = r_id;
  return r_id;
end $$;

revoke all on function public.record_sale(uuid, jsonb, text, text, text, text) from public, anon;
grant execute on function public.record_sale(uuid, jsonb, text, text, text, text) to authenticated;

-- ── Overheads ──────────────────────────────────────────────────────────────
-- Running costs that are not part of any one item: rent, salaries, power,
-- transport. A store, or none for the whole company. Owner only.
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  spent_on    date not null default current_date,
  category    text not null check (length(trim(category)) > 0),
  amount      numeric(14, 2) not null check (amount > 0),
  currency    text not null default 'NGN' check (currency in ('NGN', 'GBP', 'USD', 'EUR')),
  fx_rate     numeric(14, 4),
  location_id uuid references public.locations (id),
  note        text not null default '',
  created_by  uuid not null references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists expenses_spent_idx on public.expenses (spent_on desc);

create or replace function public.stamp_expense_rate()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' or new.currency is distinct from old.currency then
    new.fx_rate := public.ngn_rate(new.currency);
  end if;
  return new;
end $$;

drop trigger if exists expense_rate on public.expenses;
create trigger expense_rate
  before insert or update on public.expenses
  for each row execute function public.stamp_expense_rate();

-- ── Profit ─────────────────────────────────────────────────────────────────
-- Sales, returns, damage and count corrections in a period, per item and
-- store, in ₦ at each line's own rate and cost. Owner only.
--   units:   sold (or lost); a return counts against it
--   revenue: ₦ taken (a refund counts against it)
--   cost:    ₦ cost of those units (for damage/corrections, the loss)
create or replace function public.profit_lines(p_from timestamptz, p_to timestamptz)
returns table (product_id uuid, location_id uuid, kind text, units numeric,
               revenue numeric, cost numeric, unpriced bigint, no_rate bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can see profit' using errcode = '42501';
  end if;
  return query
  select m.product_id, m.location_id, m.kind,
         sum(-m.quantity),
         sum(-m.quantity * coalesce(m.unit_price, 0) * coalesce(m.fx_rate, public.ngn_rate(l.currency), 0)),
         sum(-m.quantity * coalesce(m.unit_cost, 0)),
         count(*) filter (where m.kind = 'sale' and m.unit_price is null),
         count(*) filter (where m.kind in ('sale', 'return') and m.unit_price is not null
                            and coalesce(m.fx_rate, public.ngn_rate(l.currency)) is null)
    from public.stock_movements m join public.locations l on l.id = m.location_id
   where m.created_at >= p_from and m.created_at < p_to
     and m.kind in ('sale', 'return', 'damage', 'adjust')
   group by m.product_id, m.location_id, m.kind;
end $$;

revoke all on function public.record_production(uuid, uuid, numeric, numeric, numeric, text) from public, anon;
revoke all on function public.set_recipe(uuid, jsonb) from public, anon;
revoke all on function public.profit_lines(timestamptz, timestamptz) from public, anon;
grant execute on function public.record_production(uuid, uuid, numeric, numeric, numeric, text) to authenticated;
grant execute on function public.set_recipe(uuid, jsonb) to authenticated;
grant execute on function public.profit_lines(timestamptz, timestamptz) to authenticated;

-- ── Undo (owner only) ───────────────────────────────────────────────────────
-- Reverse one delivery, opening stock, damage or count correction.
create or replace function public.undo_movement(p_movement bigint, p_reason text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  m      public.stock_movements;
  new_id bigint;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can undo an entry' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Say why it is being undone' using errcode = '22023';
  end if;
  select * into m from public.stock_movements where id = p_movement for update;
  if not found then raise exception 'Entry not found' using errcode = 'P0002'; end if;
  if m.reverses is not null then raise exception 'An undo cannot itself be undone' using errcode = '22023'; end if;
  if exists (select 1 from public.stock_movements where reverses = m.id) then
    raise exception 'This entry has already been undone' using errcode = '22023';
  end if;
  if m.kind not in ('receive', 'opening', 'damage', 'adjust') then
    raise exception 'Only deliveries, opening stock, damage and count corrections can be undone here; undo a batch from its product' using errcode = '22023';
  end if;
  insert into public.stock_movements (product_id, location_id, kind, quantity, reverses, note, created_by)
  values (m.product_id, m.location_id, m.kind, -m.quantity, m.id, 'Undone: ' || trim(p_reason), auth.uid())
  returning id into new_id;
  return new_id;
end $$;

-- Reverse a whole batch: the finished items come out, the materials go back.
create or replace function public.undo_production(p_run uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  run  public.production_runs;
  line record;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can undo a batch' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Say why it is being undone' using errcode = '22023';
  end if;
  select * into run from public.production_runs where id = p_run for update;
  if not found then raise exception 'Batch not found' using errcode = 'P0002'; end if;
  if run.undone_at is not null then raise exception 'This batch has already been undone' using errcode = '22023'; end if;
  -- The finished items first, so a batch already partly sold cannot be undone.
  for line in
    select * from public.stock_movements
     where production_id = p_run and reverses is null
     order by (kind = 'produce') desc, id
  loop
    insert into public.stock_movements (product_id, location_id, kind, quantity, production_id, reverses, note, created_by)
    values (line.product_id, line.location_id, line.kind, -line.quantity, p_run, line.id, 'Batch undone: ' || trim(p_reason), auth.uid());
  end loop;
  update public.production_runs set undone_at = now(), undone_by = auth.uid(), undo_reason = trim(p_reason) where id = p_run;
end $$;

revoke all on function public.undo_movement(bigint, text) from public, anon;
revoke all on function public.undo_production(uuid, text) from public, anon;
grant execute on function public.undo_movement(bigint, text) to authenticated;
grant execute on function public.undo_production(uuid, text) to authenticated;

-- ── Deleting a product or material (owner only) ────────────────────────────
-- Only something with nothing real behind it: never sold, never transferred,
-- not in another product's recipe, and every stock entry already undone (or
-- none at all). Its undone entries and undone batches go with it; they cancel
-- out, so no count or profit changes. Anything else is archived instead.
create or replace function public.delete_product(p_product uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  item public.products;
  used text;
  runs uuid[];
begin
  if not public.is_owner() then
    raise exception 'Only the owner can delete a product' using errcode = '42501';
  end if;
  select * into item from public.products where id = p_product for update;
  if not found then raise exception 'Product not found' using errcode = 'P0002'; end if;

  select string_agg(p.name, ', ' order by p.name) into used
    from public.product_materials pm join public.products p on p.id = pm.product_id
   where pm.material_id = p_product;
  if used is not null then
    raise exception '% is used to make %. Take it out of those recipes first, or archive it.', item.name, used using errcode = '23503';
  end if;
  if exists (select 1 from public.stock_movements where product_id = p_product and kind in ('sale', 'return')) then
    raise exception '% has sales on receipts, so it cannot be deleted. Archive it instead (Edit, untick Active).', item.name using errcode = '23503';
  end if;
  if exists (select 1 from public.transfers where product_id = p_product) then
    raise exception '% has been sent between stores, so it cannot be deleted. Archive it instead.', item.name using errcode = '23503';
  end if;
  if exists (select 1 from public.stock_movements m
              where m.product_id = p_product and m.reverses is null
                and not exists (select 1 from public.stock_movements r where r.reverses = m.id)) then
    raise exception '% still has stock entries. Undo them first (each has Undo in its History), or archive it instead.', item.name using errcode = '23503';
  end if;
  if exists (select 1 from public.production_runs where product_id = p_product and undone_at is null) then
    raise exception '% has batches that are not undone. Undo them first, or archive it instead.', item.name using errcode = '23503';
  end if;

  -- Undone batches of this product, with every line they wrote (their own
  -- materials' lines included: each was reversed, so they cancel out).
  select coalesce(array_agg(id), '{}') into runs from public.production_runs where product_id = p_product;
  delete from public.stock_movements where (product_id = p_product or production_id = any (runs)) and reverses is not null;
  delete from public.stock_movements where product_id = p_product or production_id = any (runs);
  delete from public.production_runs where id = any (runs);
  delete from public.products where id = p_product;
  return item.image_url;
end $$;

revoke all on function public.delete_product(uuid) from public, anon;
grant execute on function public.delete_product(uuid) to authenticated;

-- ── Stock on hand, per store ───────────────────────────────────────────────
create or replace view public.stock_levels with (security_invoker = true) as
select m.product_id, m.location_id, sum(m.quantity) as on_hand, max(m.created_at) as last_movement_at
from public.stock_movements m
group by m.product_id, m.location_id;

-- ── Access rules ───────────────────────────────────────────────────────────
-- Anyone with a login (a profile) reads everything.
-- Staff record stock only at their own store, always as themselves; only the
-- owner records opening stock and count corrections. Transfers go through the
-- functions above. Only the owner manages products, stores and people.
-- Nobody edits or deletes movements.
alter table public.locations       enable row level security;
alter table public.profiles        enable row level security;
alter table public.products        enable row level security;
alter table public.transfers       enable row level security;
alter table public.stock_movements enable row level security;
alter table public.exchange_rates    enable row level security;
alter table public.product_materials enable row level security;
alter table public.production_runs   enable row level security;
alter table public.expenses          enable row level security;
alter table public.receipts          enable row level security;

drop policy if exists "members read rates" on public.exchange_rates;
create policy "members read rates" on public.exchange_rates
  for select to authenticated using (public.is_member());

drop policy if exists "owner manages rates" on public.exchange_rates;
create policy "owner manages rates" on public.exchange_rates
  for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- Recipes are changed through set_recipe; everyone reads them to make a batch.
drop policy if exists "members read recipes" on public.product_materials;
create policy "members read recipes" on public.product_materials
  for select to authenticated using (public.is_member());

-- Batches are written only by record_production.
drop policy if exists "members read production" on public.production_runs;
create policy "members read production" on public.production_runs
  for select to authenticated using (public.is_member());

-- Overheads are the owner's alone, to read as well as write.
drop policy if exists "owner manages expenses" on public.expenses;
create policy "owner manages expenses" on public.expenses
  for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- Receipts are written only by record_sale.
drop policy if exists "members read receipts" on public.receipts;
create policy "members read receipts" on public.receipts
  for select to authenticated using (public.is_member());

drop policy if exists "members read locations" on public.locations;
create policy "members read locations" on public.locations
  for select to authenticated using (public.is_member());

drop policy if exists "owner manages locations" on public.locations;
create policy "owner manages locations" on public.locations
  for all to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "members read profiles" on public.profiles;
create policy "members read profiles" on public.profiles
  for select to authenticated using (public.is_member() or id = auth.uid());

drop policy if exists "owner updates profiles" on public.profiles;
create policy "owner updates profiles" on public.profiles
  for update to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "people update their own profile" on public.profiles;
create policy "people update their own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "members read products" on public.products;
create policy "members read products" on public.products
  for select to authenticated using (public.is_member());

drop policy if exists "owner inserts products" on public.products;
create policy "owner inserts products" on public.products
  for insert to authenticated with check (public.is_owner());

drop policy if exists "owner updates products" on public.products;
create policy "owner updates products" on public.products
  for update to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "members read transfers" on public.transfers;
create policy "members read transfers" on public.transfers
  for select to authenticated using (public.is_member());

drop policy if exists "members read movements" on public.stock_movements;
create policy "members read movements" on public.stock_movements
  for select to authenticated using (public.is_member());

drop policy if exists "members record movements as themselves" on public.stock_movements;
create policy "members record movements as themselves" on public.stock_movements
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.can_work_at(location_id)
    -- A count correction can hide missing stock, so only the owner makes one.
    and (kind not in ('adjust', 'opening') or public.is_owner())
    -- Transfer, production and sale lines are written only by their functions
    -- (a sale by record_sale, so that every sale has a receipt).
    and kind not in ('transfer_out', 'transfer_in', 'produce', 'consume', 'sale')
    -- Undo lines are written only by undo_movement and undo_production.
    and reverses is null
  );

-- ── Patients ───────────────────────────────────────────────────────────────
-- Health records from the clinic's registration form. A patient's lasting
-- details (who they are, blood group, allergies, history) are kept once; each
-- consultation is a visit (symptoms, vitals, diagnosis, lab tests). Vital signs
-- are kept as written ("36.5c", "120/80"), so nothing typed is lost.
-- Only the owner and staff with can_see_patients may read or write them.
create or replace function public.can_see_patients()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and (role = 'owner' or (can_see_patients and location_id is not null))
  );
$$;

create table if not exists public.patients (
  id                    uuid primary key default gen_random_uuid(),
  full_name             text not null check (length(trim(full_name)) > 0),
  age                   int check (age between 0 and 130),
  gender                text not null default '',
  phone                 text not null default '',
  address               text not null default '',
  occupation            text not null default '',
  next_of_kin           text not null default '',
  genotype              text not null default '',
  blood_group           text not null default '',
  allergies             text not null default '',
  previous_surgeries    text not null default '',
  family_history        text not null default '',
  hereditary_conditions text not null default '',
  consent               boolean not null default false,
  registered_on         date not null default current_date,
  location_id           uuid references public.locations (id),
  created_by            uuid references public.profiles (id) default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists patients_name_idx on public.patients (lower(full_name));

-- The clinic's patient ID, such as HC-0001, as used on the follow-up form.
alter table public.patients add column if not exists patient_no text;
create unique index if not exists patients_no_idx on public.patients (upper(patient_no)) where patient_no is not null;
-- The patient's own pre-filled link to the client feedback form.
alter table public.patients add column if not exists feedback_link text not null default '';

create table if not exists public.patient_visits (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patients (id) on delete cascade,
  visit_date          date not null default current_date,
  weight_kg           text not null default '',
  symptoms            text not null default '',
  symptom_duration    text not null default '',
  diagnosis           text not null default '',
  medications         text not null default '',
  pregnant            text not null default '',
  blood_pressure      text not null default '',
  temperature         text not null default '',
  blood_sugar         text not null default '',
  lab_done            boolean,
  lab_tests           text not null default '',
  lab_results         text not null default '',
  lab_date            date,
  lab_name            text not null default '',
  notes               text not null default '',
  -- The Google Form timestamp of an imported response, so importing twice adds nothing.
  source_ref          text unique,
  created_by          uuid references public.profiles (id) default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists patient_visits_patient_idx on public.patient_visits (patient_id, visit_date desc);

-- Treatment given and how the client is responding: one entry per treatment
-- or follow-up appointment (the "Treatment & Follow-up Record" form).
create table if not exists public.patient_treatments (
  id                 uuid primary key default gen_random_uuid(),
  patient_id         uuid not null references public.patients (id) on delete cascade,
  visit_date         date not null default current_date,
  visit_type         text not null default '',
  remedies           text not null default '',
  remedy_form        text not null default '',
  dosage             text not null default '',
  frequency          text not null default '',
  duration           text not null default '',
  batch_numbers      text not null default '',
  quantity_given     text not null default '',
  instructions       text not null default '',
  practitioner       text not null default '',
  days_since_start   int check (days_since_start >= 0),
  overall_response   text not null default '',
  severity           int check (severity between 0 and 10),
  took_as_directed   text not null default '',
  side_effects       boolean,
  side_effects_notes text not null default '',
  client_feedback    text not null default '',
  next_step          text not null default '',
  next_appointment   date,
  source_ref         text unique,
  created_by         uuid references public.profiles (id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists patient_treatments_patient_idx on public.patient_treatments (patient_id, visit_date desc);
create index if not exists patient_treatments_next_idx on public.patient_treatments (next_appointment) where next_appointment is not null;

-- What clients say about their treatment ("Client Feedback on Herbal Treatment"
-- form, filled in by the client). Answers are kept as given.
create table if not exists public.patient_feedback (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patients (id) on delete cascade,
  submitted_on        date not null default current_date,
  products_used       text not null default '',
  started_using       text not null default '',
  still_using         text not null default '',
  stopped_why         text not null default '',
  took_as_told        text not null default '',
  feel_now            text not null default '',
  severity_before     text not null default '',
  severity_now        text not null default '',
  symptom_changes     text not null default '',
  noticed_effects     text not null default '',
  side_effects_notes  text not null default '',
  other_medicine      text not null default '',
  other_medicines     text not null default '',
  ease_of_use         text not null default '',
  satisfaction        text not null default '',
  would_recommend     text not null default '',
  wants_call          text not null default '',
  comments            text not null default '',
  source_ref          text unique,
  created_by          uuid references public.profiles (id) default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists patient_feedback_patient_idx on public.patient_feedback (patient_id, submitted_on desc);

-- Lab results, scans and photos attached to a visit. The files themselves are
-- in the private Storage bucket "patient-files" (see the end); this lists them.
create table if not exists public.patient_files (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references public.patients (id) on delete cascade,
  visit_id    uuid references public.patient_visits (id) on delete cascade,
  path        text not null unique,
  name        text not null default '',
  mime_type   text not null default '',
  size_bytes  bigint,
  created_by  uuid references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists patient_files_patient_idx on public.patient_files (patient_id, created_at desc);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists patients_touch on public.patients;
create trigger patients_touch before update on public.patients
  for each row execute function public.touch_updated_at();
drop trigger if exists patient_visits_touch on public.patient_visits;
create trigger patient_visits_touch before update on public.patient_visits
  for each row execute function public.touch_updated_at();
drop trigger if exists patient_feedback_touch on public.patient_feedback;
create trigger patient_feedback_touch before update on public.patient_feedback
  for each row execute function public.touch_updated_at();
drop trigger if exists patient_treatments_touch on public.patient_treatments;
create trigger patient_treatments_touch before update on public.patient_treatments
  for each row execute function public.touch_updated_at();

-- Who opened, added, changed or deleted which patient's record, and when.
-- Written only by the functions and triggers below; nobody can edit it.
create table if not exists public.patient_access_log (
  id          bigint generated always as identity primary key,
  patient_id  uuid,
  patient_name text not null default '',
  action      text not null,
  user_id     uuid references public.profiles (id) on delete set null,
  at          timestamptz not null default now()
);

create index if not exists patient_access_log_at_idx on public.patient_access_log (at desc);
alter table public.patient_access_log drop constraint if exists patient_access_log_action_check;
alter table public.patient_access_log add constraint patient_access_log_action_check check (action in (
  'viewed', 'added', 'changed', 'deleted',
  'visit added', 'visit changed', 'visit deleted',
  'treatment added', 'treatment changed', 'treatment deleted',
  'feedback added', 'feedback changed', 'feedback deleted',
  'file added', 'file changed', 'file deleted', 'file opened'));

create or replace function public.log_patient_view(p_patient uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_see_patients() then
    raise exception 'Only the owner and staff allowed to see patients can open patient records' using errcode = '42501';
  end if;
  insert into public.patient_access_log (patient_id, patient_name, action, user_id)
  select id, full_name, 'viewed', auth.uid() from public.patients where id = p_patient;
end $$;

create or replace function public.log_file_open(p_file uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_see_patients() then
    raise exception 'Only the owner and staff allowed to see patients can open patient records' using errcode = '42501';
  end if;
  insert into public.patient_access_log (patient_id, patient_name, action, user_id)
  select f.patient_id, p.full_name, 'file opened', auth.uid()
  from public.patient_files f join public.patients p on p.id = f.patient_id where f.id = p_file;
end $$;

create or replace function public.log_patient_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
  verb text := case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'deleted' end;
begin
  if tg_table_name = 'patients' then
    insert into public.patient_access_log (patient_id, patient_name, action, user_id)
    values (coalesce(new.id, old.id), coalesce(new.full_name, old.full_name), verb, auth.uid());
  else
    pid := coalesce(new.patient_id, old.patient_id);
    -- A visit removed with its patient is covered by the patient's own entry.
    if tg_op = 'DELETE' and not exists (select 1 from public.patients where id = pid) then return old; end if;
    insert into public.patient_access_log (patient_id, patient_name, action, user_id)
    select pid, coalesce((select full_name from public.patients where id = pid), ''),
           (case tg_table_name when 'patient_visits' then 'visit ' when 'patient_feedback' then 'feedback '
                                when 'patient_files' then 'file ' else 'treatment ' end) || verb, auth.uid();
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists patients_log on public.patients;
create trigger patients_log after insert or update or delete on public.patients
  for each row execute function public.log_patient_change();
drop trigger if exists patient_visits_log on public.patient_visits;
create trigger patient_visits_log after insert or update or delete on public.patient_visits
  for each row execute function public.log_patient_change();
drop trigger if exists patient_feedback_log on public.patient_feedback;
create trigger patient_feedback_log after insert or update or delete on public.patient_feedback
  for each row execute function public.log_patient_change();
drop trigger if exists patient_files_log on public.patient_files;
create trigger patient_files_log after insert or update or delete on public.patient_files
  for each row execute function public.log_patient_change();
drop trigger if exists patient_treatments_log on public.patient_treatments;
create trigger patient_treatments_log after insert or update or delete on public.patient_treatments
  for each row execute function public.log_patient_change();

alter table public.patients           enable row level security;
alter table public.patient_visits     enable row level security;
alter table public.patient_access_log enable row level security;
alter table public.patient_treatments enable row level security;
alter table public.patient_feedback   enable row level security;
alter table public.patient_files      enable row level security;

drop policy if exists "clinic reads patients" on public.patients;
create policy "clinic reads patients" on public.patients
  for select to authenticated using (public.can_see_patients());
drop policy if exists "clinic adds patients" on public.patients;
create policy "clinic adds patients" on public.patients
  for insert to authenticated with check (public.can_see_patients() and created_by = auth.uid());
drop policy if exists "clinic updates patients" on public.patients;
create policy "clinic updates patients" on public.patients
  for update to authenticated using (public.can_see_patients()) with check (public.can_see_patients());
drop policy if exists "owner deletes patients" on public.patients;
create policy "owner deletes patients" on public.patients
  for delete to authenticated using (public.is_owner());

drop policy if exists "clinic reads visits" on public.patient_visits;
create policy "clinic reads visits" on public.patient_visits
  for select to authenticated using (public.can_see_patients());
drop policy if exists "clinic adds visits" on public.patient_visits;
create policy "clinic adds visits" on public.patient_visits
  for insert to authenticated with check (public.can_see_patients() and created_by = auth.uid());
drop policy if exists "clinic updates visits" on public.patient_visits;
create policy "clinic updates visits" on public.patient_visits
  for update to authenticated using (public.can_see_patients()) with check (public.can_see_patients());
drop policy if exists "owner deletes visits" on public.patient_visits;
create policy "owner deletes visits" on public.patient_visits
  for delete to authenticated using (public.is_owner());

drop policy if exists "clinic reads treatments" on public.patient_treatments;
create policy "clinic reads treatments" on public.patient_treatments
  for select to authenticated using (public.can_see_patients());
drop policy if exists "clinic adds treatments" on public.patient_treatments;
create policy "clinic adds treatments" on public.patient_treatments
  for insert to authenticated with check (public.can_see_patients() and created_by = auth.uid());
drop policy if exists "clinic updates treatments" on public.patient_treatments;
create policy "clinic updates treatments" on public.patient_treatments
  for update to authenticated using (public.can_see_patients()) with check (public.can_see_patients());
drop policy if exists "owner deletes treatments" on public.patient_treatments;
create policy "owner deletes treatments" on public.patient_treatments
  for delete to authenticated using (public.is_owner());

drop policy if exists "clinic reads feedback" on public.patient_feedback;
create policy "clinic reads feedback" on public.patient_feedback
  for select to authenticated using (public.can_see_patients());
drop policy if exists "clinic adds feedback" on public.patient_feedback;
create policy "clinic adds feedback" on public.patient_feedback
  for insert to authenticated with check (public.can_see_patients() and created_by = auth.uid());
drop policy if exists "clinic updates feedback" on public.patient_feedback;
create policy "clinic updates feedback" on public.patient_feedback
  for update to authenticated using (public.can_see_patients()) with check (public.can_see_patients());
drop policy if exists "owner deletes feedback" on public.patient_feedback;
create policy "owner deletes feedback" on public.patient_feedback
  for delete to authenticated using (public.is_owner());

drop policy if exists "clinic reads files" on public.patient_files;
create policy "clinic reads files" on public.patient_files
  for select to authenticated using (public.can_see_patients());
drop policy if exists "clinic adds files" on public.patient_files;
create policy "clinic adds files" on public.patient_files
  for insert to authenticated with check (public.can_see_patients() and created_by = auth.uid());
drop policy if exists "owner deletes files" on public.patient_files;
create policy "owner deletes files" on public.patient_files
  for delete to authenticated using (public.is_owner());

drop policy if exists "owner reads the patient log" on public.patient_access_log;
create policy "owner reads the patient log" on public.patient_access_log
  for select to authenticated using (public.is_owner());

grant execute on function public.log_patient_view(uuid) to authenticated;
grant execute on function public.log_file_open(uuid) to authenticated;

-- ── Special requests ───────────────────────────────────────────────────────
-- Custom orders (a mixture, oil or spiritual item made for one client) and
-- spiritual services (readings, prayers, cleansings), tracked from request to
-- done. Money comes in as dated payments (deposit, balance), so it counts as
-- income in the month it was received. Staff work with their own store's
-- requests; the owner with every store's.
create table if not exists public.special_requests (
  id           uuid primary key default gen_random_uuid(),
  ref          bigint generated always as identity,
  kind         text not null default 'order' check (kind in ('order', 'service')),
  title        text not null check (length(trim(title)) > 0),
  details      text not null default '',
  client_name  text not null check (length(trim(client_name)) > 0),
  client_phone text not null default '',
  location_id  uuid not null references public.locations (id),
  due_at       timestamptz,
  price        numeric(14, 2) not null default 0 check (price >= 0),
  currency     text not null default 'NGN' check (currency in ('NGN', 'GBP', 'USD', 'EUR')),
  status       text not null default 'requested' check (status in ('requested', 'in_progress', 'ready', 'done', 'cancelled')),
  notes        text not null default '',
  created_by   uuid not null references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists special_requests_open_idx on public.special_requests (status, due_at);

drop trigger if exists special_requests_touch on public.special_requests;
create trigger special_requests_touch before update on public.special_requests
  for each row execute function public.touch_updated_at();

create table if not exists public.request_payments (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.special_requests (id) on delete cascade,
  amount      numeric(14, 2) not null check (amount > 0),
  paid_on     date not null default current_date,
  method      text not null default 'cash' check (method in ('cash', 'transfer', 'card', 'other')),
  fx_rate     numeric(14, 4),
  note        text not null default '',
  created_by  uuid not null references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists request_payments_paid_idx on public.request_payments (paid_on);

-- The ₦ value of the request's currency on the day, so profit never moves later.
create or replace function public.stamp_request_payment()
returns trigger language plpgsql as $$
begin
  new.fx_rate := public.ngn_rate((select currency from public.special_requests where id = new.request_id));
  return new;
end $$;

drop trigger if exists request_payment_rate on public.request_payments;
create trigger request_payment_rate before insert on public.request_payments
  for each row execute function public.stamp_request_payment();

alter table public.special_requests enable row level security;
alter table public.request_payments enable row level security;

drop policy if exists "store reads requests" on public.special_requests;
create policy "store reads requests" on public.special_requests
  for select to authenticated using (public.can_work_at(location_id));
drop policy if exists "store adds requests" on public.special_requests;
create policy "store adds requests" on public.special_requests
  for insert to authenticated with check (public.can_work_at(location_id) and created_by = auth.uid());
drop policy if exists "store updates requests" on public.special_requests;
create policy "store updates requests" on public.special_requests
  for update to authenticated using (public.can_work_at(location_id)) with check (public.can_work_at(location_id));
drop policy if exists "owner deletes requests" on public.special_requests;
create policy "owner deletes requests" on public.special_requests
  for delete to authenticated using (public.is_owner());

drop policy if exists "store reads request payments" on public.request_payments;
create policy "store reads request payments" on public.request_payments
  for select to authenticated using (exists (select 1 from public.special_requests r where r.id = request_id and public.can_work_at(r.location_id)));
drop policy if exists "store records request payments" on public.request_payments;
create policy "store records request payments" on public.request_payments
  for insert to authenticated with check (created_by = auth.uid()
    and exists (select 1 from public.special_requests r where r.id = request_id and public.can_work_at(r.location_id)));
drop policy if exists "owner removes request payments" on public.request_payments;
create policy "owner removes request payments" on public.request_payments
  for delete to authenticated using (public.is_owner());

-- ── Formulas (regulatory documentation) ───────────────────────────────────
-- The documented formula of a product, as NAFDAC asks for it: every
-- ingredient as a percentage of the whole (w/w), the method of preparation,
-- and who prepared, checked, witnessed and approved it. Each change is a new
-- version (code + version); once anyone has signed a version its contents are
-- locked, and once it is approved nothing about it can change. Owner only:
-- formulas are the company's trade secrets.
create table if not exists public.formulations (
  id            uuid primary key default gen_random_uuid(),
  code          text not null check (length(trim(code)) > 0),
  version       int not null default 1 check (version > 0),
  title         text not null check (length(trim(title)) > 0),
  product_id    uuid references public.products (id) on delete set null,
  category      text not null default 'cosmetic' check (category in ('cosmetic', 'herbal')),
  dosage_form   text not null default '',
  purpose       text not null default '',
  description   text not null default '',
  batch_size    numeric(14, 3) check (batch_size > 0),
  batch_unit    text not null default 'kg',
  storage       text not null default '',
  shelf_life    text not null default '',
  notes         text not null default '',
  based_on      uuid references public.formulations (id) on delete set null,
  status        text not null default 'draft' check (status in ('draft', 'signed', 'approved')),
  created_by    uuid references public.profiles (id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (code, version)
);

create table if not exists public.formulation_ingredients (
  id              uuid primary key default gen_random_uuid(),
  formulation_id  uuid not null references public.formulations (id) on delete cascade,
  position        int not null default 0,
  name            text not null check (length(trim(name)) > 0),
  scientific_name text not null default '',
  part_used       text not null default '',
  role            text not null default '',
  percent         numeric(9, 4) not null check (percent > 0 and percent <= 100),
  material_id     uuid references public.products (id) on delete set null,
  supplier        text not null default '',
  grade           text not null default ''
);
create index if not exists formulation_ingredients_idx on public.formulation_ingredients (formulation_id, position);

create table if not exists public.formulation_steps (
  id             uuid primary key default gen_random_uuid(),
  formulation_id uuid not null references public.formulations (id) on delete cascade,
  position       int not null default 0,
  instruction    text not null check (length(trim(instruction)) > 0),
  equipment      text not null default '',
  temperature    text not null default '',
  duration       text not null default '',
  check_point    text not null default ''
);
create index if not exists formulation_steps_idx on public.formulation_steps (formulation_id, position);

-- People may sign who have no login (a witness, an outside consultant), so the
-- name and designation are written out; recorded_by is who entered it.
create table if not exists public.formulation_signoffs (
  id             uuid primary key default gen_random_uuid(),
  formulation_id uuid not null references public.formulations (id) on delete cascade,
  role           text not null check (role in ('prepared', 'checked', 'witnessed', 'approved')),
  name           text not null check (length(trim(name)) > 0),
  designation    text not null default '',
  signed_on      date not null default current_date,
  recorded_by    uuid references public.profiles (id) default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (formulation_id, role)
);

drop trigger if exists formulations_touch on public.formulations;
create trigger formulations_touch before update on public.formulations
  for each row execute function public.touch_updated_at();

-- Write a draft (new or existing) with its ingredients and steps, all at once.
-- p_head: the formulation's fields; p_ingredients / p_steps: arrays in order.
-- The final pack: container, closure, label, carton.
alter table public.formulations add column if not exists packaging text not null default '';

create or replace function public.save_formulation(p_id uuid, p_head jsonb, p_ingredients jsonb, p_steps jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  f_id uuid := p_id;
  cur  public.formulations;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change a formula' using errcode = '42501';
  end if;
  if f_id is null then
    insert into public.formulations (code, title, product_id, category, dosage_form, purpose, description,
                                     batch_size, batch_unit, storage, shelf_life, notes, packaging)
    values (upper(trim(p_head ->> 'code')), trim(p_head ->> 'title'), nullif(p_head ->> 'product_id', '')::uuid,
            coalesce(nullif(p_head ->> 'category', ''), 'cosmetic'), coalesce(p_head ->> 'dosage_form', ''),
            coalesce(p_head ->> 'purpose', ''), coalesce(p_head ->> 'description', ''),
            nullif(p_head ->> 'batch_size', '')::numeric, coalesce(nullif(p_head ->> 'batch_unit', ''), 'kg'),
            coalesce(p_head ->> 'storage', ''), coalesce(p_head ->> 'shelf_life', ''), coalesce(p_head ->> 'notes', ''),
            coalesce(p_head ->> 'packaging', ''))
    returning id into f_id;
  else
    select * into cur from public.formulations where id = f_id for update;
    if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
    if cur.status <> 'draft' then
      raise exception 'Version % has been signed, so it cannot be changed. Make a new version to change it.', cur.version using errcode = '22023';
    end if;
    update public.formulations set
      title = trim(p_head ->> 'title'), product_id = nullif(p_head ->> 'product_id', '')::uuid,
      category = coalesce(nullif(p_head ->> 'category', ''), 'cosmetic'), dosage_form = coalesce(p_head ->> 'dosage_form', ''),
      purpose = coalesce(p_head ->> 'purpose', ''), description = coalesce(p_head ->> 'description', ''),
      batch_size = nullif(p_head ->> 'batch_size', '')::numeric, batch_unit = coalesce(nullif(p_head ->> 'batch_unit', ''), 'kg'),
      storage = coalesce(p_head ->> 'storage', ''), shelf_life = coalesce(p_head ->> 'shelf_life', ''), notes = coalesce(p_head ->> 'notes', ''),
      packaging = coalesce(p_head ->> 'packaging', '')
    where id = f_id;
    delete from public.formulation_ingredients where formulation_id = f_id;
    delete from public.formulation_steps where formulation_id = f_id;
  end if;

  insert into public.formulation_ingredients (formulation_id, position, name, scientific_name, part_used, role, percent, material_id, supplier, grade)
  select f_id, ord, trim(i ->> 'name'), coalesce(i ->> 'scientific_name', ''), coalesce(i ->> 'part_used', ''),
         coalesce(i ->> 'role', ''), (i ->> 'percent')::numeric, nullif(i ->> 'material_id', '')::uuid,
         coalesce(i ->> 'supplier', ''), coalesce(i ->> 'grade', '')
    from jsonb_array_elements(coalesce(p_ingredients, '[]'::jsonb)) with ordinality as x(i, ord);
  insert into public.formulation_steps (formulation_id, position, instruction, equipment, temperature, duration, check_point)
  select f_id, ord, trim(st ->> 'instruction'), coalesce(st ->> 'equipment', ''), coalesce(st ->> 'temperature', ''),
         coalesce(st ->> 'duration', ''), coalesce(st ->> 'check_point', '')
    from jsonb_array_elements(coalesce(p_steps, '[]'::jsonb)) with ordinality as x(st, ord);
  return f_id;
end $$;

-- Sign a version in one role. The formula must be complete: ingredients that
-- add up to exactly 100% and at least one step. The first signature locks the
-- contents; the approval makes the version final.
create or replace function public.sign_formulation(p_id uuid, p_role text, p_name text, p_designation text default '', p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare
  cur   public.formulations;
  total numeric;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can record a signature' using errcode = '42501';
  end if;
  select * into cur from public.formulations where id = p_id for update;
  if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
  if cur.status = 'approved' then raise exception 'This version is already approved' using errcode = '22023'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the name of the person signing' using errcode = '22023'; end if;
  select coalesce(sum(percent), 0) into total from public.formulation_ingredients where formulation_id = p_id;
  if abs(total - 100) > 0.001 then
    raise exception 'The ingredients add up to % percent, not 100. Correct the formula before signing.', trim_scale(total) using errcode = '22023';
  end if;
  if not exists (select 1 from public.formulation_steps where formulation_id = p_id) then
    raise exception 'Add the method of preparation before signing' using errcode = '22023';
  end if;
  if p_role = 'approved' and not exists (select 1 from public.formulation_signoffs where formulation_id = p_id and role = 'prepared') then
    raise exception 'It must be signed as prepared before it is approved' using errcode = '22023';
  end if;
  if exists (select 1 from public.formulation_signoffs where formulation_id = p_id and role = p_role) then
    raise exception 'This version already has that signature' using errcode = '22023';
  end if;
  insert into public.formulation_signoffs (formulation_id, role, name, designation, signed_on)
  values (p_id, p_role, trim(p_name), trim(coalesce(p_designation, '')), coalesce(p_date, current_date));
  update public.formulations set status = case when p_role = 'approved' then 'approved' else 'signed' end where id = p_id;
end $$;

-- Remove a signature entered by mistake, until the version is approved.
create or replace function public.unsign_formulation(p_id uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare cur public.formulations;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can remove a signature' using errcode = '42501';
  end if;
  select * into cur from public.formulations where id = p_id for update;
  if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
  if cur.status = 'approved' then
    raise exception 'An approved version cannot be changed. Make a new version instead.' using errcode = '22023';
  end if;
  delete from public.formulation_signoffs where formulation_id = p_id and role = p_role;
  update public.formulations
     set status = case when exists (select 1 from public.formulation_signoffs where formulation_id = p_id) then 'signed' else 'draft' end
   where id = p_id;
end $$;

-- Copy a version into the next draft version, to change it.
create or replace function public.new_formulation_version(p_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  cur   public.formulations;
  n_id  uuid;
  n_ver int;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change a formula' using errcode = '42501';
  end if;
  select * into cur from public.formulations where id = p_id;
  if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.formulations where code = cur.code and status = 'draft') then
    raise exception 'There is already a draft version of %. Finish or delete it first.', cur.code using errcode = '22023';
  end if;
  select max(version) + 1 into n_ver from public.formulations where code = cur.code;
  insert into public.formulations (code, version, title, product_id, category, dosage_form, purpose, description,
                                   batch_size, batch_unit, storage, shelf_life, notes, packaging, based_on)
  values (cur.code, n_ver, cur.title, cur.product_id, cur.category, cur.dosage_form, cur.purpose, cur.description,
          cur.batch_size, cur.batch_unit, cur.storage, cur.shelf_life, cur.notes, cur.packaging, cur.id)
  returning id into n_id;
  insert into public.formulation_ingredients (formulation_id, position, name, scientific_name, part_used, role, percent, material_id, supplier, grade)
  select n_id, position, name, scientific_name, part_used, role, percent, material_id, supplier, grade
    from public.formulation_ingredients where formulation_id = p_id;
  insert into public.formulation_steps (formulation_id, position, instruction, equipment, temperature, duration, check_point)
  select n_id, position, instruction, equipment, temperature, duration, check_point
    from public.formulation_steps where formulation_id = p_id;
  return n_id;
end $$;

-- Only an unsigned draft can be deleted; signed versions are the record.
create or replace function public.delete_formulation(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare cur public.formulations;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can delete a formula' using errcode = '42501';
  end if;
  select * into cur from public.formulations where id = p_id for update;
  if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
  if cur.status <> 'draft' then
    raise exception 'Signed versions are kept as the record and cannot be deleted' using errcode = '22023';
  end if;
  delete from public.formulations where id = p_id;
end $$;

revoke all on function public.save_formulation(uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.sign_formulation(uuid, text, text, text, date) from public, anon;
revoke all on function public.unsign_formulation(uuid, text) from public, anon;
revoke all on function public.new_formulation_version(uuid) from public, anon;
revoke all on function public.delete_formulation(uuid) from public, anon;

-- Reading is for the owner; every change goes through the functions above.
alter table public.formulations            enable row level security;
alter table public.formulation_ingredients enable row level security;
alter table public.formulation_steps       enable row level security;
alter table public.formulation_signoffs    enable row level security;

drop policy if exists "owner reads formulas" on public.formulations;
create policy "owner reads formulas" on public.formulations
  for select to authenticated using (public.is_owner());
drop policy if exists "owner reads formula ingredients" on public.formulation_ingredients;
create policy "owner reads formula ingredients" on public.formulation_ingredients
  for select to authenticated using (public.is_owner());
drop policy if exists "owner reads formula steps" on public.formulation_steps;
create policy "owner reads formula steps" on public.formulation_steps
  for select to authenticated using (public.is_owner());
drop policy if exists "owner reads formula signatures" on public.formulation_signoffs;
create policy "owner reads formula signatures" on public.formulation_signoffs
  for select to authenticated using (public.is_owner());

-- ── Batch manufacturing records ────────────────────────────────────────────
-- The record of making one batch: issued by the owner from a formula (its
-- ingredients and method are copied, so later formula changes never alter an
-- issued record), then filled in at the store while the batch is made:
-- actual weights and lot numbers, each step ticked, checks, yield. Signed as
-- manufactured and checked, then released (or rejected) by the owner. A
-- released record is locked; its good units can then go into stock.
-- Written only through the functions below; store members read their store's.
create table if not exists public.batch_records (
  id               uuid primary key default gen_random_uuid(),
  batch_no         text not null unique check (length(trim(batch_no)) > 0),
  formulation_id   uuid references public.formulations (id) on delete set null,
  formula_label    text not null default '',
  formula_status   text not null default '',
  title            text not null,
  dosage_form      text not null default '',
  product_id       uuid references public.products (id) on delete set null,
  location_id      uuid not null references public.locations (id),
  batch_size       numeric(14, 3) not null check (batch_size > 0),
  batch_unit       text not null default 'kg',
  manufactured_on  date not null default current_date,
  expiry_on        date,
  packaging        text not null default '',
  storage          text not null default '',
  units_made       numeric(14, 3),
  units_rejected   numeric(14, 3) not null default 0 check (units_rejected >= 0),
  samples_retained numeric(14, 3) not null default 0 check (samples_retained >= 0),
  notes            text not null default '',
  status           text not null default 'open' check (status in ('open', 'completed', 'released', 'rejected')),
  reject_reason    text not null default '',
  production_id    uuid references public.production_runs (id),
  created_by       uuid references public.profiles (id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists batch_records_made_idx on public.batch_records (manufactured_on desc);

create table if not exists public.batch_record_lines (
  id          uuid primary key default gen_random_uuid(),
  batch_id    uuid not null references public.batch_records (id) on delete cascade,
  position    int not null default 0,
  name        text not null,
  role        text not null default '',
  percent     numeric(9, 4) not null,
  theoretical numeric(14, 4) not null,
  unit        text not null default 'kg',
  actual      numeric(14, 4) check (actual >= 0),
  lot_no      text not null default '',
  weighed_by  text not null default '',
  checked_by  text not null default ''
);
create index if not exists batch_record_lines_idx on public.batch_record_lines (batch_id, position);

create table if not exists public.batch_record_steps (
  id          uuid primary key default gen_random_uuid(),
  batch_id    uuid not null references public.batch_records (id) on delete cascade,
  position    int not null default 0,
  instruction text not null,
  equipment   text not null default '',
  temperature text not null default '',
  duration    text not null default '',
  check_point text not null default '',
  done        boolean not null default false,
  actual_note text not null default '',
  done_by     text not null default '',
  done_at     timestamptz
);
create index if not exists batch_record_steps_idx on public.batch_record_steps (batch_id, position);

create table if not exists public.batch_record_checks (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references public.batch_records (id) on delete cascade,
  position      int not null default 0,
  test          text not null check (length(trim(test)) > 0),
  specification text not null default '',
  result        text not null default '',
  passed        boolean,
  tested_by     text not null default ''
);
create index if not exists batch_record_checks_idx on public.batch_record_checks (batch_id, position);

create table if not exists public.batch_record_signoffs (
  id          uuid primary key default gen_random_uuid(),
  batch_id    uuid not null references public.batch_records (id) on delete cascade,
  role        text not null check (role in ('manufactured', 'checked', 'released')),
  name        text not null check (length(trim(name)) > 0),
  designation text not null default '',
  signed_on   date not null default current_date,
  recorded_by uuid references public.profiles (id) default auth.uid(),
  recorded_at timestamptz not null default now(),
  unique (batch_id, role)
);

drop trigger if exists batch_records_touch on public.batch_records;
create trigger batch_records_touch before update on public.batch_records
  for each row execute function public.touch_updated_at();

-- Lock and check a record for a change by someone at its store.
create or replace function public.batch_for_change(p_id uuid, p_statuses text[])
returns public.batch_records language plpgsql security definer set search_path = public as $$
declare b public.batch_records;
begin
  select * into b from public.batch_records where id = p_id for update;
  if not found then raise exception 'Batch record not found' using errcode = 'P0002'; end if;
  if not public.can_work_at(b.location_id) then
    raise exception 'You can only fill in batch records for your own store' using errcode = '42501';
  end if;
  if not (b.status = any (p_statuses)) then
    raise exception 'Batch % is %, so it cannot be changed here', b.batch_no, b.status using errcode = '22023';
  end if;
  return b;
end $$;

-- Issue a record from a formula (owner only). Each ingredient's amount for the
-- batch is its % of the batch size.
create or replace function public.issue_batch_record(
  p_formula uuid, p_batch_no text, p_location uuid, p_size numeric,
  p_manufactured date default current_date, p_expiry date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  f   public.formulations;
  b_id uuid;
  water boolean;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can issue a batch record' using errcode = '42501';
  end if;
  select * into f from public.formulations where id = p_formula;
  if not found then raise exception 'Formula not found' using errcode = 'P0002'; end if;
  if p_size is null or p_size <= 0 then raise exception 'Enter the batch size' using errcode = '22023'; end if;
  if trim(coalesce(p_batch_no, '')) = '' then raise exception 'Enter a batch number' using errcode = '22023'; end if;
  if exists (select 1 from public.batch_records where upper(batch_no) = upper(trim(p_batch_no))) then
    raise exception 'Batch number % is already used', upper(trim(p_batch_no)) using errcode = '23505';
  end if;
  if not exists (select 1 from public.formulation_ingredients where formulation_id = f.id) then
    raise exception 'This formula has no ingredients yet' using errcode = '22023';
  end if;
  if p_expiry is not null and p_expiry <= coalesce(p_manufactured, current_date) then
    raise exception 'The expiry date must be after the manufacture date' using errcode = '22023';
  end if;

  insert into public.batch_records (batch_no, formulation_id, formula_label, formula_status, title, dosage_form, product_id,
                                    location_id, batch_size, batch_unit, manufactured_on, expiry_on, packaging, storage)
  values (upper(trim(p_batch_no)), f.id, f.code || ' v' || f.version, f.status, f.title, f.dosage_form, f.product_id,
          p_location, p_size, f.batch_unit, coalesce(p_manufactured, current_date), p_expiry, f.packaging, f.storage)
  returning id into b_id;

  insert into public.batch_record_lines (batch_id, position, name, role, percent, theoretical, unit)
  select b_id, i.position, i.name, i.role, i.percent, round(i.percent / 100 * p_size, 4), f.batch_unit
    from public.formulation_ingredients i where i.formulation_id = f.id;
  insert into public.batch_record_steps (batch_id, position, instruction, equipment, temperature, duration, check_point)
  select b_id, s.position, s.instruction, s.equipment, s.temperature, s.duration, s.check_point
    from public.formulation_steps s where s.formulation_id = f.id;

  -- Standard checks to start from; the store can change them.
  water := exists (select 1 from public.formulation_ingredients where formulation_id = f.id and name ~* 'water');
  insert into public.batch_record_checks (batch_id, position, test, specification)
  select b_id, n, t, sp from (values
    (1, 'Appearance', coalesce(nullif(f.description, ''), 'As described in the formula')),
    (2, 'Odour', 'Characteristic'),
    (3, 'Fill volume / weight', 'As labelled')) v(n, t, sp);
  if water then
    insert into public.batch_record_checks (batch_id, position, test, specification) values (4, 'pH', 'Within the set range');
  end if;
  return b_id;
end $$;

-- Save what was entered while making the batch.
-- p_head:  {manufactured_on, expiry_on, units_made, units_rejected, samples_retained, notes}
-- p_lines: [{id, actual, lot_no, weighed_by, checked_by}]
-- p_steps: [{id, done, actual_note, done_by}]
-- p_checks: [{test, specification, result, passed, tested_by}] (replaces all)
create or replace function public.save_batch_progress(p_id uuid, p_head jsonb, p_lines jsonb, p_steps jsonb, p_checks jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare b public.batch_records;
begin
  -- Open: everything. Completed (waiting for release): only the checks and notes,
  -- since lab results often come after the batch is made.
  b := public.batch_for_change(p_id, array['open', 'completed']);
  update public.batch_records set notes = coalesce(p_head ->> 'notes', notes) where id = p_id;
  if b.status = 'open' then
  update public.batch_records set
    manufactured_on  = coalesce(nullif(p_head ->> 'manufactured_on', '')::date, manufactured_on),
    expiry_on        = nullif(p_head ->> 'expiry_on', '')::date,
    units_made       = nullif(p_head ->> 'units_made', '')::numeric,
    units_rejected   = coalesce(nullif(p_head ->> 'units_rejected', '')::numeric, 0),
    samples_retained = coalesce(nullif(p_head ->> 'samples_retained', '')::numeric, 0)
  where id = p_id;
  if (select expiry_on from public.batch_records where id = p_id) <= (select manufactured_on from public.batch_records where id = p_id) then
    raise exception 'The expiry date must be after the manufacture date' using errcode = '22023';
  end if;

  update public.batch_record_lines l set
    actual = nullif(x ->> 'actual', '')::numeric,
    lot_no = coalesce(x ->> 'lot_no', ''), weighed_by = coalesce(x ->> 'weighed_by', ''), checked_by = coalesce(x ->> 'checked_by', '')
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x
  where l.batch_id = p_id and l.id = (x ->> 'id')::uuid;

  update public.batch_record_steps s set
    done = coalesce((x ->> 'done')::boolean, false),
    actual_note = coalesce(x ->> 'actual_note', ''), done_by = coalesce(x ->> 'done_by', ''),
    done_at = case when coalesce((x ->> 'done')::boolean, false) then coalesce(s.done_at, now()) end
  from jsonb_array_elements(coalesce(p_steps, '[]'::jsonb)) x
  where s.batch_id = p_id and s.id = (x ->> 'id')::uuid;
  end if;

  if p_checks is not null then
    delete from public.batch_record_checks where batch_id = p_id;
    insert into public.batch_record_checks (batch_id, position, test, specification, result, passed, tested_by)
    select p_id, ord, trim(x ->> 'test'), coalesce(x ->> 'specification', ''), coalesce(x ->> 'result', ''),
           nullif(x ->> 'passed', '')::boolean, coalesce(x ->> 'tested_by', '')
      from jsonb_array_elements(p_checks) with ordinality as c(x, ord)
     where trim(coalesce(x ->> 'test', '')) <> '';
  end if;
end $$;

-- Mark the batch made: every weight entered, every step done, units counted.
create or replace function public.complete_batch(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.batch_records; n int;
begin
  b := public.batch_for_change(p_id, array['open']);
  select count(*) into n from public.batch_record_lines where batch_id = p_id and actual is null;
  if n > 0 then raise exception 'Enter the actual weight of every ingredient (% still blank)', n using errcode = '22023'; end if;
  select count(*) into n from public.batch_record_steps where batch_id = p_id and not done;
  if n > 0 then raise exception 'Tick every step as done (% still open)', n using errcode = '22023'; end if;
  if coalesce(b.units_made, 0) <= 0 then raise exception 'Enter how many units were made' using errcode = '22023'; end if;
  if b.units_rejected + b.samples_retained > b.units_made then
    raise exception 'Rejected and sample units are more than the units made' using errcode = '22023';
  end if;
  update public.batch_records set status = 'completed' where id = p_id;
end $$;

-- The owner sends a completed batch back to be corrected (before release).
create or replace function public.reopen_batch(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the owner can reopen a batch record' using errcode = '42501'; end if;
  perform public.batch_for_change(p_id, array['completed']);
  update public.batch_records set status = 'open' where id = p_id;
end $$;

-- Record a production signature (manufactured by / checked by).
create or replace function public.sign_batch(p_id uuid, p_role text, p_name text, p_designation text default '', p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_role not in ('manufactured', 'checked') then
    raise exception 'Release the batch with Release, not as a signature' using errcode = '22023';
  end if;
  perform public.batch_for_change(p_id, array['open', 'completed']);
  if trim(coalesce(p_name, '')) = '' then raise exception 'Enter the name of the person signing' using errcode = '22023'; end if;
  if exists (select 1 from public.batch_record_signoffs where batch_id = p_id and role = p_role) then
    raise exception 'This batch is already signed as %', p_role using errcode = '23505';
  end if;
  insert into public.batch_record_signoffs (batch_id, role, name, designation, signed_on)
  values (p_id, p_role, trim(p_name), trim(coalesce(p_designation, '')), coalesce(p_date, current_date));
end $$;

create or replace function public.unsign_batch(p_id uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.batch_for_change(p_id, array['open', 'completed']);
  delete from public.batch_record_signoffs where batch_id = p_id and role = p_role and role <> 'released';
end $$;

-- Release (owner only): completed, signed as manufactured and checked, every
-- check has a result and none failed. Locks the record.
create or replace function public.release_batch(p_id uuid, p_name text, p_designation text default '', p_date date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_owner() then raise exception 'Only the owner can release a batch' using errcode = '42501'; end if;
  perform public.batch_for_change(p_id, array['completed']);
  if (select count(*) from public.batch_record_signoffs where batch_id = p_id and role in ('manufactured', 'checked')) < 2 then
    raise exception 'The batch must be signed as manufactured and as checked before release' using errcode = '22023';
  end if;
  select count(*) into n from public.batch_record_checks where batch_id = p_id and (passed is null or trim(result) = '');
  if n > 0 then raise exception 'Enter a result and pass/fail for every check (% still blank)', n using errcode = '22023'; end if;
  if exists (select 1 from public.batch_record_checks where batch_id = p_id and passed = false) then
    raise exception 'A check failed, so this batch cannot be released. Reject it instead.' using errcode = '22023';
  end if;
  if trim(coalesce(p_name, '')) = '' then raise exception 'Enter the name of the person releasing' using errcode = '22023'; end if;
  insert into public.batch_record_signoffs (batch_id, role, name, designation, signed_on)
  values (p_id, 'released', trim(p_name), trim(coalesce(p_designation, '')), coalesce(p_date, current_date));
  update public.batch_records set status = 'released' where id = p_id;
end $$;

create or replace function public.reject_batch(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only the owner can reject a batch' using errcode = '42501'; end if;
  perform public.batch_for_change(p_id, array['open', 'completed']);
  if trim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason for rejecting the batch' using errcode = '22023'; end if;
  update public.batch_records set status = 'rejected', reject_reason = trim(p_reason) where id = p_id;
end $$;

-- Put a released batch's good units (made − rejected − samples) into stock,
-- as a batch made of the linked product (its recipe's materials are used).
create or replace function public.record_batch_stock(p_id uuid, p_labour numeric default 0, p_other numeric default 0)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.batch_records; good numeric; run uuid;
begin
  b := public.batch_for_change(p_id, array['released']);
  if b.product_id is null then
    raise exception 'Link the formula to a product first, so the stock knows what was made' using errcode = '22023';
  end if;
  if b.production_id is not null then raise exception 'Batch % is already in stock', b.batch_no using errcode = '22023'; end if;
  good := b.units_made - b.units_rejected - b.samples_retained;
  if good <= 0 then raise exception 'No good units to add to stock' using errcode = '22023'; end if;
  run := public.record_production(b.product_id, b.location_id, good, p_labour, p_other, 'Batch ' || b.batch_no);
  update public.batch_records set production_id = run where id = p_id;
  return run;
end $$;

-- Delete a record issued by mistake (owner only, before anything is signed).
create or replace function public.delete_batch_record(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.batch_records;
begin
  if not public.is_owner() then raise exception 'Only the owner can delete a batch record' using errcode = '42501'; end if;
  b := public.batch_for_change(p_id, array['open']);
  if exists (select 1 from public.batch_record_signoffs where batch_id = p_id) then
    raise exception 'This batch record has signatures, so it is kept. Reject it instead.' using errcode = '22023';
  end if;
  delete from public.batch_records where id = p_id;
end $$;

alter table public.batch_records         enable row level security;
alter table public.batch_record_lines    enable row level security;
alter table public.batch_record_steps    enable row level security;
alter table public.batch_record_checks   enable row level security;
alter table public.batch_record_signoffs enable row level security;

drop policy if exists "store reads batch records" on public.batch_records;
create policy "store reads batch records" on public.batch_records
  for select to authenticated using (public.can_work_at(location_id));
drop policy if exists "store reads batch lines" on public.batch_record_lines;
create policy "store reads batch lines" on public.batch_record_lines
  for select to authenticated using (exists (select 1 from public.batch_records b where b.id = batch_id and public.can_work_at(b.location_id)));
drop policy if exists "store reads batch steps" on public.batch_record_steps;
create policy "store reads batch steps" on public.batch_record_steps
  for select to authenticated using (exists (select 1 from public.batch_records b where b.id = batch_id and public.can_work_at(b.location_id)));
drop policy if exists "store reads batch checks" on public.batch_record_checks;
create policy "store reads batch checks" on public.batch_record_checks
  for select to authenticated using (exists (select 1 from public.batch_records b where b.id = batch_id and public.can_work_at(b.location_id)));
drop policy if exists "store reads batch signoffs" on public.batch_record_signoffs;
create policy "store reads batch signoffs" on public.batch_record_signoffs
  for select to authenticated using (exists (select 1 from public.batch_records b where b.id = batch_id and public.can_work_at(b.location_id)));

revoke all on function public.batch_for_change(uuid, text[]) from public, anon, authenticated;
revoke all on function public.issue_batch_record(uuid, text, uuid, numeric, date, date) from public, anon;
revoke all on function public.save_batch_progress(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.complete_batch(uuid) from public, anon;
revoke all on function public.reopen_batch(uuid) from public, anon;
revoke all on function public.sign_batch(uuid, text, text, text, date) from public, anon;
revoke all on function public.unsign_batch(uuid, text) from public, anon;
revoke all on function public.release_batch(uuid, text, text, date) from public, anon;
revoke all on function public.reject_batch(uuid, text) from public, anon;
revoke all on function public.record_batch_stock(uuid, numeric, numeric) from public, anon;
revoke all on function public.delete_batch_record(uuid) from public, anon;

-- ── Product labels (stickers) ──────────────────────────────────────────────
-- What goes on each product's sticker beyond what the app already knows (name,
-- ingredients from its formula, storage, batch no. and dates from a batch
-- record). Everyone on the team can print labels; only the owner edits them.
create table if not exists public.product_labels (
  product_id   uuid primary key references public.products (id) on delete cascade,
  display_name text not null default '',
  tagline      text not null default '',
  net_content  text not null default '',
  directions   text not null default '',
  warnings     text not null default '',
  storage      text not null default '',
  nafdac_no    text not null default '',
  address      text not null default '',
  ingredients  text not null default '',
  art          text not null default 'leaf' check (art in ('leaf', 'root', 'honey', 'drop', 'flower', 'photo', 'none')),
  image_url    text,
  colour       text not null default '#12512b' check (colour ~ '^#[0-9a-fA-F]{6}$'),
  size         text not null default '90x50' check (size ~ '^[0-9]{2,3}x[0-9]{2,3}$'),
  updated_at   timestamptz not null default now()
);

drop trigger if exists product_labels_touch on public.product_labels;
create trigger product_labels_touch before update on public.product_labels
  for each row execute function public.touch_updated_at();

alter table public.product_labels enable row level security;
drop policy if exists "team reads labels" on public.product_labels;
create policy "team reads labels" on public.product_labels
  for select to authenticated using (public.is_member());
drop policy if exists "owner adds labels" on public.product_labels;
create policy "owner adds labels" on public.product_labels
  for insert to authenticated with check (public.is_owner());
drop policy if exists "owner changes labels" on public.product_labels;
create policy "owner changes labels" on public.product_labels
  for update to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "owner removes labels" on public.product_labels;
create policy "owner removes labels" on public.product_labels
  for delete to authenticated using (public.is_owner());

-- ── Lab tests and certificates (NAFDAC compliance, owner only) ─────────────
-- Each lab test (microbial, heavy metals, toxicity, stability…) or certificate
-- (CAC, trademark, NAFDAC registration, GMP inspection…), optionally tied to a
-- product, formula or batch, with its result lines, dates and expiry. The
-- reports themselves are kept in the private Storage bucket "compliance-files".
create table if not exists public.compliance_docs (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind in ('test', 'certificate')),
  doc_type       text not null check (length(trim(doc_type)) > 0),
  title          text not null default '',
  product_id     uuid references public.products (id) on delete set null,
  formulation_id uuid references public.formulations (id) on delete set null,
  batch_id       uuid references public.batch_records (id) on delete set null,
  issuer         text not null default '',
  reference_no   text not null default '',
  sent_on        date,
  issued_on      date,
  expires_on     date,
  result         text not null default 'pending' check (result in ('pending', 'pass', 'fail', 'na')),
  cost           numeric(14, 2) check (cost >= 0),
  notes          text not null default '',
  created_by     uuid references public.profiles (id) default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (expires_on is null or issued_on is null or expires_on > issued_on)
);
create index if not exists compliance_docs_expiry_idx on public.compliance_docs (expires_on);
create index if not exists compliance_docs_product_idx on public.compliance_docs (product_id);

create table if not exists public.compliance_results (
  id            uuid primary key default gen_random_uuid(),
  doc_id        uuid not null references public.compliance_docs (id) on delete cascade,
  position      int not null default 0,
  parameter     text not null check (length(trim(parameter)) > 0),
  specification text not null default '',
  result        text not null default '',
  passed        boolean
);
create index if not exists compliance_results_idx on public.compliance_results (doc_id, position);

create table if not exists public.compliance_files (
  id         uuid primary key default gen_random_uuid(),
  doc_id     uuid not null references public.compliance_docs (id) on delete cascade,
  path       text not null unique,
  name       text not null default '',
  mime_type  text not null default '',
  size_bytes bigint,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists compliance_files_idx on public.compliance_files (doc_id, created_at);

drop trigger if exists compliance_docs_touch on public.compliance_docs;
create trigger compliance_docs_touch before update on public.compliance_docs
  for each row execute function public.touch_updated_at();

-- Save a test or certificate with its result lines in one go.
create or replace function public.save_compliance_doc(p_id uuid, p_head jsonb, p_results jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare d_id uuid := p_id;
begin
  if not public.is_owner() then raise exception 'Only the owner can record lab tests and certificates' using errcode = '42501'; end if;
  if trim(coalesce(p_head ->> 'doc_type', '')) = '' then raise exception 'Choose what kind of test or certificate this is' using errcode = '22023'; end if;
  if nullif(p_head ->> 'expires_on', '') is not null and nullif(p_head ->> 'issued_on', '') is not null
     and (p_head ->> 'expires_on')::date <= (p_head ->> 'issued_on')::date then
    raise exception 'The expiry date must be after the date issued' using errcode = '22023';
  end if;
  if d_id is null then
    insert into public.compliance_docs (kind, doc_type) values (coalesce(nullif(p_head ->> 'kind', ''), 'test'), trim(p_head ->> 'doc_type'))
    returning id into d_id;
  elsif not exists (select 1 from public.compliance_docs where id = d_id) then
    raise exception 'Record not found' using errcode = 'P0002';
  end if;
  update public.compliance_docs set
    kind           = coalesce(nullif(p_head ->> 'kind', ''), kind),
    doc_type       = trim(p_head ->> 'doc_type'),
    title          = coalesce(p_head ->> 'title', ''),
    product_id     = nullif(p_head ->> 'product_id', '')::uuid,
    formulation_id = nullif(p_head ->> 'formulation_id', '')::uuid,
    batch_id       = nullif(p_head ->> 'batch_id', '')::uuid,
    issuer         = coalesce(p_head ->> 'issuer', ''),
    reference_no   = coalesce(p_head ->> 'reference_no', ''),
    sent_on        = nullif(p_head ->> 'sent_on', '')::date,
    issued_on      = nullif(p_head ->> 'issued_on', '')::date,
    expires_on     = nullif(p_head ->> 'expires_on', '')::date,
    result         = coalesce(nullif(p_head ->> 'result', ''), 'pending'),
    cost           = nullif(p_head ->> 'cost', '')::numeric,
    notes          = coalesce(p_head ->> 'notes', '')
  where id = d_id;
  delete from public.compliance_results where doc_id = d_id;
  insert into public.compliance_results (doc_id, position, parameter, specification, result, passed)
  select d_id, ord, trim(x ->> 'parameter'), coalesce(x ->> 'specification', ''), coalesce(x ->> 'result', ''), nullif(x ->> 'passed', '')::boolean
    from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) with ordinality as r(x, ord)
   where trim(coalesce(x ->> 'parameter', '')) <> '';
  return d_id;
end $$;

alter table public.compliance_docs    enable row level security;
alter table public.compliance_results enable row level security;
alter table public.compliance_files   enable row level security;

drop policy if exists "owner reads compliance" on public.compliance_docs;
create policy "owner reads compliance" on public.compliance_docs for select to authenticated using (public.is_owner());
drop policy if exists "owner deletes compliance" on public.compliance_docs;
create policy "owner deletes compliance" on public.compliance_docs for delete to authenticated using (public.is_owner());
drop policy if exists "owner reads compliance results" on public.compliance_results;
create policy "owner reads compliance results" on public.compliance_results for select to authenticated using (public.is_owner());
drop policy if exists "owner reads compliance files" on public.compliance_files;
create policy "owner reads compliance files" on public.compliance_files for select to authenticated using (public.is_owner());
drop policy if exists "owner adds compliance files" on public.compliance_files;
create policy "owner adds compliance files" on public.compliance_files for insert to authenticated with check (public.is_owner());
drop policy if exists "owner deletes compliance files" on public.compliance_files;
create policy "owner deletes compliance files" on public.compliance_files for delete to authenticated using (public.is_owner());

revoke all on function public.save_compliance_doc(uuid, jsonb, jsonb) from public, anon;

-- Storage for the reports: private, owner only, opened through signed links.
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('compliance-files', 'compliance-files', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  drop policy if exists "owner reads compliance files" on storage.objects;
  create policy "owner reads compliance files" on storage.objects
    for select to authenticated using (bucket_id = 'compliance-files' and public.is_owner());
  drop policy if exists "owner adds compliance files" on storage.objects;
  create policy "owner adds compliance files" on storage.objects
    for insert to authenticated with check (bucket_id = 'compliance-files' and public.is_owner());
  drop policy if exists "owner removes compliance files" on storage.objects;
  create policy "owner removes compliance files" on storage.objects
    for delete to authenticated using (bucket_id = 'compliance-files' and public.is_owner());
end $$;

-- ── Product photos and patient files ───────────────────────────────────────
-- A public Storage bucket: anyone with a photo's link can see it (they show in
-- the app and on nothing private), but only an owner can add, replace or remove
-- one. Skipped where Supabase Storage isn't present (the local tests).
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  -- Patient files: private. Opened only through short-lived signed links.
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('patient-files', 'patient-files', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "clinic reads patient files" on storage.objects;
  create policy "clinic reads patient files" on storage.objects
    for select to authenticated using (bucket_id = 'patient-files' and public.can_see_patients());
  drop policy if exists "clinic adds patient files" on storage.objects;
  create policy "clinic adds patient files" on storage.objects
    for insert to authenticated with check (bucket_id = 'patient-files' and public.can_see_patients());
  drop policy if exists "owner removes patient files" on storage.objects;
  create policy "owner removes patient files" on storage.objects
    for delete to authenticated using (bucket_id = 'patient-files' and public.is_owner());

  drop policy if exists "owner adds product photos" on storage.objects;
  create policy "owner adds product photos" on storage.objects
    for insert to authenticated with check (bucket_id = 'product-images' and public.is_owner());
  drop policy if exists "owner replaces product photos" on storage.objects;
  create policy "owner replaces product photos" on storage.objects
    for update to authenticated using (bucket_id = 'product-images' and public.is_owner())
    with check (bucket_id = 'product-images' and public.is_owner());
  drop policy if exists "owner removes product photos" on storage.objects;
  create policy "owner removes product photos" on storage.objects
    for delete to authenticated using (bucket_id = 'product-images' and public.is_owner());
end $$;

-- ── API access ─────────────────────────────────────────────────────────────
-- Newer Supabase projects no longer expose new tables to the API by default,
-- so grant the signed-in role access explicitly. Row level security above still
-- decides which rows each person can read or change; anon gets nothing.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- Internal helper: only other functions call it.
revoke all on function public.batch_for_change(uuid, text[]) from public, anon, authenticated;
