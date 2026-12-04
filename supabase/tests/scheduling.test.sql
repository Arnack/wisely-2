-- Scheduling: handles, hours, lesson types, open times, bookings by guests and
-- by accounts, the secret link, direct payment, refunds, taking a booking into
-- an account, and who can read what.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tutor@fixture.invalid', now(), '{"full_name":"Anna Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tutor2@fixture.invalid', now(), '{"full_name":"Anna Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tutor3@fixture.invalid', now(), '{"full_name":"Мария","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sam@fixture.invalid', now(), '{"full_name":"Sam Student","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olga@fixture.invalid', now(), '{"full_name":"Olga Other","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'unconfirmed@fixture.invalid', null, '{"full_name":"Una Unconfirmed","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'later@fixture.invalid', now(), '{"full_name":"Lena Later","role":"user"}');

create temporary table t_ids (k text primary key, v uuid, t text, ts timestamptz) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids (k, v)
select 'tutor', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b1'
union all select 'tutor2', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b2';

-- ---- handles ------------------------------------------------------------------
do $$
begin
  assert (select handle from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b1') = 'anna-tutor',
    'a handle is made from the name';
  assert (select handle from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b2') ~ '^anna-tutor-[0-9a-f]{5}$',
    'a taken handle gets a suffix';
  assert (select handle from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b3') ~ '^tutor-[0-9a-f]{5}$',
    'a name with no latin letters still gets a handle';
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);

do $$
declare
  bad text;
begin
  foreach bad in array array['admin', 'api', 'ab', 'Anna', 'anna--t', '-anna', 'anna_t', 'experts'] loop
    begin
      update public.expert_profiles set handle = bad where user_id = '00000000-0000-4000-8000-0000000000b1';
      raise exception 'TEST FAILED: handle % was accepted', bad;
    exception when check_violation then null;
    end;
  end loop;

  begin
    update public.expert_profiles
    set handle = (select handle from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b2')
    where user_id = '00000000-0000-4000-8000-0000000000b1';
    raise exception 'TEST FAILED: two experts with one handle';
  exception when unique_violation then null;
  end;

  update public.expert_profiles set handle = 'anna' where user_id = '00000000-0000-4000-8000-0000000000b1';

  begin
    update public.expert_profiles set timezone = 'Mars/Phobos' where user_id = '00000000-0000-4000-8000-0000000000b1';
    raise exception 'TEST FAILED: an unknown time zone';
  exception when check_violation then null;
  end;

  -- another expert's page is not theirs to change
  update public.expert_profiles set listed = true where user_id = '00000000-0000-4000-8000-0000000000b2';
  assert not (select listed from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000b2'),
    'an expert changes only their own page';
end $$;

-- ---- hours and lesson types, by the expert ------------------------------------------
do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  tutor2 uuid := (select v from t_ids where k = 'tutor2');
begin
  -- 09:00 to 12:00 every day, and 01:00 to 04:00 on Sundays (for the clock changes below)
  perform public.hours_save('Europe/Berlin', '[
    {"weekday":1,"start":540,"end":720},{"weekday":2,"start":540,"end":720},{"weekday":3,"start":540,"end":720},
    {"weekday":4,"start":540,"end":720},{"weekday":5,"start":540,"end":720},{"weekday":6,"start":540,"end":720},
    {"weekday":7,"start":540,"end":720},{"weekday":7,"start":60,"end":240}
  ]');
  assert (select timezone from public.expert_profiles where id = tutor) = 'Europe/Berlin', 'saving hours sets the time zone';
  assert (select count(*) from public.availability_rules where expert_id = tutor) = 8, 'the hours are saved';

  begin
    perform public.hours_save('Europe/Berlin', '[{"weekday":1,"start":540,"end":720},{"weekday":1,"start":600,"end":800}]');
    raise exception 'TEST FAILED: overlapping hours';
  exception when exclusion_violation then null;
  end;
  begin
    perform public.hours_save('Nowhere/Land', '[]');
    raise exception 'TEST FAILED: hours in an unknown time zone';
  exception when check_violation then null;
  end;
  begin
    perform public.hours_save('Europe/Berlin', '[{"weekday":1,"start":541,"end":720}]');
    raise exception 'TEST FAILED: hours off the five-minute grid';
  exception when check_violation then null;
  end;
  assert (select count(*) from public.availability_rules where expert_id = tutor) = 8, 'a refused save leaves the hours as they were';

  update public.expert_profiles set min_notice_minutes = 0, horizon_days = 365 where id = tutor;

  insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
  values (tutor, 'lesson', 'Lesson', 60, 2000), (tutor, 'chat', 'Conversation', 30, 0);
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, newcomers_only)
  values (tutor, 'trial', 'Trial lesson', 30, 0, true);
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, pay_online)
  values (tutor, 'cheap', 'Homework check', 15, 150, false);

  begin
    insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
    values (tutor, 'tiny', 'Too cheap for a card', 30, 150);
    raise exception 'TEST FAILED: a card price under the minimum';
  exception when check_violation then null;
  end;
  begin
    insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
    values (tutor, 'Bad Slug', 'Bad', 30, 0);
    raise exception 'TEST FAILED: a slug with a space';
  exception when check_violation then null;
  end;
  begin
    insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
    values (tutor2, 'mine', 'Not mine', 30, 0);
    raise exception 'TEST FAILED: a lesson type on another expert''s page';
  exception when insufficient_privilege then null;
  end;

  insert into public.expert_private (expert_id, call_link, contact_note, pay_note)
  values (tutor, 'https://zoom.example/j/123456', 'Telegram @anna', 'Bank transfer, details by message');
  begin
    update public.expert_private set call_link = 'javascript:alert(1)' where expert_id = tutor;
    raise exception 'TEST FAILED: a call link that is not https';
  exception when check_violation then null;
  end;
end $$;

-- someone with no booking page saves no hours
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.hours_save('Europe/Berlin', '[]');
    raise exception 'TEST FAILED: hours without a booking page';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.availability_rules) = 0, 'hours are read by their owner only';
  assert (select count(*) from public.expert_private) = 0, 'private settings are read by their owner only';
end $$;

reset role;
insert into t_ids (k, v)
select s.slug, s.id from public.services s where s.expert_id = (select v from t_ids where k = 'tutor');

-- ---- open times, as a visitor --------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  lesson uuid := (select v from t_ids where k = 'lesson');
  chat uuid := (select v from t_ids where k = 'chat');
  trial uuid := (select v from t_ids where k = 'trial');
  day date := current_date + 10;
  times text[];
begin
  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.open_times(tutor, lesson, day, 1)
  where (starts_at at time zone 'Europe/Berlin')::time >= '05:00';
  assert times = array['09:00', '09:30', '10:00', '10:30', '11:00'], format('an hour''s lesson in three hours: %s', times);

  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.open_times(tutor, chat, day, 1)
  where (starts_at at time zone 'Europe/Berlin')::time >= '05:00';
  assert times = array['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'], format('half an hour: %s', times);

  assert (select count(*) from public.open_times(tutor, trial, day, 1)) = 0, 'no trial without Pro';
  assert (select count(*) from public.open_times(tutor, chat, day, 7)) >= 42, 'a week of days';

  assert (select count(*) from public.services where expert_id = tutor) = 4, 'a visitor sees the lesson types on offer';

  -- and nothing else
  begin
    perform 1 from public.availability_rules;
    raise exception 'TEST FAILED: a visitor read the hours';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.clients;
    raise exception 'TEST FAILED: a visitor read the clients';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.expert_private;
    raise exception 'TEST FAILED: a visitor read private settings';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.appointments;
    raise exception 'TEST FAILED: a visitor read bookings';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.hours_save('UTC', '[]');
    raise exception 'TEST FAILED: a visitor saved hours';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.claim_client_records();
    raise exception 'TEST FAILED: a visitor claimed bookings';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
update public.expert_profiles set subscription_type = 'premium' where id = (select v from t_ids where k = 'tutor');
update public.services set is_active = false where id = (select v from t_ids where k = 'cheap');

-- special days, set by the expert
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  lesson uuid := (select v from t_ids where k = 'lesson');
  trial uuid := (select v from t_ids where k = 'trial');
  day date := current_date + 10;
  times text[];
begin
  assert (select count(*) from public.open_times(tutor, trial, day, 1)) > 0, 'with Pro the trial is offered';

  perform public.override_save(day, '[]');
  assert (select count(*) from public.open_times(tutor, lesson, day, 1)) = 0, 'a closed day has no times';

  perform public.override_save(day, '[{"start":840,"end":960}]');
  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.open_times(tutor, lesson, day, 1);
  assert times = array['14:00', '14:30', '15:00'], format('a day with hours of its own: %s', times);

  perform public.override_save(day, null);
  assert (select count(*) from public.open_times(tutor, lesson, day, 1)
          where (starts_at at time zone 'Europe/Berlin')::time >= '05:00') = 5, 'and back on the weekly hours';

  update public.expert_profiles set is_available = false where id = tutor;
  assert (select count(*) from public.open_times(tutor, lesson, day, 1)) = 0, 'not taking bookings: no times';
  update public.expert_profiles set is_available = true where id = tutor;

  update public.expert_profiles set min_notice_minutes = 20160 where id = tutor;
  assert (select count(*) from public.open_times(tutor, lesson, day, 1)) = 0, 'nothing closer than the notice asked for';
  update public.expert_profiles set min_notice_minutes = 0, horizon_days = 5 where id = tutor;
  assert (select count(*) from public.open_times(tutor, lesson, day, 1)) = 0, 'nothing further than the horizon';
  update public.expert_profiles set horizon_days = 365 where id = tutor;
end $$;
reset role;

-- the clocks change: a time that does not exist is skipped, one that comes twice is offered once
do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  chat uuid := (select v from t_ids where k = 'chat');
  y integer := extract(year from current_date)::integer;
  spring date := make_date(y, 3, 31) - extract(dow from make_date(y, 3, 31))::integer;
  autumn date := make_date(y, 10, 31) - extract(dow from make_date(y, 10, 31))::integer;
  times text[];
  n integer;
begin
  if spring <= current_date + 1 then
    spring := make_date(y + 1, 3, 31) - extract(dow from make_date(y + 1, 3, 31))::integer;
  end if;
  if autumn <= current_date + 1 then
    autumn := make_date(y + 1, 10, 31) - extract(dow from make_date(y + 1, 10, 31))::integer;
  end if;

  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.open_times(tutor, chat, spring, 1)
  where (starts_at at time zone 'Europe/Berlin')::time < '05:00';
  assert times = array['01:00', '01:30', '03:00', '03:30'], format('clocks forward on %s: %s', spring, times);

  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at), count(distinct starts_at)
  into times, n
  from public.open_times(tutor, chat, autumn, 1)
  where (starts_at at time zone 'Europe/Berlin')::time < '05:00';
  assert times = array['01:00', '01:30', '02:00', '02:30', '03:00', '03:30'] and n = 6,
    format('clocks back on %s: %s', autumn, times);
end $$;

-- ---- bookings -----------------------------------------------------------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  tutor_user constant uuid := '00000000-0000-4000-8000-0000000000b1';
  sam constant uuid := '00000000-0000-4000-8000-0000000000a1';
  olga constant uuid := '00000000-0000-4000-8000-0000000000a2';
  tutor uuid := (select v from t_ids where k = 'tutor');
  lesson uuid := (select v from t_ids where k = 'lesson');
  chat uuid := (select v from t_ids where k = 'chat');
  trial uuid := (select v from t_ids where k = 'trial');
  cheap uuid := (select v from t_ids where k = 'cheap');
  day date := current_date + 12;
  nine timestamptz := (day::timestamp + interval '9 hours') at time zone 'Europe/Berlin';
  soon timestamptz := date_trunc('hour', now()) + interval '3 hours';
  r jsonb;
  p jsonb;
  b public.appointments%rowtype;
  gina_token text;
  first_id uuid;
  gina_client uuid;
begin
  -- a guest books a free lesson with an expert who confirms at once
  r := public.booking_request(t, tutor, chat, nine, null, ' Gina Guest ', 'Gina@Fixture.invalid ', '@gina', 'Hello');
  first_id := (r ->> 'id')::uuid;
  gina_token := r ->> 'token';
  assert r ->> 'status' = 'approved' and not (r ->> 'paid')::boolean, 'free and instant: confirmed at once';
  assert char_length(gina_token) = 64, 'with a secret link';
  select * into b from public.appointments where id = first_id;
  assert b.user_id is null and b.client_id is not null, 'a guest booking has a client and no account';
  assert b.ends_at = nine + interval '30 minutes' and b.title = 'Conversation', 'its length and name are the lesson type''s';
  assert b.booked_email = 'gina@fixture.invalid' and b.auto_confirm, 'the address is kept in one form';
  assert b.meeting_url is not null and char_length(b.room_key) = 32, 'a confirmed booking has a room';
  assert b.external_call_url is null, 'on the site, as the expert''s lessons are';
  gina_client := b.client_id;
  assert (select name = 'Gina Guest' and email = 'gina@fixture.invalid' and contact = '@gina' and user_id is null
          from public.clients where id = gina_client), 'the client record';

  -- that time is gone, for every lesson type
  assert not exists (select 1 from public.open_times(tutor, chat, day, 1) where starts_at = nine), 'a booked time is not open';
  assert not exists (select 1 from public.open_times(tutor, lesson, day, 1) where starts_at = nine), 'for any lesson type';
  assert exists (select 1 from public.open_times(tutor, chat, day, 1) where starts_at = nine + interval '30 minutes'),
    'the next one is';
  update public.expert_profiles set buffer_minutes = 15 where id = tutor;
  assert not exists (select 1 from public.open_times(tutor, chat, day, 1) where starts_at = nine + interval '30 minutes'),
    'unless the expert wants a gap';
  assert exists (select 1 from public.open_times(tutor, chat, day, 1) where starts_at = nine + interval '60 minutes'),
    'after the gap it is';
  update public.expert_profiles set buffer_minutes = 0 where id = tutor;

  begin
    perform public.booking_request(t, tutor, chat, nine, null, 'Second Guest', 'second@fixture.invalid', '', null);
    raise exception 'TEST FAILED: one time booked twice';
  exception when unique_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '10 minutes', null, 'Off Grid', 'off@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a time that is not offered';
  exception when unique_violation then null;
  end;
  -- and the table itself refuses an overlap, however it is written
  begin
    insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status)
    values (sam, tutor, 'Overlap', nine + interval '10 minutes', 30, 'pending');
    raise exception 'TEST FAILED: overlapping bookings';
  exception when exclusion_violation then null;
  end;

  -- who cannot book
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '1 hour', tutor_user, null, null, '', null);
    raise exception 'TEST FAILED: an expert booked themselves';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '1 hour', null, 'Me', 'TUTOR@fixture.invalid', '', null);
    raise exception 'TEST FAILED: an expert booked themselves as a guest';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '1 hour', null, 'No Mail', 'not-an-address', '', null);
    raise exception 'TEST FAILED: a guest with no address';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '1 hour', null, '  ', 'x@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a guest with no name';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, cheap, nine + interval '1 hour', null, 'Old Link', 'old@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a lesson type that is switched off';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request('not-the-secret-not-the-secret-not-the-secret', tutor, chat, nine + interval '1 hour', null, 'X', 'x@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a booking without the server secret';
  exception when insufficient_privilege then null;
  end;

  -- the same guest again: the same client, whose name a form cannot change
  r := public.booking_request(t, tutor, chat, nine + interval '1 hour', null, 'Somebody Else', 'gina@fixture.invalid', '+49 000', null);
  assert (r ->> 'client_id')::uuid = gina_client, 'the same address is the same client';
  assert (select name = 'Gina Guest' and contact = '@gina' from public.clients where id = gina_client),
    'and a guest does not rename them';

  -- the secret link reads the booking
  p := public.booking_by_token(t, gina_token);
  assert (p ->> 'id')::uuid = first_id and p -> 'expert' ->> 'handle' = 'anna' and p -> 'client' ->> 'email' = 'gina@fixture.invalid',
    'the link reads its booking';
  assert p -> 'expert' ->> 'contact_note' = 'Telegram @anna' and p -> 'service' ->> 'slug' = 'chat', 'with what a page about it needs';
  assert public.booking_by_token(t, repeat('0', 64)) is null, 'a made-up link reads nothing';
  assert (public.booking_context(t, first_id) ->> 'token') = gina_token, 'the server finds the link again, for emails';

  -- a stranger with an account cannot touch a guest's booking
  begin
    perform public.booking_plan(t, first_id, olga, 'cancel');
    raise exception 'TEST FAILED: a stranger planned to cancel a guest''s booking';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_apply(t, first_id, olga, 'cancel', 'none');
    raise exception 'TEST FAILED: a stranger cancelled a guest''s booking';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_plan(t, first_id, null, 'cancel');
    raise exception 'TEST FAILED: nobody cancelled a guest''s booking';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_plan_guest(t, gina_token, 'approve');
    raise exception 'TEST FAILED: a guest confirmed a booking';
  exception when insufficient_privilege then null;
  end;

  -- the guest cancels by the link, and the time opens again
  p := public.booking_plan_guest(t, gina_token, 'cancel');
  assert p ->> 'step' = 'none' and (p ->> 'id')::uuid = first_id, 'cancelling a free booking moves no money';
  perform public.booking_apply_guest(t, gina_token, 'cancel', 'none');
  assert (select status = 'cancelled' and cancelled_by = 'client' from public.appointments where id = first_id), 'cancelled by the client';
  assert exists (select 1 from public.open_times(tutor, chat, day, 1) where starts_at = nine), 'and the time is open again';

  -- an account books: its own name and address, whatever the form says
  r := public.booking_request(t, tutor, chat, nine, sam, 'Not Sam', 'not-sam@fixture.invalid', '', null);
  select * into b from public.appointments where id = (r ->> 'id')::uuid;
  assert b.user_id = sam and b.booked_email = 'sam@fixture.invalid', 'an account''s booking is the account''s';
  assert (select name = 'Sam Student' and user_id = sam and email = 'sam@fixture.invalid' from public.clients where id = b.client_id),
    'with a client record of its own';

  -- the expert asks to approve each request
  update public.expert_profiles set confirm_mode = 'approval', call_place = 'link' where id = tutor;
  r := public.booking_request(t, tutor, chat, nine + interval '2 hours', null, 'Paul Pending', 'paul@fixture.invalid', '', null);
  assert r ->> 'status' = 'pending' and not (r ->> 'auto_confirm')::boolean, 'approval: a request waits';
  assert (public.booking_plan(t, (r ->> 'id')::uuid, tutor_user, 'approve') ->> 'step') = 'none', 'the expert may confirm it';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'approve', 'none');
  assert (select status = 'approved' and external_call_url = 'https://zoom.example/j/123456'
          from public.appointments where id = (r ->> 'id')::uuid), 'confirmed, on the expert''s own call link';
  update public.expert_profiles set confirm_mode = 'instant', call_place = 'room' where id = tutor;

  -- paid by card: payouts on in test mode
  perform public.payouts_link_account(t, tutor_user, 'acct_sched_b1', 'GI');
  perform public.payouts_set_active(t, 'acct_sched_b1', true);

  r := public.booking_request(t, tutor, lesson, nine + interval '1 day', null, 'Petra Paid', 'petra@fixture.invalid', '', null);
  assert (r ->> 'paid')::boolean and r ->> 'status' = 'pending' and (r ->> 'auto_confirm')::boolean, 'a card booking waits for the card';
  assert (r ->> 'price_cents')::int = 2000 and (r ->> 'service_fee_cents')::int = 62 and (r ->> 'charged_cents')::int = 2062,
    'the lesson type''s price plus the service fee';
  assert (r ->> 'expert_cents')::int = 1750, 'the usual percentage';
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_sched_1');
  p := public.booking_confirm_target(t, 'cs_sched_1');
  assert (p ->> 'id') = (r ->> 'id') and (p ->> 'auto_confirm')::boolean and (p ->> 'expert_user_id')::uuid = tutor_user,
    'a finished checkout names the booking to confirm';
  assert public.booking_confirm_target(t, 'cs_unknown') is null, 'an unknown checkout names none';
  assert jsonb_array_length(public.bookings_to_confirm(t)) = 0, 'nothing to confirm before the card is held';
  assert public.booking_payment_authorized(t, 'cs_sched_1', 'pi_sched_1', now() + interval '6 days') = 'held', 'the card is held';
  assert (public.bookings_to_confirm(t) -> 0 ->> 'id') = (r ->> 'id') and (public.bookings_to_confirm(t) -> 0 ->> 'expert_user_id')::uuid = tutor_user,
    'a held card that was not charged is found again';
  assert (public.booking_plan(t, (r ->> 'id')::uuid, tutor_user, 'approve') ->> 'step') = 'capture', 'and charged in the expert''s name';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'approve', 'capture');
  assert (select status = 'approved' and payment_status = 'captured' and payout_status = 'due'
          from public.appointments where id = (r ->> 'id')::uuid), 'confirmed and paid';
  assert jsonb_array_length(public.bookings_to_confirm(t)) = 0, 'and then it is done';

  -- the client cancels in time: the price comes back, the service fee does not
  p := public.booking_plan_guest(t, r ->> 'token', 'cancel');
  assert p ->> 'step' = 'refund' and (p ->> 'refund_cents')::int = 2000, format('a client''s refund is the price: %s', p);
  perform public.booking_apply_guest(t, r ->> 'token', 'cancel', 'refund');
  assert (select status = 'cancelled' and payment_status = 'refunded' and refunded_cents = 2000 and payout_status = 'none' and cancelled_by = 'client'
          from public.appointments where id = (r ->> 'id')::uuid), 'refunded, less the service fee';

  -- the expert cancels: everything comes back
  r := public.booking_request(t, tutor, lesson, nine + interval '1 day', null, 'Petra Paid', 'petra@fixture.invalid', '', null);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_sched_2');
  perform public.booking_payment_authorized(t, 'cs_sched_2', 'pi_sched_2', now() + interval '6 days');
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'approve', 'capture');
  p := public.booking_plan(t, (r ->> 'id')::uuid, tutor_user, 'cancel');
  assert p ->> 'step' = 'refund' and (p ->> 'refund_cents')::int = 2062, 'the expert''s refund is everything';
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'cancel', 'refund');
  assert (select refunded_cents = 2062 and cancelled_by = 'expert' from public.appointments where id = (r ->> 'id')::uuid),
    'all of it';

  -- too late to cancel for free: the lesson is still paid for
  insert into public.availability_overrides (expert_id, day, start_minute, end_minute)
  values (tutor, (soon at time zone 'Europe/Berlin')::date, 0, 1440);
  r := public.booking_request(t, tutor, lesson, soon, null, 'Lars Late', 'lars@fixture.invalid', '', null);
  perform public.booking_attach_checkout(t, (r ->> 'id')::uuid, 'cs_sched_3');
  perform public.booking_payment_authorized(t, 'cs_sched_3', 'pi_sched_3', now() + interval '6 days');
  perform public.booking_apply(t, (r ->> 'id')::uuid, tutor_user, 'approve', 'capture');
  p := public.booking_plan_guest(t, r ->> 'token', 'cancel');
  assert p ->> 'step' = 'keep' and p ->> 'refund_cents' is null, 'a late cancellation keeps the payment';
  perform public.booking_apply_guest(t, r ->> 'token', 'cancel', 'keep');
  assert (select status = 'cancelled' and payment_status = 'captured' and payout_status = 'due' and refunded_cents is null
          from public.appointments where id = (r ->> 'id')::uuid), 'and the expert is still paid';

  -- paid directly: nothing is charged here, the price is noted
  update public.services set is_active = true where id = cheap;
  r := public.booking_request(t, tutor, cheap, nine + interval '2 days', null, 'Dina Direct', 'dina@fixture.invalid', '', null);
  assert not (r ->> 'paid')::boolean and r ->> 'status' = 'approved' and (r ->> 'direct_price_cents')::int = 150,
    'a lesson paid for directly is confirmed with no card';
  assert (select price_cents = 0 and payment_status = 'none' and direct_price_cents = 150 and direct_paid_at is null
          from public.appointments where id = (r ->> 'id')::uuid), 'and carries the price that was shown';
  insert into t_ids (k, v) values ('direct', (r ->> 'id')::uuid);

  -- a trial is for a first booking
  r := public.booking_request(t, tutor, trial, nine + interval '3 days', null, 'Nora New', 'nora@fixture.invalid', '', null);
  assert (r ->> 'trial')::boolean and (select is_trial from public.appointments where id = (r ->> 'id')::uuid), 'a newcomer books the trial';
  begin
    perform public.booking_request(t, tutor, trial, nine + interval '4 days', null, 'Nora New', 'nora@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a second trial';
  exception when check_violation then null;
  end;
  begin
    perform public.booking_request(t, tutor, trial, nine + interval '4 days', sam, null, null, '', null);
    raise exception 'TEST FAILED: a trial for someone who has booked before';
  exception when check_violation then null;
  end;
  update public.expert_profiles set subscription_type = 'free' where id = tutor;
  begin
    perform public.booking_request(t, tutor, trial, nine + interval '4 days', null, 'Nina Next', 'nina@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a trial without Pro';
  exception when unique_violation then null;
  end;

  -- limits: ten upcoming bookings for one client
  for i in 1..10 loop
    perform public.booking_request(t, tutor, chat, nine + make_interval(days => 5 + i), olga, null, null, '', null);
  end loop;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '16 days', olga, null, null, '', null);
    raise exception 'TEST FAILED: an eleventh upcoming booking';
  exception when program_limit_exceeded then null;
  end;

  -- limits: unanswered requests from guests
  update public.expert_profiles set confirm_mode = 'approval' where id = tutor;
  for i in 1..6 loop
    perform public.booking_request(t, tutor, chat, nine + make_interval(days => 20 + i), null, 'Guest ' || i, 'g' || i || '@fixture.invalid', '', null);
  end loop;
  begin
    perform public.booking_request(t, tutor, chat, nine + interval '27 days', null, 'Guest 7', 'g7@fixture.invalid', '', null);
    raise exception 'TEST FAILED: a seventh unanswered guest request within the hour';
  exception when program_limit_exceeded then null;
  end;
  -- an account is not held back by them
  perform public.booking_request(t, tutor, chat, nine + interval '27 days', sam, null, null, '', null);
  update public.appointments set status = 'declined'
  where expert_id = tutor and status = 'pending' and scheduled_at >= nine + interval '20 days';
  update public.expert_profiles set confirm_mode = 'instant' where id = tutor;

  -- two more guests, for the account tests below
  r := public.booking_request(t, tutor, chat, nine + interval '30 days', null, 'Lena', 'Later@fixture.invalid', '', null);
  insert into t_ids (k, v, t) values ('later', (r ->> 'id')::uuid, r ->> 'token');
  r := public.booking_request(t, tutor, chat, nine + interval '31 days', null, 'Una', 'unconfirmed@fixture.invalid', '', null);
  insert into t_ids (k, v, t) values ('una', (r ->> 'id')::uuid, r ->> 'token');
  r := public.booking_request(t, tutor, chat, nine + interval '32 days', null, 'Petra Paid', 'petra@fixture.invalid', '', null);
  insert into t_ids (k, v, t) values ('petra', (r ->> 'id')::uuid, r ->> 'token');
  insert into t_ids (k, v) values ('gina_client', gina_client);
end $$;

-- ---- a guest gets an account ------------------------------------------------------------
-- What follows comes from browsers, not from the server. (On the site each is a request, and a transaction, of its own.)
select set_config('wisely.server_call', '', true);
set local role authenticated;

-- a confirmed address brings its bookings along
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a4","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.appointments) = 0, 'before: none of the guest''s bookings are the account''s';
  assert public.claim_client_records() = 1, 'the booking made under this address is taken over';
  assert (select user_id = '00000000-0000-4000-8000-0000000000a4' from public.appointments where id = (select v from t_ids where k = 'later')),
    'and is the account''s now';
  assert public.claim_client_records() = 0, 'once';
