import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const db = new PGlite();
const a = '00000000-0000-0000-0000-000000000001';
const b = '00000000-0000-0000-0000-000000000002';
const x = '00000000-0000-0000-0000-000000000003';
const y = '00000000-0000-0000-0000-000000000004';
const c = '00000000-0000-0000-0000-000000000005';
const prize = '00000000-0000-0000-0000-000000000006';
const credit = '00000000-0000-0000-0000-000000000007';
const redeem = '00000000-0000-0000-0000-000000000008';
const newRequest = '00000000-0000-0000-0000-000000000009';
const sql = (query, args = []) => db.query(query, args);
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;`);
  await db.exec(await readFile('supabase/migrations/20261203194655_loyalty_core.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261203201018_loyalty_customer_cards.sql','utf8'));
  await sql('insert into auth.users values ($1), ($2)', [a,b]);
  await sql("insert into public.loyalty_businesses(id, name) values ($1, 'Tienda A'), ($2, 'Tienda B')", [x,y]);
  await sql("insert into public.loyalty_members values ($1, $2, 'owner', true), ($3, $4, 'staff', true)", [x,a,y,b]);
  await sql("insert into public.loyalty_customers(id, business_id, display_name, phone) values ($1, $2, 'Cliente A', '1234567')", [c,x]);
  await sql("insert into public.loyalty_rewards(id, business_id, name, cost) values ($1, $2, 'Premio A', 6)", [prize,x]);
  await db.exec('set role authenticated');
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  const record = (...args) => sql('select * from public.loyalty_record_movement($1, $2, $3, $4)', args).then(r => r.rows[0]);
  assert.equal((await record(x,c,credit,null)).balance_after,10);
  assert.equal((await record(x,c,credit,null)).balance_after,10);
  await assert.rejects(record(x,c,credit,prize), {code:'22023'});
  assert.equal((await record(x,c,redeem,prize)).balance_after,4);
  assert.equal((await record(x,c,redeem,prize)).balance_after,4);
  await assert.rejects(record(x,c,newRequest,prize), {code:'22023'});
  await assert.rejects(sql('update public.loyalty_customers set points=99 where id=$1',[c]), {code:'42501'});
  assert.equal((await sql('select count(*)::int as n from public.loyalty_movements')).rows[0].n,2);
  const replaceCard = (business, customer, revoke = false) =>
    sql('select public.loyalty_replace_customer_card($1, $2, $3) as token', [business, customer, revoke])
      .then(result => result.rows[0].token);
  const resolveCard = (business, token) =>
    sql('select public.loyalty_resolve_customer_card($1, $2) as customer', [business, token])
      .then(result => result.rows[0].customer);
  const firstCard = await replaceCard(x, c);
  assert.match(firstCard, /^[\da-f-]{36}$/);
  assert.equal(await resolveCard(x, firstCard), c);
  assert.equal(await resolveCard(y, firstCard), null);
  await assert.rejects(sql('select * from loyalty_private.customer_cards'), {code:'42501'});
  const secondCard = await replaceCard(x, c);
  assert.notEqual(secondCard, firstCard);
  assert.equal(await resolveCard(x, firstCard), null);
  assert.equal(await resolveCard(x, secondCard), c);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.equal(await resolveCard(x, secondCard), null);
  await assert.rejects(replaceCard(x, c), {code:'42501'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  await replaceCard(x, c, true);
  assert.equal(await resolveCard(x, secondCard), null);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.equal((await sql('select * from public.loyalty_customers')).rows.length,0);
  await assert.rejects(record(x,c,newRequest,null), {code:'42501'});
  await assert.rejects(sql("insert into public.loyalty_rewards(business_id,name,cost) values($1,'Otro',2)",[y]), {code:'42501'});
  await db.exec('reset role; set role anon');
  await assert.rejects(sql('select * from public.loyalty_customers'), {code:'42501'});
  await assert.rejects(resolveCard(x, firstCard), {code:'42501'});
  console.log('Validated visits, redemption, replay and conflicts, balance, tenant isolation, role and anonymous access, QR issuance, rotation and revocation.');
} finally {
  await db.close();
}
