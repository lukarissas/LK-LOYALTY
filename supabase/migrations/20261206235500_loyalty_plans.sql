alter table public.product_entitlements add column loyalty_plan text;
update public.product_entitlements set loyalty_plan = 'pro' where product = 'loyalty';
alter table public.product_entitlements add constraint product_entitlements_loyalty_plan
  check (loyalty_plan is null or (product = 'loyalty' and loyalty_plan in ('basic', 'pro', 'business')));
grant select (loyalty_plan) on public.product_entitlements to authenticated;

create table loyalty_private.plan_locations (
  business_id uuid primary key references public.loyalty_businesses(id),
  organization_id uuid not null references public.organizations(id),
  primary_location boolean not null default false
);
create unique index loyalty_one_primary_location
  on loyalty_private.plan_locations(organization_id) where primary_location;
alter table loyalty_private.plan_locations enable row level security;
revoke all on loyalty_private.plan_locations from public, anon, authenticated;

-- Only unambiguous existing business-to-license relationships are migrated.
with candidates as (
  select distinct b.id as business_id, e.organization_id
  from public.loyalty_businesses b
  join public.loyalty_members l on l.business_id = b.id and l.role = 'owner' and l.active
  join public.organization_members m on m.user_id = l.user_id and m.active and m.role in ('owner', 'admin')
  join public.product_entitlements e on e.organization_id = m.organization_id and e.product = 'loyalty'
), unique_links as (
  select business_id, organization_id from (
    select *, count(*) over (partition by business_id) as organizations,
      count(*) over (partition by organization_id) as businesses from candidates
  ) counted where organizations = 1 and businesses = 1
)
insert into loyalty_private.plan_locations(business_id, organization_id, primary_location)
select business_id, organization_id, true from unique_links;

