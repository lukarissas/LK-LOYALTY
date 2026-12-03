create schema loyalty_private;
revoke all on schema loyalty_private from public, anon, authenticated;
grant usage on schema loyalty_private to authenticated;

create table public.loyalty_businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  points_per_visit integer not null default 10 check (points_per_visit between 1 and 100000)
);

create table public.loyalty_members (
  business_id uuid not null references public.loyalty_businesses(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'staff')),
  active boolean not null default true,
  primary key (business_id, user_id)
);

create table public.loyalty_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.loyalty_businesses(id),
  display_name text not null check (length(btrim(display_name)) between 1 and 120),
  phone text not null check (phone ~ '^[+]?[0-9]{7,15}$'),
  points integer not null default 0 check (points >= 0),
  unique (business_id, phone),
  unique (business_id, id)
);

create table public.loyalty_rewards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.loyalty_businesses(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  cost integer not null check (cost > 0),
  active boolean not null default true,
  unique (business_id, id)
);

create table public.loyalty_movements (
  business_id uuid not null,
  request_id uuid not null,
  customer_id uuid not null,
  reward_id uuid,
  actor_id uuid not null,
  delta integer not null,
  balance_after integer not null check (balance_after >= 0),
  created_at timestamptz not null default now(),
  primary key (business_id, request_id),
  foreign key (business_id, customer_id) references public.loyalty_customers(business_id, id),
  foreign key (business_id, reward_id) references public.loyalty_rewards(business_id, id),
  check ((reward_id is null and delta > 0) or (reward_id is not null and delta < 0))
);

alter table public.loyalty_businesses enable row level security;
alter table public.loyalty_members enable row level security;
alter table public.loyalty_customers enable row level security;
alter table public.loyalty_rewards enable row level security;
alter table public.loyalty_movements enable row level security;

revoke all on public.loyalty_businesses, public.loyalty_members, public.loyalty_customers,
  public.loyalty_rewards, public.loyalty_movements from public, anon, authenticated;
grant select on public.loyalty_businesses, public.loyalty_members, public.loyalty_customers,
  public.loyalty_rewards, public.loyalty_movements to authenticated;
grant insert (business_id, display_name, phone) on public.loyalty_customers to authenticated;
grant insert (business_id, name, cost), update (name, cost, active) on public.loyalty_rewards to authenticated;

create policy loyalty_member_self on public.loyalty_members for select to authenticated
  using (user_id = (select auth.uid()) and active);

create policy loyalty_business_read on public.loyalty_businesses for select to authenticated
  using (id in (select business_id from public.loyalty_members));
create policy loyalty_customer_read on public.loyalty_customers for select to authenticated
  using (business_id in (select business_id from public.loyalty_members));
create policy loyalty_reward_read on public.loyalty_rewards for select to authenticated
  using (business_id in (select business_id from public.loyalty_members));
create policy loyalty_movement_read on public.loyalty_movements for select to authenticated
  using (business_id in (select business_id from public.loyalty_members));

create policy loyalty_customer_register on public.loyalty_customers for insert to authenticated
  with check (business_id in (select business_id from public.loyalty_members));
create policy loyalty_reward_create on public.loyalty_rewards for insert to authenticated
  with check (business_id in (select business_id from public.loyalty_members where role in ('owner', 'admin')));
create policy loyalty_reward_edit on public.loyalty_rewards for update to authenticated
  using (business_id in (select business_id from public.loyalty_members where role in ('owner', 'admin')))
  with check (business_id in (select business_id from public.loyalty_members where role in ('owner', 'admin')));

create index loyalty_movements_customer_history
  on public.loyalty_movements (business_id, customer_id, created_at desc);

create function loyalty_private.record_movement(
  p_business uuid, p_customer uuid, p_request uuid, p_reward uuid
) returns public.loyalty_movements
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  old_movement public.loyalty_movements;
  current_points integer;
  points_change integer;
begin
  if actor is null or not exists (
    select 1 from public.loyalty_members
    where business_id = p_business and user_id = actor and active
  ) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  if p_request is null then
    raise exception 'Se requiere un identificador de operación' using errcode = '22023';
  end if;

  -- Serialize retries before locking the balance, including a reused ID for a different customer.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text || ':' || p_request::text, 0));
  select * into old_movement from public.loyalty_movements
    where business_id = p_business and request_id = p_request;
  if found then
    if old_movement.customer_id is distinct from p_customer
      or old_movement.reward_id is distinct from p_reward
      or old_movement.actor_id is distinct from actor then
      raise exception 'Identificador de operación reutilizado' using errcode = '22023';
    end if;
    return old_movement;
  end if;

  select points into current_points from public.loyalty_customers
    where business_id = p_business and id = p_customer for update;
  if not found then
    raise exception 'Cliente no disponible' using errcode = '22023';
  end if;

  if p_reward is null then
    select points_per_visit into points_change from public.loyalty_businesses where id = p_business;
  else
    select -cost into points_change from public.loyalty_rewards
      where business_id = p_business and id = p_reward and active for share;
    if not found then
      raise exception 'Recompensa no disponible' using errcode = '22023';
    end if;
  end if;

  if current_points::bigint + points_change not between 0 and 2147483647 then
    raise exception 'Saldo fuera del rango permitido' using errcode = '22023';
  end if;
  update public.loyalty_customers set points = current_points + points_change
    where business_id = p_business and id = p_customer;
  insert into public.loyalty_movements (
    business_id, request_id, customer_id, reward_id, actor_id, delta, balance_after
  ) values (
    p_business, p_request, p_customer, p_reward, actor, points_change, current_points + points_change
  ) returning * into old_movement;
  return old_movement;
end;
$$;

create function public.loyalty_record_movement(
  p_business uuid, p_customer uuid, p_request uuid, p_reward uuid default null
) returns public.loyalty_movements
language sql security invoker set search_path = ''
as $$
  select loyalty_private.record_movement(p_business, p_customer, p_request, p_reward);
$$;

revoke all on function loyalty_private.record_movement(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.loyalty_record_movement(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function loyalty_private.record_movement(uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.loyalty_record_movement(uuid, uuid, uuid, uuid) to authenticated;
