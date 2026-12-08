-- Moving a booking: the times a client may move to (its own time left out), a
-- move by the booking's link and by its expert, what each may not do, the
-- reminders starting over, and cancelling as if early after the expert moved it.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mv-tutor@fixture.invalid', now(), '{"full_name":"Mia Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mv-other@fixture.invalid', now(), '{"full_name":"Otto Other","role":"user"}');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids (k, v)
select 'tutor', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000e1';
update public.expert_profiles
set is_available = true, min_notice_minutes = 0, buffer_minutes = 0, horizon_days = 60, confirm_mode = 'instant'
where id = (select v from t_ids where k = 'tutor');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
do $$
declare
  id_ uuid;
begin
  perform public.hours_save('Europe/Berlin', '[
    {"weekday":1,"start":540,"end":720},{"weekday":2,"start":540,"end":720},{"weekday":3,"start":540,"end":720},
    {"weekday":4,"start":540,"end":720},{"weekday":5,"start":540,"end":720},{"weekday":6,"start":540,"end":720},
    {"weekday":7,"start":540,"end":720}
  ]');
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
  values ((select v from t_ids where k = 'tutor'), 'lesson', 'Lesson', 60, 0)
  returning id into id_;
  insert into t_ids (k, v) values ('lesson', id_);
end $$;
reset role;

-- ---- booked as a guest, then moved by its link -----------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  s text := 'fixture-test-secret-0123456789abcdef0123';
  tutor uuid := (select v from t_ids where k = 'tutor');
  lesson uuid := (select v from t_ids where k = 'lesson');
  day date := current_date + 10;
  at9 timestamptz := (day + time '09:00') at time zone 'Europe/Berlin';
  at10 timestamptz := (day + time '10:00') at time zone 'Europe/Berlin';
  r jsonb;
  m jsonb;
  times text[];
begin
  r := public.booking_request(s, tutor, lesson, at9, null, 'Gina Guest', 'gina@fixture.invalid', '', null);
  insert into t_ids (k, v, t) values ('gina', (r ->> 'id')::uuid, r ->> 'token');
  assert r ->> 'status' = 'approved', 'a free lesson with an instant expert is confirmed';

  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.open_times(tutor, lesson, day, 1);
  assert times = array['10:00', '10:30', '11:00'], format('a new booking cannot overlap it: %s', times);

  select array_agg(to_char(starts_at at time zone 'Europe/Berlin', 'HH24:MI') order by starts_at) into times
  from public.move_times((r ->> 'id')::uuid, day, 1);
  assert times = array['09:00', '09:30', '10:00', '10:30', '11:00'], format('moving it, its own time is left out: %s', times);

  -- not to a time outside the hours, nor to the same time
  begin
    perform public.booking_move(s, null, r ->> 'token', null, (day + time '15:00') at time zone 'Europe/Berlin');
    raise exception 'TEST FAILED: the client moved outside the hours';
  exception when unique_violation then null;
  end;
  begin
    perform public.booking_move(s, null, r ->> 'token', null, at9);
    raise exception 'TEST FAILED: moved to the same time';
  exception when check_violation then null;
  end;
  -- not without the secret, nor by a link that is nobody's
  begin
    perform public.booking_move('wrong-secret-0123456789abcdef0123456789', null, r ->> 'token', null, at10);
    raise exception 'TEST FAILED: moved without the secret';
  exception when others then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
  end;
  begin
    perform public.booking_move(s, null, repeat('0', 64), null, at10);
    raise exception 'TEST FAILED: moved by a link that is nobody''s';
  exception when insufficient_privilege then null;
  end;

  m := public.booking_move(s, null, r ->> 'token', null, at10);
  assert m ->> 'role' = 'client', 'by its link: the client';
  assert (m ->> 'moved_from')::timestamptz = at9, 'it says where it was';
end $$;
reset role;

do $$
declare
  b public.appointments%rowtype;
  day date := current_date + 10;
  view_ jsonb;
begin
  select * into b from public.appointments where id = (select v from t_ids where k = 'gina');
  assert b.scheduled_at = (day + time '10:00') at time zone 'Europe/Berlin', 'moved';
  assert b.ends_at = b.scheduled_at + interval '60 minutes', 'its end follows';
  assert b.status = 'approved', 'still confirmed';
  assert b.moved_from = (day + time '09:00') at time zone 'Europe/Berlin' and b.moved_by = 'client' and b.moves = 1, 'who moved it from where';
  view_ := private.booking_view(b);
  assert view_ -> 'moved' ->> 'by' = 'client' and (view_ -> 'moved' ->> 'count')::integer = 1, 'the page is told';
  assert (select count(*) from public.open_times(b.expert_id, b.service_id, day, 1)
          where starts_at = (day + time '09:00') at time zone 'Europe/Berlin') = 1, 'the old time is open again';
  -- a reminder already claimed for it, to see it go
  insert into public.session_reminders (appointment_id, kind) values (b.id, 'day');
end $$;

-- ---- moved by its expert ------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  s text := 'fixture-test-secret-0123456789abcdef0123';
  tutor uuid := (select v from t_ids where k = 'tutor');
  lesson uuid := (select v from t_ids where k = 'lesson');
  gina uuid := (select v from t_ids where k = 'gina');
  day date := current_date + 11;
  r jsonb;
  m jsonb;
begin
  r := public.booking_request(s, tutor, lesson, (day + time '09:00') at time zone 'Europe/Berlin', null, 'Hal Guest', 'hal@fixture.invalid', '', null);
  insert into t_ids (k, v, t) values ('hal', (r ->> 'id')::uuid, r ->> 'token');

  -- not by someone else
  begin
    perform public.booking_move(s, gina, null, '00000000-0000-4000-8000-0000000000e2', (day + time '15:00') at time zone 'Europe/Berlin');
    raise exception 'TEST FAILED: someone else moved it';
  exception when insufficient_privilege then null;
  end;
  -- not onto another booking
  begin
    perform public.booking_move(s, gina, null, '00000000-0000-4000-8000-0000000000e1', (day + time '09:30') at time zone 'Europe/Berlin');
    raise exception 'TEST FAILED: moved onto another booking';
  exception when unique_violation then null;
  end;
  -- not into the past
  begin
    perform public.booking_move(s, gina, null, '00000000-0000-4000-8000-0000000000e1', now() - interval '1 day');
    raise exception 'TEST FAILED: moved into the past';
  exception when check_violation then null;
  end;

  -- anywhere free, hours or not
  m := public.booking_move(s, gina, null, '00000000-0000-4000-8000-0000000000e1', (day + time '15:00') at time zone 'Europe/Berlin');
  assert m ->> 'role' = 'expert', 'by the expert';
end $$;
reset role;

do $$
declare
  b public.appointments%rowtype;
begin
  select * into b from public.appointments where id = (select v from t_ids where k = 'gina');
  assert b.moved_by = 'expert' and b.moves = 2, 'moved twice, last by the expert';
  assert not exists (select 1 from public.session_reminders where appointment_id = b.id), 'reminders start over';

  -- Late, but the expert moved it last: as if early, for the client.
  b.scheduled_at := now() + interval '2 hours';
  b.payment_status := 'captured';
  b.payout_status := 'due';
  assert private.booking_decide_as(b, 'client', 'cancel', null) = 'refund', 'moved by the expert: refunded';
  b.package_id := gen_random_uuid();
  assert private.booking_decide_as(b, 'client', 'cancel', null) = 'credit', 'moved by the expert: the lesson goes back';
  b.package_id := null;
  b.moved_by := 'client';
  assert private.booking_decide_as(b, 'client', 'cancel', null) = 'keep', 'moved by the client: late is late';
  b.moved_by := null;
  assert private.booking_decide_as(b, 'client', 'cancel', null) = 'keep', 'never moved: late is late';
  b.scheduled_at := now() + interval '3 days';
  assert private.booking_decide_as(b, 'client', 'cancel', null) = 'refund', 'early is early';
end $$;

-- ---- what the client may not do ------------------------------------------------------------
-- Within a day of the start.
update public.appointments
set scheduled_at = now() + interval '20 hours'
where id = (select v from t_ids where k = 'hal');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  s text := 'fixture-test-secret-0123456789abcdef0123';
  hal_token text := (select t from t_ids where k = 'hal');
  later timestamptz := ((current_date + 12) + time '09:00') at time zone 'Europe/Berlin';
begin
  begin
    perform public.booking_move(s, null, hal_token, null, later);
    raise exception 'TEST FAILED: the client moved it within a day of the start';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- the expert still may
  perform public.booking_move(s, (select v from t_ids where k = 'hal'), null, '00000000-0000-4000-8000-0000000000e1', later);
end $$;
reset role;

-- A cancelled booking is not moved.
update public.appointments set status = 'cancelled', cancelled_by = 'client' where id = (select v from t_ids where k = 'hal');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  perform public.booking_move(
    'fixture-test-secret-0123456789abcdef0123', null, (select t from t_ids where k = 'hal'), null,
    ((current_date + 13) + time '09:00') at time zone 'Europe/Berlin'
  );
  raise exception 'TEST FAILED: a cancelled booking was moved';
exception when object_not_in_prerequisite_state then null;
end $$;
-- and has no times to move to
do $$
begin
  assert (select count(*) from public.move_times((select v from t_ids where k = 'hal'), current_date + 13, 1)) = 0,
    'no times for a cancelled booking';
end $$;
reset role;

-- Nobody signed in calls the shared part directly.
set local role anon;
do $$
begin
  perform private.open_starts(null::public.expert_profiles, 60, current_date, 1, null);
  raise exception 'TEST FAILED: a visitor called private.open_starts';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---- a lesson paid by card: the expert moves it only to a day or more away ----------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  r jsonb;
begin
  r := public.booking_request(
    'fixture-test-secret-0123456789abcdef0123', (select v from t_ids where k = 'tutor'), (select v from t_ids where k = 'lesson'),
    ((current_date + 14) + time '09:00') at time zone 'Europe/Berlin', null, 'Ivy Guest', 'ivy@fixture.invalid', '', null
  );
  insert into t_ids (k, v, t) values ('ivy', (r ->> 'id')::uuid, r ->> 'token');
end $$;
reset role;
update public.appointments set payment_status = 'captured' where id = (select v from t_ids where k = 'ivy');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  s text := 'fixture-test-secret-0123456789abcdef0123';
  ivy uuid := (select v from t_ids where k = 'ivy');
  tutor_user uuid := '00000000-0000-4000-8000-0000000000e1';
begin
  begin
    perform public.booking_move(s, ivy, null, tutor_user, now() + interval '3 hours');
    raise exception 'TEST FAILED: a paid lesson moved to within a day';
  exception when object_not_in_prerequisite_state then null;
  end;
  perform public.booking_move(s, ivy, null, tutor_user, ((current_date + 15) + time '15:00') at time zone 'Europe/Berlin');
end $$;
reset role;

do $$
begin
  assert (select moved_by from public.appointments where id = (select v from t_ids where k = 'ivy')) = 'expert',
    'a paid lesson moved a day or more away';
end $$;
