-- Paid sessions: who may do what to a booking, and what happens to the money.
--
-- Run with supabase/tests/run.sh (a throwaway local Postgres), or paste between
-- "begin;" and "rollback;" in the SQL editor: it leaves nothing behind.
-- The secrets below are fixtures; inside the transaction they stand in for the
-- real ones, so no real secret is ever written here.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex')),
  ('billing:live', encode(sha256(convert_to('fixture-live-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@fixture.invalid', '{"full_name":"Client One","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c2@fixture.invalid', '{"full_name":"Client Two","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e1@fixture.invalid', '{"full_name":"Paid Expert","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e2@fixture.invalid', '{"full_name":"Free Expert","role":"expert"}');

update public.expert_profiles set hourly_rate = 90 where user_id = '00000000-0000-4000-8000-0000000000e1';
update public.expert_profiles set hourly_rate = 50 where user_id = '00000000-0000-4000-8000-0000000000e2';

-- slots: e1 gets six, e2 one. Named by their start so the tests can pick them.
insert into public.availability_slots (expert_id, start_time, end_time)
select e.id, now() + s.starts, now() + s.starts + s.len
from public.expert_profiles e
cross join (values
  (interval '3 days', interval '60 minutes'),
  (interval '10 hours', interval '30 minutes'),
  (interval '4 days', interval '60 minutes'),
  (interval '5 days', interval '60 minutes'),
  (interval '6 days', interval '45 minutes'),
  (interval '10 minutes', interval '60 minutes')
) as s(starts, len)
where e.user_id = '00000000-0000-4000-8000-0000000000e1';

insert into public.availability_slots (expert_id, start_time, end_time)
select e.id, now() + interval '3 days', now() + interval '3 days 1 hour'
from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000e2';

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

insert into t_ids
select 'e1', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000e1'
union all select 'e2', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000e2';

insert into t_ids
select 's' || row_number() over (order by s.start_time), s.id
from public.availability_slots s where s.expert_id = (select v from t_ids where k = 'e1');
-- by start time: s1 = +10 min, s2 = +10 h, s3 = +3 d, s4 = +4 d, s5 = +5 d, s6 = +6 d
insert into t_ids select 'f1', s.id from public.availability_slots s where s.expert_id = (select v from t_ids where k = 'e2');

-- ---- the server (public key, no user) --------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  c2 constant uuid := '00000000-0000-4000-8000-0000000000c2';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
  e2u constant uuid := '00000000-0000-4000-8000-0000000000e2';
  e1 uuid := (select v from t_ids where k = 'e1');
  e2 uuid := (select v from t_ids where k = 'e2');
  r jsonb;
  b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; bf uuid;
  intent text;
  ok boolean;
begin
  -- wrong secret
  begin
    perform public.booking_create('wrong-secret-wrong-secret-wrong-secret-xx', c1, e1, (select v from t_ids where k = 's3'), 'x', null);
    raise exception 'TEST FAILED: wrong secret accepted';
  exception when insufficient_privilege then null;
  end;

  -- no payouts yet: a booking with the paid expert is free
  r := public.booking_create(t, c2, e1, (select v from t_ids where k = 's6'), 'Before payouts', null);
  assert (r ->> 'paid')::boolean = false and (r ->> 'price_cents')::int = 0, 'free until payouts are active';
  bf := (r ->> 'id')::uuid;

  -- payouts in test mode only
  perform public.payouts_link_account(t, e1u, 'acct_test_e1', 'GB');
  perform public.payouts_link_account(t, e1u, 'acct_test_other', 'GB');
  perform public.payouts_set_active(t, 'acct_test_e1', true);

  -- self-booking refused
  begin
    perform public.booking_create(t, e1u, e1, (select v from t_ids where k = 's3'), 'Self', null);
    raise exception 'TEST FAILED: expert booked themselves';
  exception when check_violation then null;
  end;

  -- B1: paid, cancelled early by the client -> refund
  r := public.booking_create(t, c1, e1, (select v from t_ids where k = 's3'), '  Portfolio review ', ' notes ');
  assert (r ->> 'paid')::boolean and (r ->> 'price_cents')::int = 9000 and (r ->> 'minutes')::int = 60, 'paid booking priced from rate and slot';
  b1 := (r ->> 'id')::uuid;
  insert into t_ids values ('b1', b1);

  begin
    perform public.booking_create(t, c2, e1, (select v from t_ids where k = 's3'), 'Second', null);
    raise exception 'TEST FAILED: double booking';
  exception when unique_violation then null;
  end;

  perform public.booking_attach_checkout(t, b1, 'cs_b1');

  -- the live server cannot touch a test-mode payment
  begin
    perform public.booking_attach_checkout(l, b1, 'cs_forged');
    raise exception 'TEST FAILED: live secret attached a test checkout';
  exception when object_not_in_prerequisite_state then null;
  end;

  assert public.booking_payment_authorized(t, 'cs_b1', 'pi_b1', null) = 'held', 'authorized';
  assert public.booking_payment_authorized(t, 'cs_b1', 'pi_b1', null) = 'held', 'the same payment again changes nothing';
  assert public.booking_payment_authorized(t, 'cs_someone_else', 'pi_x', null) = 'unknown', 'a checkout that is not ours is left alone';
  assert public.booking_payment_authorized(l, 'cs_b1', 'pi_b1', null) = 'unknown', 'the live server does not know a test checkout';

  begin
    perform public.booking_plan(t, b1, c1, 'approve');
    raise exception 'TEST FAILED: client approved';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_plan(t, b1, c2, 'cancel');
    raise exception 'TEST FAILED: stranger cancelled';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_plan(l, b1, e1u, 'approve');
    raise exception 'TEST FAILED: live server planned a test booking';
  exception when object_not_in_prerequisite_state then null;
  end;

  r := public.booking_plan(t, b1, e1u, 'approve');
  assert r ->> 'step' = 'capture' and r ->> 'payment_intent' = 'pi_b1', 'approve means capture';
  begin
    perform public.booking_apply(t, b1, e1u, 'approve', 'none');
    raise exception 'TEST FAILED: applied with the wrong step';
  exception when serialization_failure then null;
  end;
  perform public.booking_apply(t, b1, e1u, 'approve', 'capture');

  r := public.booking_plan(t, b1, c1, 'cancel');
  assert r ->> 'step' = 'refund', 'early client cancel refunds';
  perform public.booking_apply(t, b1, c1, 'cancel', 'refund');

  -- B2: paid, cancelled late by the client -> kept
  r := public.booking_create(t, c1, e1, (select v from t_ids where k = 's2'), 'Late cancel', null);
  b2 := (r ->> 'id')::uuid;
  insert into t_ids values ('b2', b2);
  assert (r ->> 'price_cents')::int = 4500, 'half an hour costs half';
  perform public.booking_attach_checkout(t, b2, 'cs_b2');
  assert public.booking_payment_authorized(t, 'cs_b2', 'pi_b2', null) = 'held';
  perform public.booking_apply(t, b2, e1u, 'approve', 'capture');
  assert public.booking_plan(t, b2, c1, 'cancel') ->> 'step' = 'keep', 'late client cancel keeps the money';
  assert public.booking_plan(t, b2, e1u, 'cancel') ->> 'step' = 'refund', 'the expert cancelling always refunds';
  perform public.booking_apply(t, b2, c1, 'cancel', 'keep');

  -- B3: declined -> release
  r := public.booking_create(t, c2, e1, (select v from t_ids where k = 's4'), 'To decline', null);
  b3 := (r ->> 'id')::uuid;
  insert into t_ids values ('b3', b3);
  perform public.booking_attach_checkout(t, b3, 'cs_b3');
  assert public.booking_payment_authorized(t, 'cs_b3', 'pi_b3', null) = 'held';
  begin
    perform public.booking_plan(t, b3, e1u, 'cancel');
    raise exception 'TEST FAILED: expert cancelled a pending request';
  exception when object_not_in_prerequisite_state then null;
  end;
  assert public.booking_plan(t, b3, c2, 'cancel') ->> 'step' = 'release', 'client cancelling a held request releases';
  assert public.booking_plan(t, b3, e1u, 'decline') ->> 'step' = 'release', 'decline releases';
  perform public.booking_apply(t, b3, e1u, 'decline', 'release');

  -- B4: checkout never finished -> given up
  r := public.booking_create(t, c2, e1, (select v from t_ids where k = 's5'), 'Abandoned', null);
  b4 := (r ->> 'id')::uuid;
  insert into t_ids values ('b4', b4);
  perform public.booking_attach_checkout(t, b4, 'cs_b4');
  intent := public.booking_give_up(t, null, 'cs_b4');
  assert intent is null, 'nothing was held';
  assert public.booking_payment_authorized(t, 'cs_b4', 'pi_b4', null) = 'gone', 'a payment arriving after giving up must be released';

  -- B5: starts in ten minutes; approved, then completed
  r := public.booking_create(t, c2, e1, (select v from t_ids where k = 's1'), 'Soon', null);
  b5 := (r ->> 'id')::uuid;
  insert into t_ids values ('b5', b5);
  perform public.booking_attach_checkout(t, b5, 'cs_b5');
  assert public.booking_payment_authorized(t, 'cs_b5', 'pi_b5', null) = 'held';
  perform public.booking_apply(t, b5, e1u, 'approve', 'capture');
  assert public.booking_plan(t, b5, c2, 'complete') ->> 'step' = 'none', 'a session about to start can be completed';
  perform public.booking_apply(t, b5, c2, 'complete', 'none');

  -- the free booking: approve and try to complete too early
  perform public.booking_apply(t, bf, e1u, 'approve', 'none');
  begin
    perform public.booking_plan(t, bf, c2, 'complete');
    raise exception 'TEST FAILED: completed days before the start';
  exception when object_not_in_prerequisite_state then null;
  end;

  -- free expert, live server: free booking, by the server path
  r := public.booking_create(l, c1, e2, (select v from t_ids where k = 'f1'), 'Free one', null);
  assert not (r ->> 'paid')::boolean, 'no payouts, no payment';
  insert into t_ids values ('bfree', (r ->> 'id')::uuid);

  assert public.booking_record_risk(t, 'pi_b5', 'charge.dispute.created'), 'risk recorded on a booking payment';
  assert not public.booking_record_risk(t, 'pi_unknown', 'charge.refunded'), 'unknown payment is not ours';

  begin
    perform 1 from public.payout_accounts;
    raise exception 'TEST FAILED: anon read payout accounts';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

do $$
declare
  b public.appointments%rowtype;
begin
  assert (select count(*) from public.payout_accounts where user_id = '00000000-0000-4000-8000-0000000000e1') = 1, 'payout link not re-pointed';
  assert not (select payouts_ready from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000e1'), 'test-mode payouts do not set the public flag';

  select * into b from public.appointments where id = (select v from t_ids where k = 'b1');
  assert b.title = 'Portfolio review' and b.description = 'notes', 'text trimmed';
  assert b.status = 'cancelled' and b.payment_status = 'refunded' and b.payout_status = 'none' and b.cancelled_by = 'client', 'B1 refunded';
  assert b.meeting_url is not null and b.payment_livemode = false and b.stripe_payment_intent_id = 'pi_b1', 'B1 kept its link and ids';
  assert not (select is_booked from public.availability_slots where id = (select v from t_ids where k = 's3')), 'B1 slot reopened';

  select * into b from public.appointments where id = (select v from t_ids where k = 'b2');
  assert b.status = 'cancelled' and b.payment_status = 'captured' and b.payout_status = 'due', 'B2 kept and still owed to the expert';

  select * into b from public.appointments where id = (select v from t_ids where k = 'b3');
  assert b.status = 'declined' and b.payment_status = 'released' and b.hold_expires_at is null, 'B3 released';

  select * into b from public.appointments where id = (select v from t_ids where k = 'b4');
  assert b.status = 'cancelled' and b.payment_status = 'released' and b.cancelled_by = 'system', 'B4 given up';
  assert not (select is_booked from public.availability_slots where id = (select v from t_ids where k = 's5')), 'B4 slot reopened';

  select * into b from public.appointments where id = (select v from t_ids where k = 'b5');
  assert b.status = 'completed' and b.payment_status = 'captured' and b.payout_status = 'due' and b.risk_event = 'charge.dispute.created', 'B5 completed, disputed';

  -- make B2 old enough to pay out, and add a lapsed hold
  update public.appointments set scheduled_at = now() - interval '3 hours' where id = (select v from t_ids where k = 'b2');
  update public.appointments set scheduled_at = now() - interval '3 hours' where id = (select v from t_ids where k = 'b5');
end $$;

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  due jsonb;
  r jsonb;
  held uuid;
begin
  r := public.booking_create(t, '00000000-0000-4000-8000-0000000000c1', (select v from t_ids where k = 'e1'), (select v from t_ids where k = 's5'), 'Unanswered', null);
  held := (r ->> 'id')::uuid;
  insert into t_ids values ('b6', held);
  perform public.booking_attach_checkout(t, held, 'cs_b6');
  assert public.booking_payment_authorized(t, 'cs_b6', 'pi_b6', now() + interval '3 days') = 'held';
end $$;
reset role;
do $$ begin
  assert (select hold_expires_at between now() + interval '2 days 22 hours' and now() + interval '2 days 23 hours 1 minute'
          from public.appointments where id = (select v from t_ids where k = 'b6')), 'the hold ends an hour before the bank drops it';
end $$;
update public.appointments set hold_expires_at = now() - interval '1 minute' where id = (select v from t_ids where k = 'b6');

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  l constant text := 'fixture-live-secret-0123456789abcdef0123';
  due jsonb;
begin
  begin
    perform public.booking_plan(t, (select v from t_ids where k = 'b6'), '00000000-0000-4000-8000-0000000000e1', 'approve');
    raise exception 'TEST FAILED: approved on a lapsed hold';
  exception when object_not_in_prerequisite_state then null;
  end;

  due := public.bookings_due(t);
  assert jsonb_array_length(due -> 'lapsed') = 1 and (due -> 'lapsed' -> 0 ->> 'id')::uuid = (select v from t_ids where k = 'b6'), 'one lapsed hold';
  assert due -> 'lapsed' -> 0 ->> 'payment_intent' = 'pi_b6' and due -> 'lapsed' -> 0 ->> 'checkout_session' = 'cs_b6', 'the lapsed hold names its payment';
  -- B2 is owed; B5 is disputed, so it waits
  assert jsonb_array_length(due -> 'payouts') = 1 and (due -> 'payouts' -> 0 ->> 'id')::uuid = (select v from t_ids where k = 'b2'), 'one payout due';
  assert due -> 'payouts' -> 0 ->> 'account' = 'acct_test_e1' and due -> 'payouts' -> 0 ->> 'payment_intent' = 'pi_b2', 'payout names the account and payment';
  assert public.bookings_due(l) = '{"lapsed": [], "payouts": [], "global": [], "batches": []}'::jsonb, 'the live server sees none of the test work';

  assert public.booking_give_up(t, (select v from t_ids where k = 'b6'), null) = 'pi_b6', 'giving up a hold returns the payment to release';
  perform public.booking_mark_paid_out(t, (select v from t_ids where k = 'b2'), 'tr_b2', 4050, 'EUR');
  perform public.booking_mark_paid_out(t, (select v from t_ids where k = 'b2'), 'tr_again', 1, 'eur');
  assert jsonb_array_length(public.bookings_due(t) -> 'payouts') = 0, 'nothing left to pay';

  -- live payouts switch the public flag on
  perform public.payouts_link_account(l, '00000000-0000-4000-8000-0000000000e1', 'acct_live_e1', 'gb');
  perform public.payouts_set_active(l, 'acct_live_e1', true);
end $$;
reset role;

do $$ begin
  assert (select payout_status = 'paid' and stripe_transfer_id = 'tr_b2' and payout_cents = 4050 and payout_currency = 'eur' from public.appointments where id = (select v from t_ids where k = 'b2')), 'paid out once';
  assert (select payouts_ready from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000e1'), 'live payouts set the public flag';
  assert not (select payouts_ready from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000e2'), 'other expert unaffected';
end $$;

-- ---- deadlines, payouts already made, and unpaid requests ---------------------
set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
  r jsonb;
begin
  assert public.payouts_expert_ready(t, (select v from t_ids where k = 'e1')), 'the paid expert is ready in test mode';
  assert not public.payouts_expert_ready(t, (select v from t_ids where k = 'e2')), 'the free expert is not';

  -- b7 on the slot three days out (free again after B1 was refunded)
  r := public.booking_create(t, c1, (select v from t_ids where k = 'e1'), (select v from t_ids where k = 's3'), 'Deadlines', null);
  insert into t_ids values ('b7', (r ->> 'id')::uuid);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_b7');
  assert public.booking_payment_authorized(t, 'cs_b7', 'pi_b7', null) = 'held';

  -- b8 on the slot four days out (free again after B3 was declined): never paid for
  r := public.booking_create(t, c1, (select v from t_ids where k = 'e1'), (select v from t_ids where k = 's4'), 'Unpaid', null);
  insert into t_ids values ('b8', (r ->> 'id')::uuid);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_b8');
  begin
    perform public.booking_plan(t, (r ->> 'id')::uuid, e1u, 'decline');
    raise exception 'TEST FAILED: expert declined an unpaid request';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.booking_plan(t, (r ->> 'id')::uuid, e1u, 'approve');
    raise exception 'TEST FAILED: expert approved an unpaid request';
  exception when object_not_in_prerequisite_state then null;
  end;
  r := public.booking_plan(t, (r ->> 'id')::uuid, c1, 'cancel');
  assert r ->> 'step' = 'release' and r ->> 'checkout_session' = 'cs_b8' and r ->> 'payment_intent' is null, 'cancelling an unpaid request closes its checkout';
  perform public.booking_apply(t, (select v from t_ids where k = 'b8'), c1, 'cancel', 'release');
end $$;
reset role;

do $$ begin
  assert (select hold_expires_at = scheduled_at from public.appointments where id = (select v from t_ids where k = 'b7')), 'a hold never outlives the start of the session';
  assert (select status = 'cancelled' and payment_status = 'released' and cancelled_by = 'client' from public.appointments where id = (select v from t_ids where k = 'b8')), 'b8 cancelled and closed';
  assert not (select is_booked from public.availability_slots where id = (select v from t_ids where k = 's4')), 'b8 slot reopened';
end $$;

-- the session has started and the expert never answered
update public.appointments set scheduled_at = now() - interval '1 minute', hold_expires_at = now() + interval '1 day'
where id = (select v from t_ids where k = 'b7');

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  begin
    perform public.booking_plan(t, (select v from t_ids where k = 'b7'), e1u, 'approve');
    raise exception 'TEST FAILED: approved after the start';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- but a capture Stripe has already made is still recorded
  perform public.booking_apply(t, (select v from t_ids where k = 'b7'), e1u, 'approve', 'capture');
end $$;
reset role;

-- 23 hours before the start: a client cancel keeps the money, unless the refund was already made
update public.appointments set scheduled_at = now() + interval '23 hours' where id = (select v from t_ids where k = 'b7');

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  assert public.booking_plan(t, (select v from t_ids where k = 'b7'), c1, 'cancel') ->> 'step' = 'keep', 'inside 24 hours the client gets no refund';
  begin
    perform public.booking_apply(t, (select v from t_ids where k = 'b7'), c1, 'cancel', null);
    raise exception 'TEST FAILED: applied without a step';
  exception when serialization_failure then null;
  end;
  begin
    perform public.booking_apply(t, (select v from t_ids where k = 'b7'), e1u, 'cancel', 'keep');
    raise exception 'TEST FAILED: the expert cancelled and kept the money';
  exception when serialization_failure then null;
  end;
end $$;
reset role;

-- the expert has been paid: nothing refunds from here
update public.appointments set payout_status = 'paid', stripe_transfer_id = 'tr_b7' where id = (select v from t_ids where k = 'b7');

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  begin
    perform public.booking_plan(t, (select v from t_ids where k = 'b7'), e1u, 'cancel');
    raise exception 'TEST FAILED: expert refunded after being paid';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.booking_apply(t, (select v from t_ids where k = 'b7'), e1u, 'cancel', 'refund');
    raise exception 'TEST FAILED: refund applied after payout';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.booking_plan(t, (select v from t_ids where k = 'b7'), c1, 'cancel');
    raise exception 'TEST FAILED: client cancelled after payout';
  exception when object_not_in_prerequisite_state then null;
  end;
end $$;
reset role;

do $$ begin
  assert (select status = 'approved' and payment_status = 'captured' and payout_status = 'paid' from public.appointments where id = (select v from t_ids where k = 'b7')), 'a paid-out booking is untouched';
end $$;

-- not paid out, but the session is over: too late to cancel
update public.appointments set payout_status = 'due', stripe_transfer_id = null, scheduled_at = now() - interval '3 hours'
where id = (select v from t_ids where k = 'b7');

set local role anon;
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  e1u constant uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  begin
    perform public.booking_plan(t, (select v from t_ids where k = 'b7'), e1u, 'cancel');
    raise exception 'TEST FAILED: cancelled after the session ended';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- a refund Stripe has already made is still recorded, whatever the clock says now
  perform public.booking_apply(t, (select v from t_ids where k = 'b7'), c1, 'cancel', 'refund');
end $$;
reset role;

do $$ begin
  assert (select status = 'cancelled' and payment_status = 'refunded' and payout_status = 'none' from public.appointments where id = (select v from t_ids where k = 'b7')), 'the refund already made is recorded';
end $$;

-- ---- direct browser paths, as the old site still uses them ------------------
select set_config('wisely.server_call', '', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);

do $$
declare n int;
begin
  -- a client cannot skip payment with an expert who takes it
  begin
    insert into public.appointments (user_id, expert_id, availability_slot_id, title, scheduled_at, duration_minutes, status)
    values ('00000000-0000-4000-8000-0000000000c1', (select v from t_ids where k = 'e1'), (select v from t_ids where k = 's4'), 'Sneaky', now(), 60, 'pending');
    raise exception 'TEST FAILED: client booked a paid expert for free';
  exception when insufficient_privilege then null;
  end;

  -- cannot touch money fields or a paid booking
  begin
    update public.appointments set payment_status = 'captured' where id = (select v from t_ids where k = 'bfree');
    raise exception 'TEST FAILED: client wrote payment_status';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.appointments set status = 'cancelled' where id = (select v from t_ids where k = 'b2');
    raise exception 'TEST FAILED: client changed a paid booking directly';
  exception when insufficient_privilege then null;
  end;

  -- the free booking still works the old way
  update public.appointments set status = 'cancelled' where id = (select v from t_ids where k = 'bfree');
  get diagnostics n = row_count;
  assert n = 1, 'free booking cancelled directly';

  -- and books again the way the live site does today: an insert from the browser
  insert into public.appointments (user_id, expert_id, availability_slot_id, title, description, scheduled_at, duration_minutes, status)
  values ('00000000-0000-4000-8000-0000000000c1', (select v from t_ids where k = 'e2'), (select v from t_ids where k = 'f1'), 'Old path', null, now(), 5, 'pending');

  assert (select count(*) from public.payout_accounts) = 0, 'a client sees no payout accounts';
  assert (select count(*) from public.appointments where title = 'Unpaid') = 1, 'a client still sees their own unpaid request';
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e2","role":"authenticated"}', true);
do $$
declare n int;
begin
  update public.appointments set status = 'approved', updated_at = now() where title = 'Old path';
  get diagnostics n = row_count;
  assert n = 1, 'the free expert approved from the browser, as today';
  assert (select count(*) from public.appointments where title = 'Unpaid') = 0, 'another expert''s bookings stay hidden';
end $$;
reset role;
do $$
declare b public.appointments%rowtype;
begin
  select * into b from public.appointments where title = 'Old path';
  assert b.status = 'approved' and b.payment_status = 'none' and b.price_cents = 0 and b.payout_status = 'none', 'old path: free and approved';
  assert b.meeting_url = '/call/appointment-' || b.id || '?appointmentId=' || b.id, 'old path: call link written on approval';
  assert b.duration_minutes = 60 and b.scheduled_at = (select start_time from public.availability_slots where id = b.availability_slot_id), 'old path: time and length taken from the slot';
  assert (select is_booked from public.availability_slots where id = b.availability_slot_id), 'old path: slot taken';
end $$;
set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.payout_accounts) = 2, 'the expert reads own payout accounts (test and live)';
  assert (select count(*) from public.appointments where title in ('Abandoned', 'Unpaid')) = 0, 'the expert never sees a request that was not paid for';
  assert (select count(*) from public.appointments where title in ('To decline', 'Unanswered')) = 2, 'the expert sees requests whose card was held, whatever became of them';
  assert (select count(*) from public.appointments where title = 'Before payouts') = 1, 'the expert sees free bookings';
  begin
    update public.appointments set status = 'approved' where id = (select v from t_ids where k = 'b6');
    raise exception 'TEST FAILED: expert changed a paid booking directly';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