create function loyalty_private.location_plan(p_business uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(e.loyalty_plan, 'basic')
  from loyalty_private.plan_locations l
  join public.product_entitlements e on e.organization_id = l.organization_id and e.product = 'loyalty'
  where l.business_id = p_business and e.state in ('active', 'trial') and e.starts_at <= now()
    and (e.ends_at is null or e.ends_at > now())
    and (l.primary_location or e.loyalty_plan = 'business');
$$;

create function public.loyalty_list_plan_locations()
returns table(business_id uuid, organization_id uuid, plan text, state text, ends_at timestamptz, can_add_location boolean)
language sql stable security definer set search_path = '' as $$
  select l.business_id, l.organization_id, loyalty_private.location_plan(l.business_id), e.state, e.ends_at,
    (m.role in ('owner', 'admin') and l.primary_location and e.loyalty_plan = 'business')
  from loyalty_private.plan_locations l
  join public.loyalty_members m on m.business_id = l.business_id and m.user_id = (select auth.uid()) and m.active
  join public.product_entitlements e on e.organization_id = l.organization_id and e.product = 'loyalty'
  where loyalty_private.location_plan(l.business_id) is not null;
$$;

create function public.loyalty_add_location(p_business uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  location uuid;
begin
  select l.organization_id into org from loyalty_private.plan_locations l
  join public.loyalty_members m on m.business_id = l.business_id
  where l.business_id = p_business and l.primary_location
    and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin') and m.active;
  perform 1 from public.organizations where id = org for update;
  if org is null or loyalty_private.location_plan(p_business) is distinct from 'business' then
    raise exception 'La gestión de varias sedes requiere Business' using errcode = '42501';
  end if;

  insert into public.loyalty_businesses(name) values (btrim(p_name))
    returning id into location;
  insert into loyalty_private.plan_locations(business_id, organization_id)
    values (location, org);
  insert into public.loyalty_members(business_id, user_id, role)
    select location, user_id, role from public.loyalty_members
    where business_id = p_business and active and role in ('owner', 'admin');
  return location;
end;
$$;

-- Assign or change the paid plan or start a seven-day trial from the administrative backend.
create function public.loyalty_assign_plan(
  p_organization uuid, p_business uuid, p_plan text, p_state text default 'trial',
  p_ends_at timestamptz default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_plan is null or p_plan not in ('basic', 'pro', 'business')
    or p_state is null or p_state not in ('trial', 'active')
    or (p_state = 'trial' and p_ends_at is not null)
    or (p_ends_at is not null and p_ends_at <= now()) then
    raise exception 'Plan, estado o vigencia inválidos' using errcode = '22023';
  end if;

  perform 1 from public.organizations where id = p_organization for update;
  if not found or not exists (
    select 1 from public.loyalty_members l join public.organization_members m on m.user_id = l.user_id
    where l.business_id = p_business and l.role = 'owner' and l.active
      and m.organization_id = p_organization and m.role in ('owner', 'admin') and m.active
  ) then raise exception 'El negocio debe pertenecer a la organización' using errcode = '42501'; end if;

  insert into loyalty_private.plan_locations(business_id, organization_id, primary_location)
    values (p_business, p_organization, true) on conflict (business_id) do nothing;
  if not exists (select 1 from loyalty_private.plan_locations
    where business_id = p_business and organization_id = p_organization and primary_location)
  then raise exception 'El negocio ya está vinculado a otra licencia' using errcode = '23505'; end if;

  insert into public.product_entitlements as current_entitlement
    (organization_id, product, state, starts_at, ends_at, loyalty_plan)
    values (p_organization, 'loyalty', p_state, now(),
      case when p_state = 'trial' then now() + interval '7 days' else p_ends_at end, p_plan)
  on conflict (organization_id, product) do update set
    loyalty_plan = excluded.loyalty_plan, state = excluded.state,
    starts_at = case when excluded.state = 'trial' and current_entitlement.state = 'trial'
      then current_entitlement.starts_at else excluded.starts_at end,
    ends_at = case when excluded.state = 'trial' and current_entitlement.state = 'trial'
      then current_entitlement.ends_at else excluded.ends_at end;
end;
$$;

alter function public.loyalty_analytics(uuid, integer) set schema loyalty_private;
revoke all on function loyalty_private.loyalty_analytics(uuid, integer) from public, anon, authenticated;
create function public.loyalty_analytics(p_business uuid, p_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  plan text := loyalty_private.location_plan(p_business);
begin
  if plan is null or plan not in ('pro', 'business') then
    raise exception 'Las estadísticas ampliadas requieren Pro o Business' using errcode = '42501';
  end if;
  return loyalty_private.loyalty_analytics(p_business, p_days);
end;
$$;

revoke all on function loyalty_private.location_plan(uuid), public.loyalty_list_plan_locations(),
  public.loyalty_add_location(uuid, text), public.loyalty_assign_plan(uuid, uuid, text, text, timestamptz),
  public.loyalty_analytics(uuid, integer) from public, anon, authenticated;
grant execute on function public.loyalty_list_plan_locations(), public.loyalty_add_location(uuid, text),
  public.loyalty_analytics(uuid, integer) to authenticated;
grant execute on function public.loyalty_assign_plan(uuid, uuid, text, text, timestamptz) to service_role;

create function loyalty_private.can_use_location(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select loyalty_private.location_plan(p_business) is not null and exists (
    select 1 from public.loyalty_members m
    where m.business_id = p_business and m.user_id = (select auth.uid()) and m.active
  );
$$;
revoke all on function loyalty_private.can_use_location(uuid) from public, anon, authenticated;
grant execute on function loyalty_private.can_use_location(uuid) to authenticated;

create policy loyalty_plan_business_access on public.loyalty_businesses
  as restrictive for all to authenticated
  using (loyalty_private.can_use_location(id)) with check (loyalty_private.can_use_location(id));
create policy loyalty_plan_customer_access on public.loyalty_customers
  as restrictive for all to authenticated
  using (loyalty_private.can_use_location(business_id)) with check (loyalty_private.can_use_location(business_id));
create policy loyalty_plan_reward_access on public.loyalty_rewards
  as restrictive for all to authenticated
  using (loyalty_private.can_use_location(business_id)) with check (loyalty_private.can_use_location(business_id));
create policy loyalty_plan_movement_access on public.loyalty_movements
  as restrictive for all to authenticated
  using (loyalty_private.can_use_location(business_id)) with check (loyalty_private.can_use_location(business_id));
create policy loyalty_plan_rule_access on public.loyalty_point_rules
  as restrictive for all to authenticated
  using (loyalty_private.can_use_location(business_id)) with check (loyalty_private.can_use_location(business_id));

-- Also enforce access on the writes performed by existing privileged RPCs.
create function loyalty_private.require_location_plan()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if loyalty_private.location_plan(new.business_id) is null then
    raise exception 'La sede no tiene un plan vigente' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function loyalty_private.require_location_plan() from public, anon, authenticated;

create trigger loyalty_plan_check_points before insert on public.loyalty_movements
  for each row execute function loyalty_private.require_location_plan();
create trigger loyalty_plan_check_cards before insert or update on loyalty_private.customer_cards
  for each row execute function loyalty_private.require_location_plan();
create trigger loyalty_plan_check_customers before insert or update on public.loyalty_customers
  for each row execute function loyalty_private.require_location_plan();
create trigger loyalty_plan_check_enrollment before insert or update on loyalty_private.enrollment_links
  for each row execute function loyalty_private.require_location_plan();

create function loyalty_private.sync_location_managers()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
begin
  select organization_id into org from loyalty_private.plan_locations
    where business_id = new.business_id and primary_location;
  if org is null then return new; end if;

  if new.active and new.role in ('owner', 'admin') then
    insert into public.loyalty_members(business_id, user_id, role, active)
    select business_id, new.user_id, new.role, true from loyalty_private.plan_locations
      where organization_id = org and not primary_location
    on conflict (business_id, user_id) do update set role = excluded.role, active = true;
  elsif tg_op = 'UPDATE' and old.role in ('owner', 'admin') then
    update public.loyalty_members m set active = false
    from loyalty_private.plan_locations l
    where l.organization_id = org and not l.primary_location and m.business_id = l.business_id
      and m.user_id = new.user_id and m.role in ('owner', 'admin');
  end if;

  return new;
end;
$$;
revoke all on function loyalty_private.sync_location_managers() from public, anon, authenticated;
create trigger loyalty_sync_branch_managers after insert or update of role, active on public.loyalty_members
  for each row execute function loyalty_private.sync_location_managers();
