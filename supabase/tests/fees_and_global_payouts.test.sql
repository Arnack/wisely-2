-- Fees by expert and country, and payouts on the global rail.
--
-- Run with supabase/tests/run.sh. The secrets below are fixtures.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex')),
  ('billing:live', encode(sha256(convert_to('fixture-live-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@fixture.invalid', '{"full_name":"Client One","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gb@fixture.invalid', '{"full_name":"British Expert","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nz@fixture.invalid', '{"full_name":"Kiwi Expert","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cheap@fixture.invalid', '{"full_name":"Cheap Expert","role":"expert"}');

-- ten more clients, for sessions and reviews made directly
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-' || lpad((1000 + n)::text, 12, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'past' || n || '@fixture.invalid', '{"full_name":"Past Client","role":"user"}'
from generate_series(1, 10) as n;

update public.expert_profiles set hourly_rate = 90 where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2');
update public.expert_profiles set hourly_rate = 6 where user_id = '00000000-0000-4000-8000-0000000000a3';

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

insert into t_ids
select 'gb', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000a1'
union all select 'nz', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000a2'
union all select 'cheap', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000a3';

-- slots, named <expert><n> by start time
insert into public.availability_slots (expert_id, start_time, end_time)
select (select v from t_ids where k = s.who), now() + s.starts, now() + s.starts + s.len
from (values
  ('gb', interval '2 days', interval '60 minutes'),
  ('gb', interval '3 days', interval '60 minutes'),
  ('gb', interval '4 days', interval '60 minutes'),
  ('nz', interval '2 days', interval '30 minutes'),
  ('nz', interval '3 days', interval '60 minutes'),
  ('nz', interval '4 days', interval '60 minutes'),
  ('nz', interval '5 days', interval '60 minutes'),
  ('cheap', interval '2 days', interval '60 minutes'),
  ('cheap', interval '3 days', interval '5 minutes'),
  ('cheap', interval '4 days', interval '25 minutes'),
  ('cheap', interval '5 days', interval '30 minutes')
) as s(who, starts, len);

insert into t_ids
select x.who || row_number() over (partition by x.who order by x.start_time), x.id
from (
  select s.id, s.start_time, (select k from t_ids where v = s.expert_id) as who
  from public.availability_slots s
) x;

-- ---- countries and fees ------------------------------------------------------
-- The server calls below run as the test's own role, so the rows can be read back;
-- that the public key may call them, and only them, is checked first.
do $$ begin
  assert has_function_privilege('anon', 'public.payouts_terms(text, uuid)', 'execute')
    and has_function_privilege('anon', 'public.payout_batch_reserve(text, uuid, text, jsonb)', 'execute')
    and has_function_privilege('anon', 'public.payout_batch_note(text, uuid, text, text)', 'execute')
    and has_function_privilege('anon', 'public.payout_batch_settle(text, uuid, text)', 'execute'), 'the server can call the new functions with the public key';
  assert not has_function_privilege('anon', 'private.expert_terms(uuid, boolean)', 'execute')
    and not has_function_privilege('authenticated', 'private.expert_terms(uuid, boolean)', 'execute')
    and not has_function_privilege('authenticated', 'private.resync_payouts_ready(uuid)', 'execute'), 'the private helpers stay private';
end $$;

set local role anon;
do $$ begin
  begin
    perform public.payouts_terms('wrong-secret-wrong-secret-wrong-secret-xx', '00000000-0000-4000-8000-0000000000a1');
    raise exception 'TEST FAILED: wrong secret accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.payout_batch_settle('wrong-secret-wrong-secret-wrong-secret-xx', gen_random_uuid(), 'paid');
    raise exception 'TEST FAILED: wrong secret accepted';
  exception when insufficient_privilege then null;
  end;
  assert public.payouts_terms('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000a1') is not null, 'the public key with the secret is enough';
end $$;
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  gbu constant uuid := '00000000-0000-4000-8000-0000000000a1';
  nzu constant uuid := '00000000-0000-4000-8000-0000000000a2';
  cheapu constant uuid := '00000000-0000-4000-8000-0000000000a3';
  gb uuid := (select v from t_ids where k = 'gb');
  nz uuid := (select v from t_ids where k = 'nz');
  cheap uuid := (select v from t_ids where k = 'cheap');
  r jsonb;
  terms jsonb;
  b public.appointments%rowtype;
begin
  assert (select count(*) from public.payout_countries) = 48, 'anyone can read the country list';

  -- a country nobody can be paid in
  begin
    perform public.payouts_link_account(t, gbu, 'acct_cn', 'CN');
    raise exception 'TEST FAILED: linked an account in an unsupported country';
  exception when check_violation then null;
  end;

  -- the global rail is off on the live site
  begin
    perform public.payouts_link_account(l, nzu, 'acct_live_nz', 'NZ');
    raise exception 'TEST FAILED: linked a live account on the global rail';
  exception when check_violation then null;
  end;

  perform public.payouts_link_account(t, gbu, 'acct_gb', 'GI');
  perform public.payouts_link_account(t, nzu, 'acct_nz', 'nz');
  perform public.payouts_link_account(t, cheapu, 'acct_cheap', 'NZ');

  -- before the accounts can be paid: terms are known, bookings are free
  terms := public.payouts_terms(t, nzu);
  assert (terms ->> 'bps')::int = 1250 and (terms ->> 'fixed_cents')::int = 0 and terms ->> 'rail' = 'global'
    and terms ->> 'country' = 'NZ' and not (terms ->> 'active')::boolean, 'terms before payouts are active';
  assert (terms ->> 'payout_fee_cents')::int = 320 and (terms ->> 'service_fee_cents')::int = 62,
    'a bank payout to New Zealand costs 320 cents, and the student pays 62 on top';
  assert not public.payouts_expert_ready(t, nz), 'not ready until Stripe says so';

  perform public.payouts_set_active(t, 'acct_gb', true);
  perform public.payouts_set_active(t, 'acct_nz', true);
  perform public.payouts_set_active(t, 'acct_cheap', true);
  assert public.payouts_expert_ready(t, nz) and public.payouts_expert_ready(t, gb), 'ready in test mode';
  assert not public.payouts_expert_ready(l, nz), 'and not on the live site';

  terms := public.payouts_terms(t, gbu);
  assert (terms ->> 'bps')::int = 1250 and (terms ->> 'fixed_cents')::int = 0 and terms ->> 'rail' = 'connect'
    and (terms ->> 'active')::boolean and terms -> 'payout_fee_cents' = 'null'::jsonb, 'a Connect country: the percentage only';
  assert public.payouts_terms(t, c1) is null, 'a client has no terms';

  -- G1: Britain, $90 for an hour: 12.5% is 1125; the client pays 62 on top
  r := public.booking_create(t, c1, gb, (select v from t_ids where k = 'gb1'), 'G1', null);
  assert (r ->> 'paid')::boolean and (r ->> 'price_cents')::int = 9000 and (r ->> 'expert_cents')::int = 7875, 'G1 share';
  assert (r ->> 'service_fee_cents')::int = 62 and (r ->> 'charged_cents')::int = 9062, 'G1 is charged the price plus the service fee';
  insert into t_ids values ('g1', (r ->> 'id')::uuid);
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.fee_bps = 1250 and b.fee_fixed_cents = 0 and b.expert_cents = 7875 and b.service_fee_cents = 62, 'G1 fee is written on the booking';

  -- N1: New Zealand, $45 for half an hour: 12.5% is 562.5, rounded to 563; no fixed part per session
  r := public.booking_create(t, c1, nz, (select v from t_ids where k = 'nz1'), 'N1', null);
  assert (r ->> 'price_cents')::int = 4500 and (r ->> 'expert_cents')::int = 3937, 'N1 share';
  insert into t_ids values ('n1', (r ->> 'id')::uuid);

  -- a cheap session pays the percentage only: $6, 12.5% is 75
  r := public.booking_create(t, c1, cheap, (select v from t_ids where k = 'cheap1'), 'Cheap', null);
  assert (r ->> 'price_cents')::int = 600 and (r ->> 'expert_cents')::int = 525, 'a cheap session keeps 87.5%';

  -- a paid session costs at least $3: 5 minutes at $6 an hour is 50 cents, 25 minutes is $2.50
  begin
    perform public.booking_create(t, c1, cheap, (select v from t_ids where k = 'cheap2'), 'Tiny', null);
    raise exception 'TEST FAILED: booked a 50 cent session';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_create(t, c1, cheap, (select v from t_ids where k = 'cheap3'), 'Small', null);
    raise exception 'TEST FAILED: booked a $2.50 session';
  exception when check_violation then
    assert sqlerrm = 'A paid session costs at least $3.00', 'the refusal says what the minimum is: ' || sqlerrm;
  end;
  -- and exactly $3 is allowed (30 minutes): 12.5% is 37.5, rounded to 38
  r := public.booking_create(t, c1, cheap, (select v from t_ids where k = 'cheap4'), 'Least', null);
  assert (r ->> 'paid')::boolean and (r ->> 'price_cents')::int = 300 and (r ->> 'expert_cents')::int = 262, 'a $3 session is the smallest paid one';
  assert (public.payouts_terms(t, cheapu) ->> 'min_price_cents')::int = 300, 'the terms say what the minimum is';
end $$;
reset role;

-- ---- the percentage falls with a clean record and a high rating ---------------
-- ten sessions paid out in test mode, each with a different client, made directly
insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status,
  price_cents, payment_status, payment_livemode, payout_status, fee_bps, fee_fixed_cents, expert_cents)
select ('00000000-0000-4000-8000-' || lpad((1000 + n)::text, 12, '0'))::uuid, (select v from t_ids where k = 'gb'), 'Past ' || n,
  now() - make_interval(days => n + 2), 60, 'completed', 9000, 'captured', false, 'paid', 1250, 50, 7825
from generate_series(1, 10) as n;

-- and ten charged in test mode with the New Zealand expert, not yet owed to them
insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status,
  price_cents, payment_status, payment_livemode, payout_status)
select ('00000000-0000-4000-8000-' || lpad((1000 + n)::text, 12, '0'))::uuid, (select v from t_ids where k = 'nz'), 'Kiwi past ' || n,
  now() - make_interval(days => n + 2), 60, 'completed', 9000, 'captured', false, 'none'
from generate_series(1, 10) as n;

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  gbu constant uuid := '00000000-0000-4000-8000-0000000000a1';
  terms jsonb;
begin
  terms := public.payouts_terms(t, gbu);
  assert (terms ->> 'bps')::int = 1100 and (terms -> 'record' ->> 'earned')::boolean
    and (terms -> 'record' ->> 'sessions')::int = 10, 'ten clean sessions take 1.5 points off';
  assert (public.payouts_terms(l, gbu) ->> 'bps')::int = 1250, 'test sessions earn nothing on the live site';
end $$;
reset role;

-- a session that cost less than the minimum does not count towards the record
update public.appointments set price_cents = 299 where title = 'Past 7' and expert_id = (select v from t_ids where k = 'gb');
do $$
declare
  terms jsonb := public.payouts_terms('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000a1');
begin
  assert (terms -> 'record' ->> 'sessions')::int = 9 and not (terms -> 'record' ->> 'earned')::boolean
    and (terms ->> 'bps')::int = 1250, 'nine sessions at the minimum or more are not ten';
end $$;
update public.appointments set price_cents = 9000 where title = 'Past 7' and expert_id = (select v from t_ids where k = 'gb');

update public.appointments set disputed_at = now() - interval '10 days'
where title = 'Past 3' and expert_id = (select v from t_ids where k = 'gb');

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  terms jsonb;
begin
  terms := public.payouts_terms(t, '00000000-0000-4000-8000-0000000000a1');
  assert (terms ->> 'bps')::int = 1250 and (terms -> 'record' ->> 'disputed')::boolean
    and not (terms -> 'record' ->> 'earned')::boolean, 'a dispute within the year takes the discount away';
end $$;
reset role;

update public.appointments set disputed_at = now() - interval '400 days'
where title = 'Past 3' and expert_id = (select v from t_ids where k = 'gb');
-- nine clients who paid give five stars
insert into public.reviews (appointment_id, expert_id, user_id, rating)
select a.id, a.expert_id, a.user_id, 5
from public.appointments a
where a.expert_id = (select v from t_ids where k = 'gb') and a.title ~ '^Past [1-9]$';

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
begin
  assert (public.payouts_terms(t, '00000000-0000-4000-8000-0000000000a1') ->> 'bps')::int = 1100,
    'an old dispute no longer counts; nine reviews are not enough';
end $$;
reset role;

-- the tenth gives four: 4.9 from ten. The New Zealand expert gets ten fives.
insert into public.reviews (appointment_id, expert_id, user_id, rating)
select a.id, a.expert_id, a.user_id, 4
from public.appointments a
where a.expert_id = (select v from t_ids where k = 'gb') and a.title = 'Past 10';

insert into public.reviews (appointment_id, expert_id, user_id, rating)
select a.id, a.expert_id, a.user_id, 5
from public.appointments a
where a.expert_id = (select v from t_ids where k = 'nz') and a.title like 'Kiwi past %';

do $$ begin
  assert (select rating = 0 and total_reviews = 0 from public.expert_profiles where id = (select v from t_ids where k = 'gb')),
    'reviews of sessions paid with test money stay off the public profile';
end $$;

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  r jsonb;
  b public.appointments%rowtype;
begin
  assert (public.payouts_terms(t, '00000000-0000-4000-8000-0000000000a1') ->> 'bps')::int = 1000,
    'record and rating together reach the floor of 10%';
  assert (public.payouts_terms(t, '00000000-0000-4000-8000-0000000000a2') ->> 'bps')::int = 1150,
    'rating alone takes 1 point off';

  -- G2 carries the lower fee: 10% of 9000 is 900
  r := public.booking_create(t, c1, (select v from t_ids where k = 'gb'), (select v from t_ids where k = 'gb2'), 'G2', null);
  assert (r ->> 'expert_cents')::int = 8100, 'G2 share at the lower fee';
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.fee_bps = 1000 and b.fee_fixed_cents = 0, 'G2 fee on the booking';

  -- and G1, made earlier, keeps the fee it was booked with
  assert (select expert_cents = 7875 and fee_bps = 1250 from public.appointments where id = (select v from t_ids where k = 'g1')),
    'a booking already made keeps its fee';
end $$;
reset role;

delete from public.reviews where expert_id = (select v from t_ids where k = 'nz');

-- ---- disputes are remembered ----------------------------------------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  gbu constant uuid := '00000000-0000-4000-8000-0000000000a1';
  g1 uuid := (select v from t_ids where k = 'g1');
  b public.appointments%rowtype;
begin
  perform public.booking_attach_checkout(t, g1, 'cs_g1');
  assert public.booking_payment_authorized(t, 'cs_g1', 'pi_g1', null) = 'held';
  perform public.booking_apply(t, g1, gbu, 'approve', 'capture');

  assert public.booking_record_risk(t, 'pi_g1', 'charge.dispute.created'), 'dispute recorded';
  assert public.booking_record_risk(t, 'pi_g1', 'charge.refunded'), 'refund after it recorded';
  select * into b from public.appointments where id = g1;
  assert b.risk_event = 'charge.dispute.created' and b.disputed_at is not null, 'a refund does not write over a dispute';

  assert (public.payouts_terms(t, gbu) ->> 'bps')::int = 1150, 'the new dispute costs the record discount, not the rating one';
end $$;
reset role;

-- ---- the live flag follows the country switch ---------------------------------
do $$
declare
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
begin
  perform public.payouts_link_account(l, '00000000-0000-4000-8000-0000000000a1', 'acct_live_gb', 'GI');
  perform public.payouts_set_active(l, 'acct_live_gb', true);
end $$;
reset role;

do $$ begin
  assert (select payouts_ready from public.expert_profiles where id = (select v from t_ids where k = 'gb')), 'live Connect account sets the public flag';
  assert not (select payouts_ready from public.expert_profiles where id = (select v from t_ids where k = 'nz')), 'a test account does not';
end $$;

update public.payout_countries set live_enabled = false where code = 'GI';
do $$ begin
  assert not (select payouts_ready from public.expert_profiles where id = (select v from t_ids where k = 'gb')), 'switching the country off clears the flag';
end $$;
do $$ begin
  assert not public.payouts_expert_ready('fixture-live-secret-0123456789abcdef0123', (select v from t_ids where k = 'gb')), 'and bookings there are free again';
end $$;
reset role;
update public.payout_countries set live_enabled = true where code = 'GI';
do $$ begin
  assert (select payouts_ready from public.expert_profiles where id = (select v from t_ids where k = 'gb')), 'switching it back on restores it';
end $$;

-- ---- the global rail: sessions are reserved into one payout ---------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  gbu constant uuid := '00000000-0000-4000-8000-0000000000a1';
  nzu constant uuid := '00000000-0000-4000-8000-0000000000a2';
  nz uuid := (select v from t_ids where k = 'nz');
  r jsonb;
  id uuid;
  n int;
begin
  -- N1 exists already (4500, share 3937); N2 to N4: $90 for an hour, share 9000 - 1125 = 7875
  for n in 2..4 loop
    r := public.booking_create(t, c1, nz, (select v from t_ids where k = 'nz' || n), 'N' || n, null);
    assert (r ->> 'expert_cents')::int = 7875, 'N share';
    insert into t_ids values ('n' || n, (r ->> 'id')::uuid);
  end loop;

  for n in 1..4 loop
    id := (select v from t_ids where k = 'n' || n);
    perform public.booking_attach_checkout(t, id, 'cs_n' || n);
    assert public.booking_payment_authorized(t, 'cs_n' || n, 'pi_n' || n, null) = 'held';
    perform public.booking_apply(t, id, nzu, 'approve', 'capture');
  end loop;

  -- G2, for the Connect expert, is charged too
  id := (select v from t_ids where k = 'gb2');
end $$;
reset role;

insert into t_ids select 'g2', a.id from public.appointments a where a.title = 'G2';

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  g2 uuid := (select v from t_ids where k = 'g2');
begin
  perform public.booking_attach_checkout(t, g2, 'cs_g2');
  assert public.booking_payment_authorized(t, 'cs_g2', 'pi_g2', null) = 'held';
  perform public.booking_apply(t, g2, '00000000-0000-4000-8000-0000000000a1', 'approve', 'capture');
end $$;
reset role;

-- N1, N2 and G2 ended hours ago; N3 and N4 are still ahead. N4 gets a refund note.
-- (Each at its own hour, earliest first: one expert's confirmed bookings never overlap.)
update public.appointments a set scheduled_at = now() - make_interval(hours => (5 + 2 * x.n)::integer)
from (select v, row_number() over (order by k desc) as n from t_ids where k in ('n1', 'n2', 'g2')) x
where a.id = x.v;

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  gbu constant uuid := '00000000-0000-4000-8000-0000000000a1';
  nzu constant uuid := '00000000-0000-4000-8000-0000000000a2';
  n1 uuid := (select v from t_ids where k = 'n1');
  n2 uuid := (select v from t_ids where k = 'n2');
  n3 uuid := (select v from t_ids where k = 'n3');
  g2 uuid := (select v from t_ids where k = 'g2');
  due jsonb;
  r jsonb;
  batch uuid;
  x public.payout_batches%rowtype;
begin
  due := public.bookings_due(t);
  assert jsonb_array_length(due -> 'payouts') = 1 and (due -> 'payouts' -> 0 ->> 'id')::uuid = g2, 'only the Connect session is paid by transfer';
  assert (due -> 'payouts' -> 0 ->> 'price_cents')::int = 9000 and (due -> 'payouts' -> 0 ->> 'expert_cents')::int = 8100
    and (due -> 'payouts' -> 0 ->> 'charged_cents')::int = 9062, 'with its share, and what the card was charged';
  assert (due -> 'global' -> 0 -> 'sessions' -> 0 ->> 'charged_cents')::int = 4562, 'the global rail gets the charged amount too';
  assert jsonb_array_length(due -> 'global') = 1 and (due -> 'global' -> 0 ->> 'user_id')::uuid = nzu
    and due -> 'global' -> 0 ->> 'account' = 'acct_nz', 'one expert is due on the global rail';
  assert jsonb_array_length(due -> 'global' -> 0 -> 'sessions') = 2, 'with the two sessions that have ended';
  assert jsonb_array_length(due -> 'batches') = 0, 'no payouts yet';

  -- a session that has not ended cannot be reserved, and takes the whole request down
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(
      jsonb_build_object('id', n1, 'settled_cents', 4123), jsonb_build_object('id', n3, 'settled_cents', 8264)));
    raise exception 'TEST FAILED: reserved a session that has not ended';
  exception when serialization_failure then null;
  end;
  assert (select payout_status = 'due' from public.appointments where id = n1), 'nothing was reserved';

  -- the same session twice
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(
      jsonb_build_object('id', n1, 'settled_cents', 4123), jsonb_build_object('id', n1, 'settled_cents', 4123)));
    raise exception 'TEST FAILED: reserved one session twice';
  exception when serialization_failure then null;
  end;

  -- another expert's session
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', g2, 'settled_cents', 8264)));
    raise exception 'TEST FAILED: reserved another expert''s session';
  exception when serialization_failure then null;
  end;

  -- a settled amount that is missing or nonsense
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', n1, 'settled_cents', 0)));
    raise exception 'TEST FAILED: reserved with no settled amount';
  exception when serialization_failure then null;
  end;

  -- a Connect expert is not paid this way; nor does the live server know these sessions
  begin
    perform public.payout_batch_reserve(t, gbu, 'eur', jsonb_build_array(jsonb_build_object('id', g2, 'settled_cents', 8264)));
    raise exception 'TEST FAILED: global payout for a Connect expert';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.payout_batch_reserve(l, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', n1, 'settled_cents', 4123)));
    raise exception 'TEST FAILED: the live server reserved test sessions';
  exception when object_not_in_prerequisite_state then null;
  end;

  -- the real thing. Shares are out of what the card was charged (price + 62):
  -- N1: 4123 * 3937 / 4562 = 3558.1 -> 3558. N2: 8264 * 7875 / 9062 = 7181.4 -> 7181. Together 10739.
  -- The payout's cost: 320 US cents at the rate these settled, 320 * 12387 / 13624 = 290.9 -> 291.
  -- N1 carries 291 * 3558 / 10739 = 96.4 -> 96, N2 the other 195.
  r := public.payout_batch_reserve(t, nzu, 'EUR', jsonb_build_array(
    jsonb_build_object('id', n1, 'settled_cents', 4123), jsonb_build_object('id', n2, 'settled_cents', 8264)));
  batch := (r ->> 'id')::uuid;
  insert into t_ids values ('batch1', batch);
  assert (r ->> 'amount_cents')::int = 10448 and (r ->> 'fee_cents')::int = 291 and r ->> 'currency' = 'eur'
    and r ->> 'account' = 'acct_nz', 'the payout is the sum of the shares, less its cost';
  assert (select amount_cents = 10448 and fee_cents = 291 from public.payout_batches where id = batch), 'the cost is on record';
  assert (select payout_status = 'batched' and payout_batch_id = batch and payout_cents = 3462 and payout_currency = 'eur'
    from public.appointments where id = n1), 'N1 reserved with its share';
  assert (select payout_cents = 6986 from public.appointments where id = n2), 'N2 reserved with its share';
  assert (select sum(payout_cents) = 10448 from public.appointments where payout_batch_id = batch), 'the shares add up to the payout';

  -- no second payout while one is open, and none of these sessions is offered again
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', n1, 'settled_cents', 4123)));
    raise exception 'TEST FAILED: reserved again';
  exception when object_not_in_prerequisite_state then null;
  end;
  due := public.bookings_due(t);
  assert jsonb_array_length(due -> 'global') = 0, 'nothing more is due on the global rail';
  assert jsonb_array_length(due -> 'batches') = 1 and (due -> 'batches' -> 0 ->> 'id')::uuid = batch
    and due -> 'batches' -> 0 ->> 'status' = 'open' and due -> 'batches' -> 0 -> 'intent' = 'null'::jsonb, 'the open payout is listed for the server';
  assert jsonb_array_length(public.bookings_due(l) -> 'batches') = 0, 'not for the live server';

  -- a reserved session is not also paid by transfer
  perform public.booking_mark_paid_out(t, n1, 'tr_n1', 1, 'eur');
  assert (select payout_status = 'batched' and stripe_transfer_id is null from public.appointments where id = n1), 'a reserved session takes no transfer';

  -- nothing counts as sent before its Stripe payout is on record
  begin
    perform public.payout_batch_settle(t, batch, 'sent');
    raise exception 'TEST FAILED: sent with no Stripe payout';
  exception when object_not_in_prerequisite_state then null;
  end;

  -- the first Stripe payout written down is the only one, whatever comes later
  assert public.payout_batch_note(t, batch, null, 'waiting-for-funds') is null, 'a note with no payout yet';
  assert public.payout_batch_note(t, batch, 'poi_one', null) = 'poi_one', 'the payout is written down';
  assert public.payout_batch_note(t, batch, 'poi_two', null) = 'poi_one', 'and never replaced';
  begin
    perform public.payout_batch_note(l, batch, 'poi_live', null);
    raise exception 'TEST FAILED: the live server touched a test payout';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.payout_batch_settle(l, batch, 'paid');
    raise exception 'TEST FAILED: the live server settled a test payout';
  exception when object_not_in_prerequisite_state then null;
  end;

  perform public.payout_batch_settle(t, batch, 'sent');
  select * into x from public.payout_batches where id = batch;
  assert x.status = 'sent' and x.sent_at is not null and x.paid_at is null, 'sent';
  assert (select payout_status = 'batched' from public.appointments where id = n1), 'sessions wait until it has left';

  perform public.payout_batch_settle(t, batch, 'paid');
  select * into x from public.payout_batches where id = batch;
  assert x.status = 'paid' and x.paid_at is not null, 'paid';
  assert (select count(*) from public.appointments where payout_batch_id = batch and payout_status = 'paid') = 2, 'both sessions are paid';
  assert (public.payouts_terms(t, nzu) -> 'record' ->> 'sessions')::int = 2, 'and count towards the record';

  -- the bank sent it back: owed again through the same payout, with the reason on record
  perform public.payout_batch_settle(t, batch, 'open');
  assert public.payout_batch_note(t, batch, null, 'payout_method_closed') = 'poi_one';
  select * into x from public.payout_batches where id = batch;
  assert x.status = 'open' and x.paid_at is null and x.failure = 'payout_method_closed' and x.stripe_payout_intent_id = 'poi_one', 'returned';
  assert (select count(*) from public.appointments where payout_batch_id = batch and payout_status = 'batched') = 2, 'sessions are owed again';
  assert jsonb_array_length(public.bookings_due(t) -> 'global') = 0, 'but not offered for a second payout';

  perform public.payout_batch_settle(t, batch, 'paid');
  select * into x from public.payout_batches where id = batch;
  assert x.status = 'paid' and x.failure is null, 'paid at the second attempt';

  begin
    perform public.payout_batch_settle(t, batch, 'gone');
    raise exception 'TEST FAILED: unknown status accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

-- ---- at most one payout a week, and never for a contested payment ---------------
update public.appointments a set scheduled_at = now() - make_interval(hours => (11 + 2 * x.n)::integer)
from (select v, row_number() over (order by k desc) as n from t_ids where k in ('n3', 'n4')) x
where a.id = x.v;

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  nzu constant uuid := '00000000-0000-4000-8000-0000000000a2';
begin
  assert jsonb_array_length(public.bookings_due(t) -> 'global') = 0, 'paid this week: the next sessions wait';
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', (select v from t_ids where k = 'n3'), 'settled_cents', 8264)));
    raise exception 'TEST FAILED: second payout within the week';
  exception when object_not_in_prerequisite_state then null;
  end;
  assert public.booking_record_risk(t, 'pi_n4', 'charge.refunded'), 'N4 refunded at Stripe';
end $$;
reset role;

update public.payout_batches set created_at = now() - interval '8 days' where id = (select v from t_ids where k = 'batch1');

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  nzu constant uuid := '00000000-0000-4000-8000-0000000000a2';
  n3 uuid := (select v from t_ids where k = 'n3');
  n4 uuid := (select v from t_ids where k = 'n4');
  due jsonb;
  r jsonb;
begin
  due := public.bookings_due(t);
  assert jsonb_array_length(due -> 'global') = 1 and jsonb_array_length(due -> 'global' -> 0 -> 'sessions') = 1
    and (due -> 'global' -> 0 -> 'sessions' -> 0 ->> 'id')::uuid = n3, 'a week on, N3 is due and the refunded N4 is not';
  assert jsonb_array_length(due -> 'batches') = 1, 'the payout made lately is still watched for a return';

  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(
      jsonb_build_object('id', n3, 'settled_cents', 8264), jsonb_build_object('id', n4, 'settled_cents', 8264)));
    raise exception 'TEST FAILED: reserved a refunded session';
  exception when serialization_failure then null;
  end;

  -- a session already paid in the first payout cannot ride along in the second
  begin
    perform public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(
      jsonb_build_object('id', n3, 'settled_cents', 8264),
      jsonb_build_object('id', (select v from t_ids where k = 'n1'), 'settled_cents', 4123)));
    raise exception 'TEST FAILED: reserved a session that was already paid';
  exception when serialization_failure then null;
  end;

  r := public.payout_batch_reserve(t, nzu, 'eur', jsonb_build_array(jsonb_build_object('id', n3, 'settled_cents', 8264)));
  assert (r ->> 'amount_cents')::int = 6889 and (r ->> 'fee_cents')::int = 292, 'the second payout: 7181 less 292';
  insert into t_ids values ('batch2', (r ->> 'id')::uuid);
  perform public.payout_batch_settle(t, (r ->> 'id')::uuid, 'held');
  assert jsonb_array_length(public.bookings_due(t) -> 'batches') = 1, 'a held payout is left to a person, not retried';