end $$;

-- an unconfirmed address brings nothing; the secret link does
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}', true);
do $$
begin
  assert public.claim_client_records() = 0, 'an unconfirmed address proves nothing';
  assert public.booking_claim((select t from t_ids where k = 'una')) = (select v from t_ids where k = 'una'), 'the link does';
  assert (select count(*) from public.appointments) = 1, 'the booking is theirs';
  begin
    perform public.booking_claim(repeat('f', 64));
    raise exception 'TEST FAILED: a made-up link was claimed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- nobody takes a booking that has an account
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.booking_claim((select t from t_ids where k = 'una'));
    raise exception 'TEST FAILED: a claimed booking was claimed again';
  exception when insufficient_privilege then null;
  end;
  -- an account that already has a record with this expert: the booking joins it
  assert public.booking_claim((select t from t_ids where k = 'petra')) = (select v from t_ids where k = 'petra'), 'claimed by the link';

  -- a review needs the booking to be one's own
  begin
    perform public.review_submit((select v from t_ids where k = 'direct'), 5, 'Not mine');
    raise exception 'TEST FAILED: a review of a guest''s booking';
  exception when insufficient_privilege then null;
  end;

  -- what a client cannot do to their own booking
  begin
    update public.appointments set direct_paid_at = now() where id = (select v from t_ids where k = 'petra');
    raise exception 'TEST FAILED: a client marked a lesson as paid';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.appointments set external_call_url = 'https://evil.example/room' where id = (select v from t_ids where k = 'petra');
    raise exception 'TEST FAILED: a client moved the call';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.clients) = 0, 'a client reads no client records, not even their own';
