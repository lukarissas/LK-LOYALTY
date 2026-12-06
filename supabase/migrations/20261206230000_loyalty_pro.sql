alter table loyalty_private.customer_cards
  add column portal_digest bytea unique check (octet_length(portal_digest) = 32);

create function public.loyalty_register_with_portal(
  p_link uuid, p_name text, p_phone text, p_token uuid, p_portal uuid
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  card_digest bytea := pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'));
  access_digest bytea := pg_catalog.sha256(pg_catalog.convert_to(p_portal::text, 'UTF8'));
begin
  perform 1 from loyalty_private.enrollment_links
    where code = p_link and active for update;
  if not found then return false; end if;

  if p_portal is null or p_portal = p_token
    or p_portal::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or exists (select 1 from loyalty_private.customer_cards
      where token_digest = access_digest or (token_digest = card_digest and portal_digest is null))
    or not public.loyalty_self_register(p_link, p_name, p_phone, p_token)
  then return false; end if;

  update loyalty_private.customer_cards
    set portal_digest = access_digest
    where token_digest = card_digest
      and (portal_digest is null or portal_digest = access_digest);
  return found;
end;
$$;

create function public.loyalty_customer_portal(p_token uuid, p_portal uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'points', customer.points,
    'rewards', coalesce((
      select jsonb_agg(jsonb_build_object('name', reward.name, 'cost', reward.cost)
        order by reward.cost, reward.id)
      from public.loyalty_rewards reward
      where reward.business_id = card.business_id and reward.active
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('date', movement.created_at, 'delta', movement.delta,
        'type', case when movement.reward_id is not null then 'Canje'
          when movement.kind = 'adjustment' then 'Ajuste' else 'Acumulación' end)
        order by movement.created_at desc, movement.request_id desc)
      from (
        select created_at, request_id, delta, reward_id, kind from public.loyalty_movements
        where business_id = card.business_id and customer_id = card.customer_id
        order by created_at desc, request_id desc limit 20
      ) movement
    ), '[]'::jsonb)
  )
  from loyalty_private.customer_cards card
  join public.loyalty_customers customer
    on customer.id = card.customer_id and customer.business_id = card.business_id
  where card.token_digest = pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'))
    and card.portal_digest = pg_catalog.sha256(pg_catalog.convert_to(p_portal::text, 'UTF8'))
    and customer.archived_at is null;
$$;

create index loyalty_movements_by_business_date
  on public.loyalty_movements (business_id, created_at);

create function public.loyalty_analytics(p_business uuid, p_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.loyalty_members
    where business_id = p_business and user_id = (select auth.uid())
      and active and role in ('owner', 'admin')
  ) then raise exception 'Acceso denegado' using errcode = '42501'; end if;

  if p_days is null or p_days not in (7, 30, 90) then
    raise exception 'Período no válido' using errcode = '22023';
  end if;

  return (
    with activity as (
      select customer_id, reward_id, kind, delta from public.loyalty_movements
      where business_id = p_business and created_at >= now() - make_interval(days => p_days)
        and kind is distinct from 'adjustment'
    ), repeat_customers as (
      select customer_id from activity where delta > 0
      group by customer_id having count(*) >= 2
    ), top_rewards as (
      select r.name, count(*) as redemptions
      from activity a join public.loyalty_rewards r on r.id = a.reward_id and r.business_id = p_business
      group by r.id, r.name order by redemptions desc, r.name, r.id limit 5
    )
    select jsonb_build_object(
      'active', count(distinct customer_id),
      'repeat', (select count(*) from repeat_customers),
      'earned', coalesce(sum(delta) filter (where delta > 0), 0),
      'spent', coalesce(-sum(delta) filter (where reward_id is not null), 0),
      'rewards', coalesce((select jsonb_agg(to_jsonb(r) order by redemptions desc, name) from top_rewards r), '[]'::jsonb)
    ) from activity
  );
end;
$$;

revoke all on function public.loyalty_register_with_portal(uuid, text, text, uuid, uuid),
  public.loyalty_customer_portal(uuid, uuid), public.loyalty_analytics(uuid, integer) from public, anon, authenticated;
grant execute on function public.loyalty_register_with_portal(uuid, text, text, uuid, uuid),
  public.loyalty_customer_portal(uuid, uuid) to anon, authenticated;
grant execute on function public.loyalty_analytics(uuid, integer) to authenticated;

create function public.loyalty_issue_card_with_portal(p_business uuid, p_customer uuid, p_replace boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  card_token uuid;
  portal_token uuid := pg_catalog.gen_random_uuid();
begin
  if p_replace then
    card_token := public.loyalty_replace_customer_card(p_business, p_customer, false);
  else
    card_token := public.loyalty_issue_customer_card(p_business, p_customer);
  end if;
  if card_token is null then return null; end if;

  update loyalty_private.customer_cards
    set portal_digest = pg_catalog.sha256(pg_catalog.convert_to(portal_token::text, 'UTF8'))
    where business_id = p_business and customer_id = p_customer
      and token_digest = pg_catalog.sha256(pg_catalog.convert_to(card_token::text, 'UTF8'));
  return jsonb_build_object('token', card_token, 'portal', portal_token);
end;
$$;

revoke all on function public.loyalty_issue_card_with_portal(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.loyalty_issue_card_with_portal(uuid, uuid, boolean) to authenticated;