end $$;
reset role;

-- a payout stopped being watched two weeks after it left
update public.payout_batches set paid_at = now() - interval '15 days' where id = (select v from t_ids where k = 'batch1');
do $$ begin
  assert jsonb_array_length(public.bookings_due('fixture-test-secret-0123456789abcdef0123') -> 'batches') = 0, 'old payouts are no longer checked';
end $$;
reset role;

-- ---- what people can read and change themselves ---------------------------------
select set_config('wisely.server_call', '', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
do $$
declare n int;
begin
  assert (select count(*) from public.payout_batches) = 2, 'an expert reads their own payouts';
  assert (select count(*) from public.payout_countries where rail = 'global') = 47, 'and the country list';
  assert (select count(*) from public.appointments where expert_cents is not null) = 4, 'and their share on each booking';

  begin
    insert into public.payout_batches (user_id, livemode, stripe_account_id, amount_cents, currency, sessions)
    values ('00000000-0000-4000-8000-0000000000a2', false, 'acct_nz', 100000, 'eur', 1);
    raise exception 'TEST FAILED: an expert made a payout';
  exception when insufficient_privilege then null;
  end;

  update public.payout_batches set amount_cents = 999999;
  get diagnostics n = row_count;
  assert n = 0, 'an expert cannot change a payout';
exception when insufficient_privilege then null;
end $$;

do $$
declare n int;
begin
  begin
    update public.payout_countries set live_enabled = true, fee_fixed_cents = 0 where code = 'NZ';
    get diagnostics n = row_count;
    assert n = 0, 'an expert cannot switch a country on';
  exception when insufficient_privilege then null;
  end;

  -- a paid booking cannot be re-priced from the browser
  begin
    update public.appointments set expert_cents = price_cents where expert_cents is not null;
    get diagnostics n = row_count;
    assert n = 0, 'an expert cannot raise their share';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.payout_batches) = 0, 'a client reads nobody''s payouts';