end $$;

-- the expert and their own page
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
do $$
declare
  tutor uuid := (select v from t_ids where k = 'tutor');
  gina uuid := (select v from t_ids where k = 'gina_client');
begin
  begin
    perform public.booking_claim((select t from t_ids where k = 'una'));
    raise exception 'TEST FAILED: an expert claimed a booking with themselves';
  exception when insufficient_privilege then null;
  end;

  assert (select count(*) from public.clients where expert_id = tutor) >= 8, 'the expert reads their clients';
  update public.clients set notes = 'Prefers mornings', name = 'Gina G.' where id = gina;
  assert (select notes = 'Prefers mornings' and name = 'Gina G.' from public.clients where id = gina), 'and keeps notes on them';
  begin
    update public.clients set user_id = '00000000-0000-4000-8000-0000000000a2' where id = gina;
    raise exception 'TEST FAILED: an expert set whose account a client is';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.clients set email = 'not an address' where id = gina;
    raise exception 'TEST FAILED: a client address that is not one';
  exception when check_violation then null;
  end;
  insert into public.clients (expert_id, name, email) values (tutor, 'Added By Hand', ' Hand@Fixture.invalid ');
  assert exists (select 1 from public.clients where expert_id = tutor and email = 'hand@fixture.invalid'), 'a client added by hand';
  begin
    insert into public.clients (expert_id, name) values ((select v from t_ids where k = 'tutor2'), 'Poached');
    raise exception 'TEST FAILED: a client added to another expert';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.clients where id = gina;
    raise exception 'TEST FAILED: a client with bookings was removed';
  exception when foreign_key_violation then null;
  end;

  -- the expert marks a directly paid lesson as paid, and may move a call
  update public.appointments set direct_paid_at = now(), external_call_url = 'https://meet.example/abc-defg'
  where id = (select v from t_ids where k = 'direct');
  assert (select direct_paid_at is not null and external_call_url = 'https://meet.example/abc-defg'
          from public.appointments where id = (select v from t_ids where k = 'direct')), 'paid directly, held elsewhere';
