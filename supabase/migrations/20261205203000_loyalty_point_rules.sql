create table public.loyalty_point_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.loyalty_businesses(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  points integer not null check (points between 1 and 100000),
  active boolean not null default true
);
alter table public.loyalty_point_rules enable row level security;
revoke all on public.loyalty_point_rules from public, anon, authenticated;
grant select on public.loyalty_point_rules to authenticated;
grant insert (business_id, name, points), update (name, points, active) on public.loyalty_point_rules to authenticated;
create policy loyalty_point_rules_read on public.loyalty_point_rules for select to authenticated
  using (business_id in (select business_id from public.loyalty_members));
create policy loyalty_point_rules_write on public.loyalty_point_rules for all to authenticated
  using (business_id in (select business_id from public.loyalty_members where role in ('owner', 'admin')))
  with check (business_id in (select business_id from public.loyalty_members where role in ('owner', 'admin')));

alter table public.loyalty_movements drop constraint loyalty_movements_check;
alter table public.loyalty_movements
  add column kind text,
  add column reason text,
  add column rule_id uuid references public.loyalty_point_rules(id),
  add check (
    (kind is null and ((reward_id is null and delta > 0) or (reward_id is not null and delta < 0)))
    or (kind is not null and kind = 'rule' and reward_id is null and rule_id is not null and delta > 0 and reason is not null)
    or (kind is not null and kind = 'adjustment' and reward_id is null and rule_id is null and delta <> 0 and reason is not null)
  );

create function loyalty_private.record_points(
  p_business uuid, p_customer uuid, p_request uuid, p_rule uuid, p_delta integer, p_reason text
) returns public.loyalty_movements
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  member_role text;
  entry public.loyalty_movements;
  points_delta integer := p_delta;
  note text := nullif(btrim(p_reason), '');
  kind_value text := case when p_rule is null then 'adjustment' else 'rule' end;
  balance bigint;
begin
  select role into member_role from public.loyalty_members
    where business_id = p_business and user_id = actor and active;
  if not found or (p_rule is null and member_role not in ('owner', 'admin')) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  if p_request is null or
    (p_rule is null and (p_delta is null or p_delta = 0 or abs(p_delta::bigint) > 100000
      or note is null or length(note) > 200)) or
    (p_rule is not null and (p_delta is not null or note is not null)) then
    raise exception 'Movimiento inválido' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text || ':' || p_request::text, 0));
  select * into entry from public.loyalty_movements where business_id = p_business and request_id = p_request;
  if found then
    if entry.customer_id is distinct from p_customer or entry.actor_id is distinct from actor
      or entry.kind is distinct from kind_value or entry.rule_id is distinct from p_rule
      or (p_rule is null and (entry.delta is distinct from p_delta or entry.reason is distinct from note)) then
      raise exception 'Identificador de operación reutilizado' using errcode = '22023';
    end if;
    return entry;
  end if;

  select points into balance from public.loyalty_customers
    where business_id = p_business and id = p_customer and archived_at is null for update;
  if not found then raise exception 'Cliente no disponible' using errcode = '22023'; end if;

  if p_rule is not null then
    select points, name into points_delta, note from public.loyalty_point_rules
      where business_id = p_business and id = p_rule and active for share;
    if not found then raise exception 'Regla no disponible' using errcode = '22023'; end if;
  end if;
  balance := balance + points_delta;
  if balance not between 0 and 2147483647 then
    raise exception 'Saldo fuera del rango permitido' using errcode = '22023';
  end if;
  update public.loyalty_customers set points = balance where business_id = p_business and id = p_customer;
  insert into public.loyalty_movements
    (business_id, request_id, customer_id, actor_id, delta, balance_after, kind, reason, rule_id)
    values (p_business, p_request, p_customer, actor, points_delta, balance, kind_value, note, p_rule)
    returning * into entry;
  return entry;
end;
$$;

create function public.loyalty_record_points(
  p_business uuid, p_customer uuid, p_request uuid, p_rule uuid, p_delta integer, p_reason text
) returns public.loyalty_movements language sql security invoker set search_path = ''
as $$ select loyalty_private.record_points(p_business, p_customer, p_request, p_rule, p_delta, p_reason); $$;

revoke all on function public.loyalty_record_points(uuid, uuid, uuid, uuid, integer, text),
  loyalty_private.record_points(uuid, uuid, uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.loyalty_record_points(uuid, uuid, uuid, uuid, integer, text),
  loyalty_private.record_points(uuid, uuid, uuid, uuid, integer, text) to authenticated;

-- Keep previously issued visit and redemption requests compatible.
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
    if old_movement.kind is not null
      or old_movement.customer_id is distinct from p_customer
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


-- The Wallet signer receives only the business name for a live bearer token.
create function public.loyalty_wallet_business(p_token uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select business.name
  from loyalty_private.customer_cards as card
  join public.loyalty_customers as customer
    on customer.id = card.customer_id and customer.business_id = card.business_id
  join public.loyalty_businesses as business on business.id = card.business_id
  where card.token_digest = pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'))
    and customer.archived_at is null
  limit 1;
$$;
revoke all on function public.loyalty_wallet_business(uuid) from public, anon, authenticated;
grant execute on function public.loyalty_wallet_business(uuid) to service_role;

create function loyalty_private.issue_customer_card(p_business uuid, p_customer uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  token uuid;
begin
  if actor is null or not exists (
    select 1 from public.loyalty_members where business_id = p_business and user_id = actor and active
  ) then
    raise exception 'Acceso denegado' using errcode = '42501';
  end if;
  perform 1 from public.loyalty_customers
    where business_id = p_business and id = p_customer and archived_at is null for update;
  if not found then raise exception 'Cliente no disponible' using errcode = '22023'; end if;

  token := pg_catalog.gen_random_uuid();
  insert into loyalty_private.customer_cards (business_id, customer_id, token_digest, issued_by)
  values (p_business, p_customer, pg_catalog.sha256(pg_catalog.convert_to(token::text, 'UTF8')), actor)
  on conflict (business_id, customer_id) do nothing;
  if not found then return null; end if;
  return token;
end;
$$;

create function public.loyalty_issue_customer_card(p_business uuid, p_customer uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select loyalty_private.issue_customer_card(p_business, p_customer); $$;
revoke all on function loyalty_private.issue_customer_card(uuid, uuid),
  public.loyalty_issue_customer_card(uuid, uuid) from public, anon, authenticated;
grant execute on function loyalty_private.issue_customer_card(uuid, uuid),
  public.loyalty_issue_customer_card(uuid, uuid) to authenticated;