end $$;
reset role;

do $$ begin
  assert (select live_enabled = false and fee_fixed_cents = 0 from public.payout_countries where code = 'NZ'), 'the country is as it was';
  assert (select count(*) from public.appointments a where a.expert_cents = a.price_cents and a.price_cents > 0) = 0, 'no share was raised';
  assert (select amount_cents = 10448 from public.payout_batches where id = (select v from t_ids where k = 'batch1')), 'the payout is as it was';
end $$;

-- ---- a payout waits while its cost would be more than a quarter of it ----------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  cheapu constant uuid := '00000000-0000-4000-8000-0000000000a3';
  cheap1 uuid := (select id from public.appointments where title = 'Cheap');
begin
  perform public.booking_attach_checkout(t, cheap1, 'cs_cheap1');
  assert public.booking_payment_authorized(t, 'cs_cheap1', 'pi_cheap1', null) = 'held';
  perform public.booking_apply(t, cheap1, cheapu, 'approve', 'capture');
end $$;
reset role;

update public.appointments a set scheduled_at = now() - make_interval(hours => (5 + 2 * x.n)::integer)
from (select id, row_number() over (order by id) as n from public.appointments where title = 'Cheap') x
where a.id = x.id;

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  cheapu constant uuid := '00000000-0000-4000-8000-0000000000a3';
  cheap1 uuid := (select id from public.appointments where title = 'Cheap');
  due jsonb;
