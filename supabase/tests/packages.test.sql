-- Lesson packages: offers on a lesson type, buying one while booking its first
-- lesson, the hold and the charge, booking the rest from the package's link or
-- the account, cancelling (back to the package, or kept), refunds of what is
-- left, paying the expert lesson by lesson, disputes, and who reads what.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex')),
  ('billing:live', encode(sha256(convert_to('fixture-live-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pk-tutor@fixture.invalid', now(), '{"full_name":"Pia Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pk-tutor2@fixture.invalid', now(), '{"full_name":"Paul Approver","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pk-sam@fixture.invalid', now(), '{"full_name":"Sam Student","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pk-olga@fixture.invalid', now(), '{"full_name":"Olga Other","role":"user"}');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids (k, v)
select 'tutor', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000c1'
union all select 'tutor2', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000c2';

-- ---- offers, by the expert ------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);

do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  bad jsonb;
  id_ uuid;
begin
  perform public.hours_save('Europe/Berlin', '[
    {"weekday":1,"start":540,"end":720},{"weekday":2,"start":540,"end":720},{"weekday":3,"start":540,"end":720},
    {"weekday":4,"start":540,"end":720},{"weekday":5,"start":540,"end":720},{"weekday":6,"start":540,"end":720},
    {"weekday":7,"start":540,"end":720}
  ]');

  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, packages)
  values (tutor, 'lesson', 'Lesson', 60, 2000, '[{"lessons":5,"off_bps":1000},{"lessons":10,"off_bps":1500}]')
  returning id into id_;
  insert into t_ids (k, v) values ('lesson', id_);

  foreach bad in array array[
    '{"lessons":5}'::jsonb,
    '[{"lessons":1,"off_bps":0}]',
    '[{"lessons":21,"off_bps":0}]',
    '[{"lessons":5,"off_bps":3001}]',
    '[{"lessons":5,"off_bps":-1}]',
    '[{"lessons":5.5,"off_bps":0}]',
    '[{"lessons":"5","off_bps":0}]',
    '[{"lessons":5,"off_bps":0,"extra":1}]',
    '[{"lessons":5,"off_bps":0},{"lessons":5,"off_bps":100}]',
    '[{"lessons":2,"off_bps":0},{"lessons":3,"off_bps":0},{"lessons":4,"off_bps":0},{"lessons":5,"off_bps":0}]'
  ] loop
    begin
      update public.services set packages = bad where id = id_;
      raise exception 'TEST FAILED: offer % was accepted', bad;
    exception when check_violation then null;
    end;
  end loop;

  -- a lesson in a package costs at least the minimum, a package at most $2,000
  begin
    insert into public.services (expert_id, slug, name, duration_minutes, price_cents, packages)
    values (tutor, 'cheap', 'Cheap', 30, 400, '[{"lessons":5,"off_bps":3000}]');
    raise exception 'TEST FAILED: a lesson under the minimum in a package';
  exception when check_violation then null;
  end;
  begin
    insert into public.services (expert_id, slug, name, duration_minutes, price_cents, packages)
    values (tutor, 'dear', 'Dear', 60, 15000, '[{"lessons":20,"off_bps":0}]');
    raise exception 'TEST FAILED: a package over the cap';
  exception when check_violation then null;
  end;

  -- paid directly, free, or a trial: no packages
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, pay_online, packages)
  values (tutor, 'direct', 'Direct', 60, 2000, false, '[{"lessons":5,"off_bps":0}]')
  returning id into id_;
  assert (select packages from public.services where id = id_) = '[]'::jsonb, 'a lesson paid directly offers no packages';
  update public.services set pay_online = true, packages = '[{"lessons":5,"off_bps":0}]' where id = id_;
  assert jsonb_array_length((select packages from public.services where id = id_)) = 1, 'offered once paid by card';
  update public.services set newcomers_only = true where id = id_;
  assert (select packages from public.services where id = id_) = '[]'::jsonb, 'a trial offers none';
end $$;

reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  tutor2 uuid := (select v from t_ids where k = 'tutor2');
  id_ uuid;
begin
  perform public.hours_save('Europe/Berlin', '[
    {"weekday":1,"start":540,"end":720},{"weekday":2,"start":540,"end":720},{"weekday":3,"start":540,"end":720},
    {"weekday":4,"start":540,"end":720},{"weekday":5,"start":540,"end":720},{"weekday":6,"start":540,"end":720},
    {"weekday":7,"start":540,"end":720}
  ]');
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, packages)
  values (tutor2, 'lesson', 'Lesson', 60, 3000, '[{"lessons":4,"off_bps":500}]')
  returning id into id_;
  insert into t_ids (k, v) values ('lesson2', id_);