end $$;

-- another expert sees none of it
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.clients) = 0, 'clients are their expert''s only';
  assert (select count(*) from public.expert_private) = 0, 'so are private settings';
  update public.clients set notes = 'Stolen' where true;
  update public.services set price_cents = 0 where expert_id = (select v from t_ids where k = 'tutor');
end $$;
reset role;

do $$
begin
  assert not exists (select 1 from public.clients where notes = 'Stolen'), 'and changes none of it';
  -- the booking Olga claimed by its link joined the record she already had with this expert
  assert (
    select a.user_id = '00000000-0000-4000-8000-0000000000a2' and a.client_id = (
      select c.id from public.clients c
      where c.user_id = '00000000-0000-4000-8000-0000000000a2' and c.expert_id = (select v from t_ids where k = 'tutor')
    )
    from public.appointments a where a.id = (select v from t_ids where k = 'petra')
  ), 'a claimed booking moves to the record the account has';
  -- and the link proved that one booking only: the others made under the same address stay unowned
  assert (
    select count(*) = 2 and bool_and(a.user_id is null)
    from public.appointments a
    where a.booked_email = 'petra@fixture.invalid' and a.id <> (select v from t_ids where k = 'petra')
  ), 'a link takes its own booking and no other';
  assert (
    select a.user_id = '00000000-0000-4000-8000-0000000000a3' and c.user_id = a.user_id and c.name = 'Una Unconfirmed'
    from public.appointments a join public.clients c on c.id = a.client_id
    where a.id = (select v from t_ids where k = 'una')
  ), 'a booking claimed by its link sits on the account''s own record';
  assert not exists (select 1 from public.clients where email = 'unconfirmed@fixture.invalid'), 'and the empty record the guest left is gone';
  assert (select price_cents from public.services where id = (select v from t_ids where k = 'lesson')) = 2000, 'nor the lesson types';