begin
  due := public.bookings_due(t);
  assert exists (select 1 from jsonb_array_elements(due -> 'global') g where (g ->> 'user_id')::uuid = cheapu), 'the cheap session is due';
  -- share 550 * 525 / 662 = 436; cost 320 * 550 / 662 = 266, more than a quarter of 436
  assert public.payout_batch_reserve(t, cheapu, 'eur', jsonb_build_array(jsonb_build_object('id', cheap1, 'settled_cents', 550))) is null,
    'too small to send: nothing is reserved';
  assert (select payout_status = 'due' and payout_batch_id is null from public.appointments where id = cheap1), 'the session still waits';
  assert not exists (select 1 from public.payout_batches where user_id = cheapu), 'and no payout was made';
end $$;
reset role;

-- a booking made before the service fee: what the card was charged is the price
update public.appointments set service_fee_cents = null where id = (select v from t_ids where k = 'g2');
do $$
declare
  due jsonb := public.bookings_due('fixture-test-secret-0123456789abcdef0123');
begin
  assert (select (p ->> 'charged_cents')::int = 9000 from jsonb_array_elements(due -> 'payouts') p
    where (p ->> 'id')::uuid = (select v from t_ids where k = 'g2')), 'no service fee on record: charged the price alone';
end $$;
reset role;