end $$;

reset role;

-- ---- buying, booking, cancelling, refunding ---------------------------------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  tutor_user constant uuid := '00000000-0000-4000-8000-0000000000c1';
  tutor2_user constant uuid := '00000000-0000-4000-8000-0000000000c2';
  sam constant uuid := '00000000-0000-4000-8000-0000000000d1';
  olga constant uuid := '00000000-0000-4000-8000-0000000000d2';
  tutor uuid := (select v from t_ids where k = 'tutor');
  tutor2 uuid := (select v from t_ids where k = 'tutor2');
  lesson uuid := (select v from t_ids where k = 'lesson');
  lesson2 uuid := (select v from t_ids where k = 'lesson2');
  day date := current_date + 12;
  nine timestamptz := (day::timestamp + interval '9 hours') at time zone 'Europe/Berlin';
  soon timestamptz := date_trunc('hour', now()) + interval '3 hours';
  r jsonb;
  p jsonb;
  v jsonb;
  pk public.packages%rowtype;
  b public.appointments%rowtype;
  pk_token text;
  first_id uuid;
  second_token text;
begin
  update public.expert_profiles set min_notice_minutes = 0, horizon_days = 365, confirm_mode = 'instant' where id = tutor;
  update public.expert_profiles set min_notice_minutes = 0, horizon_days = 365, confirm_mode = 'approval' where id = tutor2;

  -- no card payments yet: no package
  begin
    perform public.package_request(t, tutor, lesson, nine, null, 'Gail Guest', 'gail@fixture.invalid', '', null, 5);
    raise exception 'TEST FAILED: a package from an expert who cannot be paid';
  exception when check_violation then null;
  end;
  assert not exists (select 1 from public.appointments where expert_id = tutor), 'and no booking is left behind';

  perform public.payouts_link_account(t, tutor_user, 'acct_pk_nz', 'NZ');
  perform public.payouts_set_active(t, 'acct_pk_nz', true);
  perform public.payouts_link_account(t, tutor2_user, 'acct_pk_gi', 'GI');
  perform public.payouts_set_active(t, 'acct_pk_gi', true);

  begin
    perform public.package_request(t, tutor, lesson, nine, null, 'Gail Guest', 'gail@fixture.invalid', '', null, 7);
    raise exception 'TEST FAILED: a size that is not offered';
  exception when check_violation then null;
  end;

  -- a guest buys five lessons while booking the first
  r := public.package_request(t, tutor, lesson, nine, null, 'Gail Guest', 'gail@fixture.invalid', '', null, 5);
  first_id := (r ->> 'id')::uuid;
  pk_token := r ->> 'package_token';
  assert (r ->> 'paid')::boolean and r ->> 'status' = 'pending', 'the first lesson waits for the card';
  assert (r ->> 'lesson_cents')::int = 1800 and (r ->> 'price_cents')::int = 9000 and (r ->> 'service_fee_cents')::int = 62
    and (r ->> 'charged_cents')::int = 9062, format('five lessons at 10%% off, one service fee: %s', r);
  assert (r ->> 'expert_cents')::int = 1575, 'the expert''s share of each lesson, at 12.5%';
  assert char_length(pk_token) = 64, 'with a secret link of its own';
  select * into b from public.appointments where id = first_id;
  assert b.package_id = (r ->> 'package_id')::uuid and b.price_cents = 1800 and b.service_fee_cents = 0 and b.expert_cents = 1575
    and b.payment_status = 'awaiting', 'the first lesson is a lesson of the package';
  assert private.charged_cents(b) = 9062, 'whose payment is the whole package''s';
  select * into pk from public.packages where id = b.package_id;
  assert pk.status = 'awaiting' and pk.first_appointment_id = first_id and pk.lessons = 5, 'not started until charged';

  begin
    perform public.package_book(t, pk_token, null, null, nine + interval '1 day', null);
    raise exception 'TEST FAILED: booked from a package that is not paid for';
  exception when sqlstate '55000' then null;
  end;

  -- the card is held for the whole package, and charged at once: this expert confirms at once
  perform public.booking_attach_checkout(t, first_id, 'cs_pk_1');
  assert public.booking_payment_authorized(t, 'cs_pk_1', 'pi_pk_1', now() + interval '6 days') = 'held', 'held';
  assert (public.bookings_to_confirm(t) -> 0 ->> 'id')::uuid = first_id, 'to be confirmed at once';
  assert (public.booking_plan(t, first_id, tutor_user, 'approve') ->> 'step') = 'capture', 'charged on confirming';
  perform public.booking_apply(t, first_id, tutor_user, 'approve', 'capture');
  select * into b from public.appointments where id = first_id;
  assert b.status = 'approved' and b.payment_status = 'captured' and b.payout_status = 'due', 'the first lesson is on';
  select * into pk from public.packages where id = b.package_id;
  assert pk.status = 'active' and pk.stripe_payment_intent_id = 'pi_pk_1' and pk.charged_at is not null
    and pk.expires_at between now() + interval '179 days' and now() + interval '185 days', 'the package runs six months';

  v := public.package_by_token(t, pk_token);
  assert (v ->> 'used')::int = 1 and (v ->> 'left')::int = 4 and jsonb_array_length(v -> 'bookings') = 1,
    format('one used, four left: %s', v);
  assert v -> 'bookings' -> 0 ->> 'token' is not null, 'the link holder gets each lesson''s link';
  assert public.package_by_token(t, 'nobody') is null, 'an unknown link is nobody''s';

  -- the next lesson, from the link: confirmed at once, nothing charged
  r := public.package_book(t, pk_token, null, null, nine + interval '1 day', 'Next one');
  second_token := r ->> 'token';
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.status = 'approved' and b.payment_status = 'captured' and b.payout_status = 'due' and b.stripe_payment_intent_id = 'pi_pk_1'
    and b.price_cents = 1800 and b.expert_cents = 1575 and b.service_fee_cents = 0 and b.package_id = pk.id,
    'a lesson of the package, on its payment';
  assert (r ->> 'left')::int = 3, 'three left';
  assert (private.booking_view(b) -> 'package' ->> 'number')::int = 2 and (private.booking_view(b) -> 'package' ->> 'lessons')::int = 5,
    'lesson 2 of 5';

  begin
    perform public.package_book(t, pk_token, null, null, nine + interval '1 day', null);
    raise exception 'TEST FAILED: two lessons at one time';
  exception when sqlstate '23505' then null;
  end;
  begin
    perform public.package_book(t, null, pk.id, olga, nine + interval '2 days', null);
    raise exception 'TEST FAILED: someone else''s account used the package';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.package_book(t, null, pk.id, null, nine + interval '2 days', null);
    raise exception 'TEST FAILED: a package used with neither link nor account';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.package_book('not-the-secret-not-the-secret-not-the-secret', pk_token, null, null, nine + interval '2 days', null);
    raise exception 'TEST FAILED: booked without the server''s secret';
  exception when others then null;
  end;
  update public.packages set expires_at = nine + interval '2 days' where id = pk.id;
  begin
    perform public.package_book(t, pk_token, null, null, nine + interval '3 days', null);
    raise exception 'TEST FAILED: a lesson after the package runs out';
  exception when sqlstate '23505' then null;
  end;
  update public.packages set expires_at = now() + interval '6 months' where id = pk.id;
  update public.services set duration_minutes = 30 where id = lesson;
  begin
    perform public.package_book(t, pk_token, null, null, nine + interval '3 days', null);
    raise exception 'TEST FAILED: a lesson shorter than the one paid for';
  exception when check_violation then null;
  end;
  update public.services set duration_minutes = 60 where id = lesson;
  assert public.package_by_token('fixture-live-secret-0123456789abcdef0123', pk_token) is null, 'a test package is not read on the live site';

  -- the student cancels in time: back to the package, no money moves
  p := public.booking_plan_guest(t, second_token, 'cancel');
  assert p ->> 'step' = 'credit' and p ->> 'refund_cents' is null, format('back to the package: %s', p);
  perform public.booking_apply_guest(t, second_token, 'cancel', 'credit');
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.status = 'cancelled' and b.payment_status = 'captured' and b.payout_status = 'none' and b.cancelled_by = 'client',
    'cancelled, nothing owed for it';
  assert (public.package_by_token(t, pk_token) ->> 'left')::int = 4, 'four left again';

  -- the expert cancels: back to the package
  r := public.package_book(t, pk_token, null, null, nine + interval '2 days', null);
  p := public.booking_plan(t, (r ->> 'id')::uuid, tutor_user, 'cancel');
  assert p ->> 'step' = 'credit', 'the expert cancelling gives the lesson back';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'cancel', 'credit');
  assert (public.package_by_token(t, pk_token) ->> 'left')::int = 4, 'still four';

  -- too late to cancel: the lesson is used and the expert is paid for it
  insert into public.availability_overrides (expert_id, day, start_minute, end_minute)
  values (tutor, (soon at time zone 'Europe/Berlin')::date, 0, 1440);
  r := public.package_book(t, pk_token, null, null, soon, null);
  p := public.booking_plan_guest(t, r ->> 'token', 'cancel');
  assert p ->> 'step' = 'keep', 'a late cancel keeps the lesson';
  perform public.booking_apply_guest(t, r ->> 'token', 'cancel', 'keep');
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.status = 'cancelled' and b.payout_status = 'due', 'still owed to the expert';
  assert (public.package_by_token(t, pk_token) ->> 'left')::int = 3, 'and counted as used';

  -- a refund of what is left: the student, from the link
  p := public.package_refund_begin(t, pk_token, null, null, false);
  assert p ->> 'role' = 'client' and (p ->> 'lessons')::int = 3 and (p ->> 'cents')::int = 5400 and p ->> 'payment_intent' = 'pi_pk_1',
    format('three lessons at the package''s price: %s', p);
  assert p ->> 'key' = 'package-refund-' || pk.id || '-0-0', 'one key for this refund';
  assert (public.package_refund_begin(t, pk_token, null, null, false) ->> 'key') = p ->> 'key', 'asked again, the same refund';
  begin
    perform public.package_book(t, pk_token, null, null, nine + interval '4 days', null);
    raise exception 'TEST FAILED: booked a lesson that is being refunded';
  exception when sqlstate '55000' then null;
  end;
  assert (public.bookings_due(t) -> 'global') is not null, 'due list still answers';

  -- Stripe refused: the lessons can be booked again
  perform public.package_refund_finish(t, pk.id, false);
  select * into pk from public.packages where id = pk.id;
  assert pk.refund_pending_lessons = 0 and pk.refunded_lessons = 0 and pk.refund_failed_at is not null, 'given up';
  assert (public.package_by_token(t, pk_token) ->> 'left')::int = 3, 'bookable again';

  -- the expert refunds what is left
  p := public.package_refund_begin(t, null, pk.id, tutor_user, false);
  assert p ->> 'role' = 'expert' and (p ->> 'cents')::int = 5400, 'the expert may refund too';
  assert p ->> 'key' = 'package-refund-' || pk.id || '-0-1', 'a new key after one was given up';
  perform public.package_refund_finish(t, pk.id, true);
  select * into pk from public.packages where id = pk.id;
  assert pk.refunded_lessons = 3 and pk.refunded_cents = 5400 and pk.refund_pending_lessons = 0, 'refunded';
  assert (public.package_by_token(t, pk_token) ->> 'left')::int = 0, 'nothing left';
  begin
    perform public.package_refund_begin(t, pk_token, null, null, false);
    raise exception 'TEST FAILED: refunded twice';
  exception when sqlstate '55000' then null;
  end;
  begin
    perform public.package_refund_begin(t, null, pk.id, olga, false);
    raise exception 'TEST FAILED: someone else refunded the package';
  exception when sqlstate '42501' then null;
  end;

  -- a refund this site made is not a risk; a dispute freezes what is not paid
  assert public.booking_record_risk(t, 'pi_pk_1', 'charge.refunded'), 'the payment is a booking''s';
  assert not exists (select 1 from public.appointments where package_id = pk.id and risk_event is not null),
    'its own refund leaves the lessons owed to the expert';
  assert (select count(*) from public.appointments where stripe_payment_intent_id = 'pi_pk_1') = 4, 'four bookings on one payment';

  -- paying the expert: two lessons taught (the first, and the one cancelled late), each its share of the whole payment
  update public.appointments
  set scheduled_at = now() - interval '1 day' - make_interval(hours => 1 + (extract(epoch from scheduled_at) / 3600)::int % 5)
  where package_id = pk.id and payout_status = 'due';
  v := public.bookings_due(t) -> 'global';
  assert jsonb_array_length(v) = 1 and jsonb_array_length(v -> 0 -> 'sessions') = 2, format('two lessons due: %s', v);
  assert (v -> 0 -> 'sessions' -> 0 ->> 'charged_cents')::int = 9062 and (v -> 0 -> 'sessions' -> 0 ->> 'refunded_cents')::int = 5400
    and (v -> 0 -> 'sessions' -> 0 ->> 'package')::boolean, 'measured against the whole payment, less what went back';
  p := public.payout_batch_reserve(t, tutor_user, 'eur', (
    select jsonb_agg(jsonb_build_object('id', s ->> 'id', 'settled_cents', 8300)) from jsonb_array_elements(v -> 0 -> 'sessions') s
  ));
  -- 8300 * 1575 / 9062 = 1442 each; the payout to New Zealand costs 320 US cents, about 293 here
  assert (p ->> 'amount_cents')::int + (p ->> 'fee_cents')::int = 2884, format('two shares: %s', p);
  assert (p ->> 'fee_cents')::int = 293, format('the payout''s cost: %s', p);

  -- a dispute: nothing more is paid from this payment, and the package stops
  assert public.booking_record_risk(t, 'pi_pk_1', 'charge.dispute.created'), 'noted';
  assert (select risk_event from public.packages where id = pk.id) = 'charge.dispute.created', 'the package is on hold';
  assert not exists (
    select 1 from public.appointments where package_id = pk.id and risk_event is distinct from 'charge.dispute.created'
  ), 'and every lesson of it';
  assert (public.package_by_token(t, pk_token) ->> 'frozen')::boolean, 'shown as on hold';

  -- an expert who approves requests: the whole package is held, and a decline lets it go
  r := public.package_request(t, tutor2, lesson2, nine, sam, null, null, '', null, 4);
  assert (r ->> 'charged_cents')::int = 4 * 2850 + 62 and r ->> 'status' = 'pending', format('4 at 5%% off: %s', r);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_pk_2');
  perform public.booking_payment_authorized(t, 'cs_pk_2', 'pi_pk_2', now() + interval '6 days');
  assert (public.booking_plan(t, (r ->> 'id')::uuid, tutor2_user, 'decline') ->> 'step') = 'release', 'a decline lets the hold go';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor2_user, 'decline', 'release');
  assert (select status from public.packages where id = (r ->> 'package_id')::uuid) = 'released', 'the package never starts';

  -- again, approved this time; the next lessons wait for the expert too
  r := public.package_request(t, tutor2, lesson2, nine, sam, null, null, '', null, 4);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_pk_3');
  perform public.booking_payment_authorized(t, 'cs_pk_3', 'pi_pk_3', now() + interval '6 days');
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor2_user, 'approve', 'capture');
  select * into pk from public.packages where id = (r ->> 'package_id')::uuid;
  assert pk.status = 'active' and pk.stripe_payment_intent_id = 'pi_pk_3', 'charged on approval';

  -- the account it belongs to books from it, without the link
  r := public.package_book(t, null, pk.id, sam, nine + interval '1 day', null);
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.status = 'pending' and b.payout_status = 'none' and b.user_id = sam, 'a request, nothing owed yet';
  assert (public.booking_plan(t, b.id, tutor2_user, 'approve') ->> 'step') = 'none', 'confirming takes no money';
  perform public.booking_apply(t, b.id, tutor2_user, 'approve', 'none');
  assert (select payout_status from public.appointments where id = b.id) = 'due', 'owed once confirmed';

  r := public.package_book(t, null, pk.id, sam, nine + interval '2 days', null);
  assert (public.booking_plan(t, (r ->> 'id')::uuid, tutor2_user, 'decline') ->> 'step') = 'none', 'declining takes no money';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor2_user, 'decline', 'none');
  assert (select private.package_left(x) from public.packages x where x.id = pk.id) = 2, 'a declined lesson goes back';

  r := public.package_book(t, null, pk.id, sam, nine + interval '3 days', null);
  assert (public.booking_plan(t, (r ->> 'id')::uuid, sam, 'cancel') ->> 'step') = 'credit', 'a request the student withdraws goes back';

  v := public.packages_for_user(t, sam);
  assert jsonb_array_length(v) = 1 and v -> 0 ->> 'token' is not null and (v -> 0 ->> 'left')::int = 1,
    format('the account sees its package, with the link: %s', v);
  assert jsonb_array_length(public.packages_for_user(t, olga)) = 0, 'and nobody else''s';

  -- a request nobody answered before its time goes back to the package
  update public.appointments set scheduled_at = scheduled_at - interval '30 days' where id = (r ->> 'id')::uuid;
  assert (public.packages_for_user(t, sam) -> 0 ->> 'left')::int = 2, 'an unanswered request whose time has passed is not used';

  -- paid to the expert through Connect, lesson by lesson, measured against the whole payment
  update public.appointments set scheduled_at = scheduled_at - interval '30 days' where package_id = pk.id and payout_status = 'due';
  v := (select jsonb_agg(x) from jsonb_array_elements(public.bookings_due(t) -> 'payouts') x
        where (x ->> 'id')::uuid in (select id from public.appointments where package_id = pk.id));
  assert jsonb_array_length(v) = 2 and (v -> 0 ->> 'charged_cents')::int = 4 * 2850 + 62 and (v -> 0 ->> 'price_cents')::int = 2850
    and (v -> 0 ->> 'refunded_cents')::int = 0 and (v -> 0 ->> 'expert_cents')::int = pk.expert_cents and v -> 0 ->> 'account' = 'acct_pk_gi',
    format('two lessons due by Connect: %s', v);

  -- run out: the sweep refunds what is left
  assert jsonb_array_length(public.packages_due(t) -> 'expired') = 0, 'nothing has run out';
  begin
    perform public.package_refund_begin(t, null, pk.id, null, true);
    raise exception 'TEST FAILED: refunded as run out before it ran out';
  exception when sqlstate '55000' then null;
  end;
  update public.packages set expires_at = now() - interval '1 minute' where id = pk.id;
  assert public.packages_due(t) -> 'expired' ->> 0 = pk.id::text, 'run out with lessons left';
  p := public.package_refund_begin(t, null, pk.id, null, true);
  assert p ->> 'role' = 'system' and (p ->> 'lessons')::int = 2 and (p ->> 'cents')::int = 5700, format('the rest: %s', p);
  update public.packages set refund_pending_at = now() - interval '11 minutes', expires_at = now() + interval '1 day' where id = pk.id;
  assert public.packages_due(t) -> 'unfinished' ->> 0 = pk.id::text, 'a refund left half done is found again';
  assert (public.package_refund_begin(t, null, pk.id, null, true) ->> 'cents')::int = 5700, 'and finished by the sweep, the same refund';
  perform public.package_refund_finish(t, pk.id, true);
  assert jsonb_array_length(public.packages_due(t) -> 'expired') = 0 and jsonb_array_length(public.packages_due(t) -> 'unfinished') = 0,
    'and then done';

  insert into t_ids (k, v, t) values ('pk_sam', pk.id, null), ('pk_gail', (select package_id from public.appointments where id = first_id), pk_token);
