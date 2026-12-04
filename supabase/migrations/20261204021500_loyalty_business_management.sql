alter table public.loyalty_businesses
  add column email text not null default '' check (length(email) <= 254),
  add column phone text not null default '' check (length(phone) <= 40),
  add column address text not null default '' check (length(address) <= 240);

grant update (name, email, phone, address, points_per_visit) on public.loyalty_businesses to authenticated;
create policy loyalty_business_edit on public.loyalty_businesses for update to authenticated
  using (id in (select business_id from public.loyalty_members where role in ('owner', 'admin')))
  with check (id in (select business_id from public.loyalty_members where role in ('owner', 'admin')));

alter table public.loyalty_customers
  add column archived_at timestamptz;
alter policy loyalty_customer_read on public.loyalty_customers
  using (archived_at is null and business_id in (select business_id from public.loyalty_members));

create function loyalty_private.archive_customer(p_business uuid, p_customer uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.loyalty_members where business_id = p_business and user_id = (select auth.uid())
      and active and role in ('owner', 'admin')
  ) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  update public.loyalty_customers set archived_at = now()
    where business_id = p_business and id = p_customer and archived_at is null;
  if not found then return false; end if;
  delete from loyalty_private.customer_cards where business_id = p_business and customer_id = p_customer;
  return true;
end;
$$;

create function loyalty_private.list_team(p_business uuid)
returns table (user_id uuid, email text, role text)
language sql stable security definer set search_path = ''
as $$
  select member.user_id, account.email::text, member.role
  from public.loyalty_members as member
  join auth.users as account on account.id = member.user_id
  where member.business_id = p_business and member.active
    and exists (
      select 1 from public.loyalty_members as owner
      where owner.business_id = p_business and owner.user_id = (select auth.uid())
        and owner.active and owner.role = 'owner'
    )
  order by account.email, member.user_id;
$$;

create function loyalty_private.remove_member(p_business uuid, p_user uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.loyalty_members where business_id = p_business and user_id = (select auth.uid())
      and active and role = 'owner'
  ) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  update public.loyalty_members set active = false
    where business_id = p_business and user_id = p_user and active and role in ('admin', 'staff');
  return found;
end;
$$;

create function public.loyalty_archive_customer(p_business uuid, p_customer uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select loyalty_private.archive_customer(p_business, p_customer); $$;
create function public.loyalty_list_team(p_business uuid)
returns table (user_id uuid, email text, role text)
language sql stable security invoker set search_path = ''
as $$ select * from loyalty_private.list_team(p_business); $$;
create function public.loyalty_remove_member(p_business uuid, p_user uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select loyalty_private.remove_member(p_business, p_user); $$;

revoke all on function loyalty_private.archive_customer(uuid, uuid), loyalty_private.list_team(uuid),
  loyalty_private.remove_member(uuid, uuid), public.loyalty_archive_customer(uuid, uuid),
  public.loyalty_list_team(uuid), public.loyalty_remove_member(uuid, uuid) from public, anon, authenticated;
grant execute on function loyalty_private.archive_customer(uuid, uuid), loyalty_private.list_team(uuid),
  loyalty_private.remove_member(uuid, uuid), public.loyalty_archive_customer(uuid, uuid),
  public.loyalty_list_team(uuid), public.loyalty_remove_member(uuid, uuid) to authenticated;

create or replace function loyalty_private.record_movement(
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
    where business_id = p_business and id = p_customer and archived_at is null for update;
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

create or replace function loyalty_private.replace_customer_card(
  p_business uuid, p_customer uuid, p_revoke boolean
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  token uuid;
begin
  if actor is null or not exists (
    select 1 from public.loyalty_members
    where business_id = p_business and user_id = actor and active
      and role in ('owner', 'admin')
  ) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  if p_revoke is null then
    raise exception 'Operación de tarjeta inválida' using errcode = '22023';
  end if;

  -- Use the customer row to serialize initial issuance, rotation and revocation.
  perform 1 from public.loyalty_customers
    where business_id = p_business and id = p_customer and archived_at is null for update;
  if not found then
    raise exception 'Cliente no disponible' using errcode = '22023';
  end if;

  if p_revoke then
    delete from loyalty_private.customer_cards
      where business_id = p_business and customer_id = p_customer;
    return null;
  end if;

  token := pg_catalog.gen_random_uuid();
  insert into loyalty_private.customer_cards
    (business_id, customer_id, token_digest, issued_by)
  values
    (p_business, p_customer, pg_catalog.sha256(pg_catalog.convert_to(token::text, 'UTF8')), actor)
  on conflict (business_id, customer_id) do update
    set token_digest = excluded.token_digest, issued_at = now(), issued_by = excluded.issued_by;
  return token;
end;
$$;

