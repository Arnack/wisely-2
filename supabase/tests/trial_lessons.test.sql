-- Trial lessons: a newcomer's first booking at the expert's trial price.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'new@fixture.invalid', '{"full_name":"New Student","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'free@fixture.invalid', '{"full_name":"Free Trial Student","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tutor@fixture.invalid', '{"full_name":"Trial Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'free-tutor@fixture.invalid', '{"full_name":"Free Trial Tutor","role":"expert"}');

update public.expert_profiles set hourly_rate = 30 where user_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');

insert into public.availability_slots (expert_id, start_time, end_time)
select e.id, now() + s.starts, now() + s.starts + interval '60 minutes'
from public.expert_profiles e
cross join (values (interval '2 days'), (interval '3 days'), (interval '4 days'), (interval '5 days')) as s(starts)
where e.user_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids
select 'tutor', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b1'
union all select 'free_tutor', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b2';

-- ---- the tutor sets a trial price ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);

do $$
begin
  begin
    update public.expert_profiles set trial_price_cents = 150 where user_id = '00000000-0000-4000-8000-0000000000b1';
    raise exception 'TEST FAILED: a paid trial under the minimum';
  exception when check_violation then null;
  end;
  begin
    update public.expert_profiles set trial_price_cents = -1 where user_id = '00000000-0000-4000-8000-0000000000b1';
    raise exception 'TEST FAILED: a negative trial price';
  exception when check_violation then null;
  end;
  update public.expert_profiles set trial_price_cents = 500 where user_id = '00000000-0000-4000-8000-0000000000b1';
  assert public.trial_offer((select v from t_ids where k = 'tutor')) is null, 'a tutor is not offered their own trial';
end $$;

reset role;
update public.expert_profiles set trial_price_cents = 0 where user_id = '00000000-0000-4000-8000-0000000000b2';

-- ---- a visitor and a newcomer see the offer ---------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  assert public.trial_offer((select v from t_ids where k = 'tutor')) = 500, 'a visitor sees the trial price';
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
begin
  assert public.trial_offer((select v from t_ids where k = 'tutor')) = 500, 'so does a newcomer';
end $$;
reset role;

-- ---- booking ----------------------------------------------------------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  newbie constant uuid := '00000000-0000-4000-8000-0000000000a1';
  other constant uuid := '00000000-0000-4000-8000-0000000000a2';
  tutor uuid := (select v from t_ids where k = 'tutor');
  free_tutor uuid := (select v from t_ids where k = 'free_tutor');
  slots uuid[] := array(select id from public.availability_slots where expert_id = tutor order by start_time);
  free_slots uuid[] := array(select id from public.availability_slots where expert_id = free_tutor order by start_time);
  r jsonb;
  first uuid;
begin
  -- payouts on in test mode, so bookings with both are paid
  perform public.payouts_link_account(t, '00000000-0000-4000-8000-0000000000b1', 'acct_trial_b1', 'GI');
  perform public.payouts_set_active(t, 'acct_trial_b1', true);
  perform public.payouts_link_account(t, '00000000-0000-4000-8000-0000000000b2', 'acct_trial_b2', 'GI');
  perform public.payouts_set_active(t, 'acct_trial_b2', true);

  -- the first booking is the trial, at its price, whatever the length
  r := public.booking_create(t, newbie, tutor, slots[1], 'Trial', null);
  assert (r ->> 'trial')::boolean and (r ->> 'paid')::boolean, 'first booking is a paid trial';
  assert (r ->> 'price_cents')::int = 500 and (r ->> 'service_fee_cents')::int = 62, 'at the trial price, plus the service fee';
  assert (r ->> 'expert_cents')::int = 500 - 63, 'the usual percentage of the trial price';
  first := (r ->> 'id')::uuid;
  assert (select is_trial from public.appointments where id = first), 'the booking is marked as a trial';

  -- the next one is not
  r := public.booking_create(t, newbie, tutor, slots[2], 'Second', null);
  assert not (r ->> 'trial')::boolean and (r ->> 'price_cents')::int = 3000, 'a second booking is at the hourly rate';

  -- a declined trial does not use it up
  update public.appointments set status = 'cancelled' where user_id = newbie and expert_id = tutor;
  r := public.booking_create(t, newbie, tutor, slots[3], 'Again', null);
  assert (r ->> 'trial')::boolean, 'after cancelled bookings the next one is a trial again';

  -- a free trial is free: no hold, no service fee
  r := public.booking_create(t, other, free_tutor, free_slots[1], 'Free trial', null);
  assert (r ->> 'trial')::boolean and not (r ->> 'paid')::boolean, 'a free trial is not paid';
  assert (r ->> 'price_cents')::int = 0 and (r ->> 'service_fee_cents')::int = 0, 'and costs nothing';
  assert (select payment_status = 'none' and hold_expires_at is null from public.appointments where id = (r ->> 'id')::uuid),
    'and holds nothing';
  r := public.booking_create(t, other, free_tutor, free_slots[2], 'Paid', null);
  assert not (r ->> 'trial')::boolean and (r ->> 'paid')::boolean and (r ->> 'price_cents')::int = 3000,
    'the next booking with a free-trial tutor is paid';

  -- two live trials for the same pair cannot exist
  begin
    insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, is_trial)
    values (newbie, tutor, 'Sneaky', now() + interval '9 days', 60, 'pending', true);
    raise exception 'TEST FAILED: a second live trial';
  exception when unique_violation then null;
  end;
end $$;

-- ---- once booked, the offer is gone for that student ---------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
do $$
begin
  assert public.trial_offer((select v from t_ids where k = 'free_tutor')) is null, 'no trial after booking';
  assert public.trial_offer((select v from t_ids where k = 'tutor')) = 500, 'but still with another tutor';

  -- a student cannot mark their own booking as a trial
  begin
    update public.appointments set is_trial = true where user_id = '00000000-0000-4000-8000-0000000000a2';
    raise exception 'TEST FAILED: a student edited is_trial';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
