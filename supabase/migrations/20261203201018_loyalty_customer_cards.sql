create table loyalty_private.customer_cards (
  business_id uuid not null,
  customer_id uuid not null,
  token_digest bytea not null unique check (octet_length(token_digest) = 32),
  issued_at timestamptz not null default now(),
  issued_by uuid not null,
  primary key (business_id, customer_id),
  foreign key (business_id, customer_id)
    references public.loyalty_customers(business_id, id) on delete cascade
);

alter table loyalty_private.customer_cards enable row level security;
revoke all on loyalty_private.customer_cards from public, anon, authenticated;

create function loyalty_private.replace_customer_card(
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
    where business_id = p_business and id = p_customer for update;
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

create function loyalty_private.resolve_customer_card(
  p_business uuid, p_token uuid
) returns uuid
language sql stable security definer set search_path = ''
as $$
  select card.customer_id
  from loyalty_private.customer_cards as card
  where card.business_id = p_business
    and card.token_digest = pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'))
    and exists (
      select 1 from public.loyalty_members as member
      where member.business_id = card.business_id and member.user_id = (select auth.uid()) and member.active
    );
$$;

create function public.loyalty_replace_customer_card(
  p_business uuid, p_customer uuid, p_revoke boolean default false
) returns uuid
language sql security invoker set search_path = ''
as $$
  select loyalty_private.replace_customer_card(p_business, p_customer, p_revoke);
$$;

create function public.loyalty_resolve_customer_card(p_business uuid, p_token uuid)
returns uuid
language sql stable security invoker set search_path = ''
as $$
  select loyalty_private.resolve_customer_card(p_business, p_token);
$$;

revoke all on function loyalty_private.replace_customer_card(uuid, uuid, boolean),
  loyalty_private.resolve_customer_card(uuid, uuid),
  public.loyalty_replace_customer_card(uuid, uuid, boolean),
  public.loyalty_resolve_customer_card(uuid, uuid) from public, anon, authenticated;
grant execute on function loyalty_private.replace_customer_card(uuid, uuid, boolean),
  loyalty_private.resolve_customer_card(uuid, uuid),
  public.loyalty_replace_customer_card(uuid, uuid, boolean),
  public.loyalty_resolve_customer_card(uuid, uuid) to authenticated;
