alter table public.loyalty_businesses
  add column brand_color text not null default '#1763a6' check (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  add column logo_url text not null default '' check (logo_url = '' or (length(logo_url) <= 500 and logo_url ~ '^https://[^[:space:]]+$')),
  add column card_title text not null default '' check (length(card_title) <= 80),
  add column card_message text not null default '' check (length(card_message) <= 160),
  add column checkout_title text not null default '' check (length(checkout_title) <= 60);

grant update (brand_color, logo_url, card_title, card_message, checkout_title)
on public.loyalty_businesses to authenticated;

create function public.loyalty_card_brand(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', b.name, 'color', b.brand_color, 'logo', b.logo_url,
    'title', b.card_title, 'message', b.card_message)
  from loyalty_private.customer_cards card
  join public.loyalty_customers c on c.id = card.customer_id and c.business_id = card.business_id
  join public.loyalty_businesses b on b.id = card.business_id
  where card.token_digest = pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'))
    and c.archived_at is null;
$$;
revoke all on function public.loyalty_card_brand(uuid) from public;
grant execute on function public.loyalty_card_brand(uuid) to anon, authenticated;
