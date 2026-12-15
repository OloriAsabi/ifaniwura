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
  if (new.role is distinct from old.role or new.location_id is distinct from old.location_id)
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
-- cost_price is in Naira so all stock is valued in one currency. Selling
-- prices are kept per currency: Nigerian stores sell in ₦, the UK in £.
create table if not exists public.products (
  id             uuid primary key default gen_random_uuid(),
  sku            text not null unique,
  name           text not null,
  category       text not null default '',
  unit           text not null default 'pcs',
  cost_price     numeric(14, 2) not null default 0 check (cost_price >= 0),
  sell_price     numeric(14, 2) not null default 0 check (sell_price >= 0),
  sell_price_gbp numeric(14, 2) not null default 0 check (sell_price_gbp >= 0),
  reorder_level  integer not null default 0 check (reorder_level >= 0),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) default auth.uid()
);

create index if not exists products_name_idx on public.products (lower(name));

-- ── Transfers between stores ───────────────────────────────────────────────
-- Sending takes the stock out of the origin at once; it is added to the
-- destination only when someone there confirms it arrived. Until then it is
-- "in transit" and counted in neither store.
create table if not exists public.transfers (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references public.products (id) on delete restrict,
  from_location_id uuid not null references public.locations (id),
  to_location_id   uuid not null references public.locations (id),
  quantity         integer not null check (quantity > 0),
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
-- a "sale" can never add stock by a typo. unit_price is in the store's currency.
create table if not exists public.stock_movements (
  id          bigint generated always as identity primary key,
  product_id  uuid not null references public.products (id) on delete restrict,
  location_id uuid not null references public.locations (id),
  kind        text not null check (kind in ('opening', 'receive', 'sale', 'return', 'damage', 'adjust', 'transfer_out', 'transfer_in')),
  quantity    integer not null check (quantity <> 0),
  unit_price  numeric(14, 2),
  transfer_id uuid references public.transfers (id),
  note        text not null default '',
  created_by  uuid not null references public.profiles (id) default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint sign_matches_kind check (
    (kind in ('opening', 'receive', 'return', 'transfer_in') and quantity > 0) or
    (kind in ('sale', 'damage', 'transfer_out') and quantity < 0) or
    (kind = 'adjust')
  ),
  constraint transfer_lines_name_transfer check ((kind like 'transfer%') = (transfer_id is not null))
);

create index if not exists movements_product_idx on public.stock_movements (product_id, location_id, created_at desc);
create index if not exists movements_created_idx on public.stock_movements (created_at desc);

-- A store's stock may not go below zero. The product row is locked first, so
-- two staff selling the last item at the same moment cannot both succeed.
create or replace function public.check_stock_not_negative()
returns trigger language plpgsql as $$
declare on_hand integer;
begin
  -- Checked here as well as in the access rules so the person is told the real
  -- reason, not "not enough stock" at a store they cannot use.
  if auth.uid() is not null and not public.can_work_at(new.location_id) then
    raise exception 'You can only record stock at your own store' using errcode = '42501';
  end if;
  perform 1 from public.products where id = new.product_id for update;
  select coalesce(sum(quantity), 0) into on_hand
    from public.stock_movements
   where product_id = new.product_id and location_id = new.location_id;
  if on_hand + new.quantity < 0 then
    raise exception 'Not enough stock at this store: % on hand, tried to remove %', on_hand, -new.quantity
      using errcode = 'P0001';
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
create or replace function public.send_transfer(p_product uuid, p_from uuid, p_to uuid, p_quantity integer, p_note text default '')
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

revoke all on function public.send_transfer(uuid, uuid, uuid, integer, text) from public, anon;
revoke all on function public.close_transfer(uuid, boolean) from public, anon;
grant execute on function public.send_transfer(uuid, uuid, uuid, integer, text) to authenticated;
grant execute on function public.close_transfer(uuid, boolean) to authenticated;

-- ── Stock on hand, per store ───────────────────────────────────────────────
create or replace view public.stock_levels with (security_invoker = true) as
select m.product_id, m.location_id, sum(m.quantity)::integer as on_hand, max(m.created_at) as last_movement_at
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
    -- Transfer lines are written only by send_transfer / close_transfer.
    and kind not in ('transfer_out', 'transfer_in')
  );