end $$;

-- ---- the old way still works while the old pages are live -----------------------------------
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  sam constant uuid := '00000000-0000-4000-8000-0000000000a1';
  tutor2 uuid := (select v from t_ids where k = 'tutor2');
  slot uuid;
  r jsonb;
begin
  update public.expert_profiles set hourly_rate = 30 where id = tutor2;
  insert into public.availability_slots (expert_id, start_time, end_time)
  values (tutor2, now() + interval '2 days', now() + interval '2 days 1 hour')
  returning id into slot;

  r := public.booking_create(t, sam, tutor2, slot, 'The old way', null);
  assert (select client_id is not null and ends_at = scheduled_at + interval '1 hour' and user_id = sam
          from public.appointments where id = (r ->> 'id')::uuid), 'a booking made the old way gets a client and an end';
  assert (select count(*) from public.clients where expert_id = tutor2 and user_id = sam) = 1, 'one record per person';
end $$;

-- ---- accounts can still be removed ------------------------------------------------------------
do $$
begin
  -- a client's account: their bookings go with it, the expert keeps the record
  delete from auth.users where id = '00000000-0000-4000-8000-0000000000a2';
  assert not exists (select 1 from public.appointments where user_id = '00000000-0000-4000-8000-0000000000a2'), 'bookings of a removed account';
  -- an expert's account: the page, its hours, lesson types, clients and bookings
  delete from auth.users where id = '00000000-0000-4000-8000-0000000000b1';
  assert not exists (select 1 from public.clients where expert_id = (select v from t_ids where k = 'tutor')), 'clients of a removed expert';
  assert not exists (select 1 from public.appointments where expert_id = (select v from t_ids where k = 'tutor')), 'and their bookings';
  assert (select count(*) from private.booking_tokens t join public.appointments a on a.id = t.appointment_id) =
         (select count(*) from private.booking_tokens), 'no link outlives its booking';
end $$;
