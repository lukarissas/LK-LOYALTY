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
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;`);
  await db.exec(await readFile('supabase/migrations/20261203194655_loyalty_core.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261203201018_loyalty_customer_cards.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261204021500_loyalty_business_management.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261205203000_loyalty_point_rules.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261205211000_loyalty_self_registration.sql','utf8'));
  await db.exec(await readFile("supabase/migrations/20261206130000_loyalty_brand.sql", "utf8"));
  await db.exec(await readFile('supabase/migrations/20261206230000_loyalty_pro.sql', 'utf8'));
  await sql("insert into auth.users values ($1, 'owner@example.test'), ($2, 'staff@example.test')", [a,b]);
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
  await sql("update public.loyalty_businesses set card_title='Club A' where id=$1", [x]);
  await db.exec("set role anon");
  assert.equal((await sql("select public.loyalty_card_brand($1) as brand", [firstCard])).rows[0].brand.title, "Club A");
  await db.exec("set role authenticated");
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
  assert.equal((await sql("update public.loyalty_businesses set name='Rechazado' where id=$1", [y])).affectedRows, 0);
  await assert.rejects(sql('select public.loyalty_archive_customer($1,$2)', [x,c]), {code:'42501'});
  await db.exec('reset role');
  await sql("insert into public.loyalty_members values ($1,$2,'staff',true)", [x,b]);
  await db.exec('set role authenticated');
  assert.equal((await sql('select * from public.loyalty_list_team($1)', [x])).rows.length, 0);
  await assert.rejects(sql('select public.loyalty_remove_member($1,$2)', [x,a]), {code:'42501'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  assert.equal((await sql("update public.loyalty_businesses set name='Nombre nuevo', points_per_visit=12 where id=$1 returning name", [x])).rows[0].name, 'Nombre nuevo');
  assert.equal((await sql('select * from public.loyalty_list_team($1)', [x])).rows.length, 2);
  assert.equal((await sql('select * from public.loyalty_list_team($1)', [y])).rows.length, 0);
  assert.equal((await sql('select public.loyalty_remove_member($1,$2) as removed', [x,a])).rows[0].removed, false);
  assert.equal((await sql('select public.loyalty_remove_member($1,$2) as removed', [x,b])).rows[0].removed, true);
  const archivedCard = await replaceCard(x,c);
  assert.equal((await sql('select public.loyalty_archive_customer($1,$2) as archived', [x,c])).rows[0].archived, true);
  assert.equal((await sql('select public.loyalty_archive_customer($1,$2) as archived', [x,c])).rows[0].archived, false);
  assert.equal(await resolveCard(x, archivedCard), null);
  await assert.rejects(replaceCard(x,c), {code:'22023'});
  await assert.rejects(record(x,c,newRequest,null), {code:'22023'});
  assert.equal((await sql('select count(*)::int as n from public.loyalty_movements')).rows[0].n,2);
  await assert.rejects(sql("insert into public.loyalty_customers(business_id,display_name,phone) values($1,'Nuevo cliente','1234567')", [x]), {code:'23505'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.deepEqual((await sql('select business_id from public.loyalty_members')).rows, [{business_id:y}]);
  // Cashiers can issue an initial card and apply configured rules. Only managers can adjust balances.
  const cashierCustomer = '00000000-0000-0000-0000-000000000020';
  await db.exec('reset role');
  await sql('update public.loyalty_members set active=true where business_id=$1 and user_id=$2',[x,b]);
  await sql("insert into public.loyalty_customers(id,business_id,display_name,phone) values($1,$2,'Caja','2222222')",[cashierCustomer,x]);
  await db.exec('set role authenticated');
  const issue = () => sql('select public.loyalty_issue_customer_card($1,$2) as token',[x,cashierCustomer]).then(r => r.rows[0].token);
  const cashierCard = await issue();
  assert.equal(await issue(), null);
  assert.equal(await resolveCard(x,cashierCard), cashierCustomer);
  await assert.rejects(replaceCard(x,cashierCustomer), {code:'42501'});
  await assert.rejects(sql('select public.loyalty_wallet_business($1)', [cashierCard]), {code:'42501'});
  await assert.rejects(sql("insert into public.loyalty_point_rules(business_id,name,points) values($1,'Inválida',8)", [x]), {code:'42501'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  await sql("insert into public.loyalty_point_rules(business_id,name,points) values($1,'Compra',8)", [x]);
  const rule = (await sql('select id from public.loyalty_point_rules')).rows[0].id;
  const request = '00000000-0000-0000-0000-000000000021';
  const adjust = '00000000-0000-0000-0000-000000000022';
  const points = (...args) => sql('select * from public.loyalty_record_points($1,$2,$3,$4,$5,$6)',args).then(r => r.rows[0]);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.equal((await points(x,cashierCustomer,request,rule,null,null)).balance_after,8);
  await assert.rejects(record(x,cashierCustomer,request,null), {code:'22023'});
  await assert.rejects(points(x,cashierCustomer,adjust,null,-2,'Corrección'), {code:'42501'});
  await assert.rejects(points(y,cashierCustomer,adjust,rule,null,null), {code:'22023'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  await sql("update public.loyalty_point_rules set active=false, name='Promoción' where id=$1", [rule]);
  assert.equal((await points(x,cashierCustomer,adjust,null,-2,'Corrección')).balance_after,6);
  assert.equal((await points(x,cashierCustomer,adjust,null,-2,'Corrección')).balance_after,6);
  await assert.rejects(points(x,cashierCustomer,adjust,null,-3,'Corrección'), {code:'22023'});
  await assert.rejects(points(x,cashierCustomer,newRequest,null,-7,'Corrección'), {code:'22023'});
  await assert.rejects(points(x,cashierCustomer,newRequest,rule,null,null), {code:'22023'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.equal((await points(x,cashierCustomer,request,rule,null,null)).reason,'Compra');
  await db.exec('reset role; set role service_role');
  assert.equal((await sql('select public.loyalty_wallet_business($1) as name',[cashierCard])).rows[0].name,'Nombre nuevo');
  assert.equal((await sql('select public.loyalty_wallet_business($1) as name',[archivedCard])).rows[0].name,null);
  await db.exec('reset role; set role anon');
  await assert.rejects(sql('select * from public.loyalty_customers'), {code:'42501'});
  await assert.rejects(resolveCard(x, firstCard), {code:'42501'});
  await db.exec('reset role; set role authenticated');
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  const manage = active => sql('select * from public.loyalty_manage_enrollment($1,$2)', [x,active]).then(result => result.rows[0]);
  const enrollment = await manage(true);
  assert.equal(enrollment.active,true);
  assert.equal((await manage(null)).code,enrollment.code);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  await assert.rejects(manage(false), {code:'42501'});
  await db.exec('reset role; set role anon');
  const register = (link, name, phone, token) => sql('select public.loyalty_self_register($1,$2,$3,$4) as ok',[link,name,phone,token])
    .then(result => result.rows[0].ok);
  const personal = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  assert.equal(await register(enrollment.code,'Cliente QR','+57 (311) 555 9999',personal),true);
  assert.equal(await register(enrollment.code,'Cliente QR','+573115559999',personal),true);
  assert.equal(await register(enrollment.code,'Cliente QR','+573115559999',other),false);
  assert.equal(await register(enrollment.code,'Duplicado','1234567',other),false);
  assert.equal(await register(other,'Otro','7654321',other),false);
  await assert.rejects(manage(true), {code:'42501'});
  await db.exec('reset role; set role authenticated');
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  const qrCustomer = (await sql("select id from public.loyalty_customers where phone='+573115559999'")).rows[0].id;
  assert.equal(await resolveCard(x,personal),qrCustomer);
  assert.equal(await resolveCard(y,personal),null);
  const stats = (business, days = 30) => sql('select public.loyalty_analytics($1,$2) as stats', [business, days])
    .then(result => result.rows[0].stats);
  assert.deepEqual(await stats(x), {
    active: 2, repeat: 0, earned: 18, spent: 6,
    rewards: [{ name: 'Premio A', redemptions: 1 }],
  });
  await assert.rejects(stats(y), {code:'42501'});
  await assert.rejects(stats(x, 1), {code:'22023'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  await assert.rejects(stats(x), {code:'42501'});

  const portal = (token, access) =>
    sql('select public.loyalty_customer_portal($1,$2) as portal', [token,access]).then(r => r.rows[0].portal);
  const issuePortal = (customer, replace) =>
    sql('select public.loyalty_issue_card_with_portal($1,$2,$3) as card',[x,customer,replace]).then(r => r.rows[0].card);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  await assert.rejects(issuePortal(c, true), {code:'22023'});
  const issued = await issuePortal(cashierCustomer, true);
  const cardView = await portal(issued.token, issued.portal);
  assert.equal(cardView.points, 6);
  assert.deepEqual(cardView.rewards, [{name: 'Premio A', cost: 6}]);
  assert.deepEqual(cardView.history.map(movement => movement.type).sort(), ['Acumulación', 'Ajuste']);
  assert.equal(await portal(issued.token, issued.token), null);
  assert.equal(await portal(cashierCard, issued.portal), null);
  await replaceCard(x, cashierCustomer, true);
  assert.equal(await portal(issued.token, issued.portal), null);

  await db.exec('reset role; set role anon');
  const registerPortal = (phone, token, access) =>
    sql("select public.loyalty_register_with_portal($1,'Cliente Pro',$2,$3,$4) as ok",
      [enrollment.code,phone,token,access]).then(r => r.rows[0].ok);
  const participant = '33333333-3333-4333-8333-333333333333';
  const access = '44444444-4444-4444-8444-444444444444';
  assert.equal(await registerPortal('+573115558888',participant,access), true);
  assert.equal(await registerPortal('+573115558888',participant,access), true);
  assert.equal(await registerPortal('+573115558888',participant,other), false);
  assert.equal(await registerPortal('+573115559999',personal,other), false);
  assert.equal(await portal(participant, access).then(info => info.points), 0);
  assert.equal(await portal(participant, other), null);
  await db.exec('reset role; set role authenticated');
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  assert.equal((await manage(false)).active,false);
  await db.exec('reset role; set role anon');
  assert.equal(await register(enrollment.code,'Inscripción cerrada','7654321',other),false);
  assert.equal((await sql('select public.loyalty_registration_business($1) as name',[enrollment.code])).rows[0].name,null);
  await db.exec(`reset role;
    create table public.organizations(id uuid primary key);
    create table public.organization_members (
      organization_id uuid references public.organizations(id), user_id uuid references auth.users(id),
      role text, active boolean not null default true
    );
    create table public.product_entitlements (
      organization_id uuid references public.organizations(id), product text, state text,
      starts_at timestamptz, ends_at timestamptz, primary key(organization_id, product)
    );`);
  await sql('insert into public.organizations values ($1), ($2)', [x,y]);
  await sql("insert into public.organization_members values ($1,$2,'owner',true), ($3,$4,'owner',true)", [x,a,y,b]);
  await sql("insert into public.product_entitlements values ($1,'loyalty','active',now(),null)", [x]);
  await db.exec(await readFile('supabase/migrations/20261206235500_loyalty_plans.sql','utf8'));

  const plans = () => sql('select * from public.loyalty_list_plan_locations()').then(r => r.rows);
  const assign = plan => sql('select public.loyalty_assign_plan($1,$1,$2)', [x,plan]);
  const branch = () => sql("select public.loyalty_add_location($1,'Segunda sede') as id", [x]).then(r => r.rows[0].id);
  await db.exec('set role authenticated');
  assert.equal((await plans())[0].plan, 'pro');
  assert.equal((await stats(x)).earned, 18);
  await assert.rejects(assign('business'), {code:'42501'});
  await assert.rejects(branch(), {code:'42501'});
  await db.exec('reset role; set role service_role');
  await assign('basic');
  await db.exec('reset role; set role authenticated');
  const trial = (await plans())[0];
  assert.equal(trial.plan, 'basic');
  assert.equal(trial.state, 'trial');
  assert.ok(Math.abs(new Date(trial.ends_at).getTime() - Date.now() - 7 * 86400000) < 10000);
  await assert.rejects(stats(x), {code:'42501'});
  await assert.rejects(branch(), {code:'42501'});
  await db.exec('reset role; set role service_role');
  await assign('business');
  await db.exec('reset role; set role authenticated');
  assert.equal((await plans())[0].ends_at.toISOString(), trial.ends_at.toISOString());
  const secondLocation = await branch();
  assert.equal((await plans()).length, 2);
  assert.equal((await stats(secondLocation)).earned, 0);
  assert.deepEqual((await sql('select id from public.loyalty_customers where business_id=$1',[secondLocation])).rows, []);
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [b]);
  assert.deepEqual((await plans()).map(plan => plan.business_id), [x]);
  await assert.rejects(stats(secondLocation), {code:'42501'});
  await sql("select set_config('request.jwt.claim.sub', $1, false)", [a]);
  await db.exec('reset role; set role service_role');
  await assign('pro');
  await db.exec('reset role; set role authenticated');
  assert.equal((await plans()).length, 1);
  assert.equal((await sql('select id from public.loyalty_businesses where id=$1',[secondLocation])).rows.length, 0);
  await assert.rejects(stats(secondLocation), {code:'42501'});
  await db.exec('reset role');
  await sql("update public.product_entitlements set ends_at=now()-interval '1 day' where organization_id=$1", [x]);
  await db.exec('set role authenticated');
  assert.equal((await plans()).length, 0);
  await assert.rejects(stats(x), {code:'42501'});
  await assert.rejects(record(x,cashierCustomer,crypto.randomUUID(),null), {code:'42501'});
  console.log('Validated visits, redemption, replay and conflicts, balance, tenant isolation, role and anonymous access, QR issuance, rotation and revocation.');
} finally {
  await db.close();
}