end $$;

-- ---- who reads what ------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d2","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.packages) = 0, 'someone else reads no packages';
  assert jsonb_array_length(public.packages_of_client((select client_id from public.packages where id = (select v from t_ids where k = 'pk_sam'))
    )) = 0, 'nor another expert''s client''s';
  begin
    perform public.package_by_token('wrong', (select t from t_ids where k = 'pk_gail'));
    raise exception 'TEST FAILED: a package read without the secret';
  exception when others then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
  end;
  begin
    update public.services set packages = '[]' where expert_id = (select v from t_ids where k = 'tutor');
    assert not exists (select 1 from public.services where expert_id = (select v from t_ids where k = 'tutor') and packages = '[]'::jsonb and slug = 'lesson'),
      'another expert''s offers are not theirs to change';
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.packages) = 1, 'the account reads its own package';
  begin
    update public.packages set refunded_lessons = 0;
    raise exception 'TEST FAILED: a package written directly';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
do $$
declare
  client uuid := (select client_id from public.packages where id = (select v from t_ids where k = 'pk_sam'));
begin
  assert (select count(*) from public.packages) = 1, 'the expert reads the packages paid for with them';
  assert jsonb_array_length(public.packages_of_client(client)) = 1, 'and a client''s packages';
  assert public.packages_of_client(client) -> 0 ->> 'token' is null, 'without the client''s link';
end $$;

reset role;
set local role anon;
do $$
begin
  begin
    perform count(*) from public.packages;
    raise exception 'TEST FAILED: a visitor read packages';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.packages_of_client(gen_random_uuid());
    raise exception 'TEST FAILED: a visitor asked for a client''s packages';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---- a guest's bookings move into an account: the package goes with them ------------------
do $$
declare
  pk_id uuid := (select v from t_ids where k = 'pk_gail');
  other uuid;
begin
  insert into public.clients (expert_id, name, email)
  values ((select expert_id from public.packages where id = pk_id), 'Gail Again', 'gail2@fixture.invalid')
  returning id into other;
  update public.appointments set client_id = other where package_id = pk_id;
  assert (select client_id from public.packages where id = pk_id) = other, 'the package follows its bookings';
end $$;
