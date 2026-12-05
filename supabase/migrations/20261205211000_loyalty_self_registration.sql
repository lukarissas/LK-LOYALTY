create table loyalty_private.enrollment_links (
  business_id uuid primary key references public.loyalty_businesses(id),
  code uuid not null unique default gen_random_uuid(),
  active boolean not null default true,
  window_start timestamptz not null default now(),
  registrations integer not null default 0
);
alter table loyalty_private.enrollment_links enable row level security;
revoke all on loyalty_private.enrollment_links from public, anon, authenticated;

create function loyalty_private.manage_enrollment(p_business uuid, p_active boolean)
returns table (code uuid, active boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.loyalty_members as member
    where member.business_id = p_business and member.user_id = (select auth.uid())
      and member.active and member.role in ('owner', 'admin')
  ) then raise exception 'Acceso denegado' using errcode = '42501'; end if;

  if p_active is not null then
    insert into loyalty_private.enrollment_links as link(business_id, active)
    values (p_business, p_active)
    on conflict (business_id) do update set active = excluded.active;
  end if;
  return query select link.code, link.active from loyalty_private.enrollment_links as link
    where link.business_id = p_business;
end;
$$;

create function public.loyalty_manage_enrollment(p_business uuid, p_active boolean default null)
returns table (code uuid, active boolean)
language sql security invoker set search_path = ''
as $$ select * from loyalty_private.manage_enrollment(p_business, p_active); $$;
revoke all on function loyalty_private.manage_enrollment(uuid, boolean),
  public.loyalty_manage_enrollment(uuid, boolean) from public, anon, authenticated;
grant execute on function loyalty_private.manage_enrollment(uuid, boolean),
  public.loyalty_manage_enrollment(uuid, boolean) to authenticated;

create function public.loyalty_registration_business(p_link uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select business.name from loyalty_private.enrollment_links as link
  join public.loyalty_businesses as business on business.id = link.business_id
  where link.code = p_link and link.active;
$$;

create function public.loyalty_self_register(p_link uuid, p_name text, p_phone text, p_token uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  enrollment loyalty_private.enrollment_links;
  customer uuid;
  digest bytea;
  customer_name text := btrim(p_name);
  phone_number text := regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g');
begin
  if customer_name is null or length(customer_name) not between 1 and 120
    or phone_number is null or phone_number !~ '^[+]?[0-9]{7,15}$'
    or p_token is null or p_token::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return false;
  end if;
  select * into enrollment from loyalty_private.enrollment_links
    where code = p_link and active for update;
  if not found then return false; end if;
  digest := pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'));

  -- A retry of the original request can recover its own card, never an existing customer's card.
  if exists (
    select 1 from loyalty_private.customer_cards as card join public.loyalty_customers as person
      on person.id = card.customer_id and person.business_id = card.business_id
    where card.business_id = enrollment.business_id and card.token_digest = digest
      and person.phone = phone_number and person.display_name = customer_name and person.archived_at is null
  ) then return true; end if;

  if enrollment.window_start > now() - interval '1 hour' and enrollment.registrations >= 60 then return false; end if;
  insert into public.loyalty_customers(business_id, display_name, phone)
    values (enrollment.business_id, customer_name, phone_number)
    on conflict (business_id, phone) do nothing
    returning id into customer;
  if customer is null then return false; end if;

  insert into loyalty_private.customer_cards(business_id, customer_id, token_digest, issued_by)
    values (enrollment.business_id, customer, digest, null);
  update loyalty_private.enrollment_links
    set registrations = case when window_start <= now() - interval '1 hour' then 1 else registrations + 1 end,
        window_start = case when window_start <= now() - interval '1 hour' then now() else window_start end
    where business_id = enrollment.business_id;
  return true;
end;
$$;
alter table loyalty_private.customer_cards alter column issued_by drop not null;
revoke all on function public.loyalty_registration_business(uuid),
  public.loyalty_self_register(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.loyalty_registration_business(uuid),
  public.loyalty_self_register(uuid, text, text, uuid) to anon, authenticated;
