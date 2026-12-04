-- Sessions an expert adds themselves: one or a weekly series, for a client they
-- have or a new one, never through a card; what is left out and why; and that
-- they do not count against what the client may book by link.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@fixture.invalid', now(), '{"full_name":"Ada Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ben@fixture.invalid', now(), '{"full_name":"Ben Coach","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kim@fixture.invalid', now(), '{"full_name":"Kim Client","role":"user"}');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids (k, v)
select 'ada', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000c1'
union all select 'ben', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000c2';

-- Ada's page: open 09:00 to 12:00 every day in Berlin, bookable from now for a year, one lesson type paid directly.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
declare
  ada uuid := (select v from t_ids where k = 'ada');
begin
  perform public.hours_save('Europe/Berlin', '[
    {"weekday":1,"start":540,"end":720},{"weekday":2,"start":540,"end":720},{"weekday":3,"start":540,"end":720},
    {"weekday":4,"start":540,"end":720},{"weekday":5,"start":540,"end":720},{"weekday":6,"start":540,"end":720},
    {"weekday":7,"start":540,"end":720}
  ]');
  update public.expert_profiles set min_notice_minutes = 0, horizon_days = 365 where id = ada;
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, pay_online)
  values (ada, 'lesson', 'Lesson', 50, 2000, false), (ada, 'chat', 'Conversation', 30, 0, false);
  insert into public.clients (expert_id, name, email) values (ada, 'Marta', 'marta@fixture.invalid');
end $$;

-- Ben has a client and a lesson type of his own, for the checks on whose is whose.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
do $$
declare
  ben uuid := (select v from t_ids where k = 'ben');
begin
  insert into public.services (expert_id, slug, name, duration_minutes, price_cents, pay_online)
  values (ben, 'session', 'Session', 60, 0, false);
  insert into public.clients (expert_id, name) values (ben, 'Someone of Ben''s');
end $$;

reset role;
insert into t_ids (k, v)
select 'lesson', id from public.services where slug = 'lesson' and expert_id = (select v from t_ids where k = 'ada')
union all select 'chat', id from public.services where slug = 'chat' and expert_id = (select v from t_ids where k = 'ada')
union all select 'bens-session', id from public.services where expert_id = (select v from t_ids where k = 'ben')
union all select 'marta', id from public.clients where email = 'marta@fixture.invalid'
union all select 'bens-client', id from public.clients where expert_id = (select v from t_ids where k = 'ben');

-- The server calls these, with no one signed in and the secret.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  ada_user constant uuid := '00000000-0000-4000-8000-0000000000c1';
  ben_user constant uuid := '00000000-0000-4000-8000-0000000000c2';
  kim_user constant uuid := '00000000-0000-4000-8000-0000000000d1';
  ada uuid := (select v from t_ids where k = 'ada');
  lesson uuid := (select v from t_ids where k = 'lesson');
  chat uuid := (select v from t_ids where k = 'chat');
  marta uuid := (select v from t_ids where k = 'marta');
  -- Eight in the evening in Berlin, thirty days on: outside Ada's hours.
  evening timestamptz := ((current_date + 30)::text || ' 20:00')::timestamp at time zone 'Europe/Berlin';
  r jsonb;
  made uuid;
  starts timestamptz[];
  nine timestamptz;
begin
  -- ---- who may ----------------------------------------------------------------
  begin
    perform public.session_add('wrong-secret-0123456789abcdef0123456789', ada_user, marta, null, null, null, lesson, null, null, array[evening], null, null, null);
    raise exception 'TEST FAILED: a wrong secret';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.session_add(t, kim_user, marta, null, null, null, lesson, null, null, array[evening], null, null, null);
    raise exception 'TEST FAILED: someone with no booking page';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.session_add(t, ben_user, marta, null, null, null, null, 'Poached', 60, array[evening], null, null, null);
    raise exception 'TEST FAILED: another expert''s client';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, (select v from t_ids where k = 'bens-session'), null, null, array[evening], null, null, null);
    raise exception 'TEST FAILED: another expert''s lesson type';
  exception when check_violation then null;
  end;

  -- ---- one session of a lesson type, for a client she has -----------------------
  r := public.session_add(t, ada_user, marta, null, null, null, lesson, null, null, array[evening], null, null, ' Bring the essay ');
  assert jsonb_array_length(r -> 'added') = 1 and jsonb_array_length(r -> 'skipped') = 0, format('one added: %s', r);
  assert (r ->> 'minutes')::integer = 50, 'the length is the lesson type''s';
  assert length(r -> 'added' -> 0 ->> 'token') = 64, 'it has a secret link';
  made := (r -> 'added' -> 0 ->> 'id')::uuid;
  reset role;
  perform 1 from public.appointments a
  where a.id = made and a.status = 'approved' and a.added_by_expert and a.auto_confirm
    and a.client_id = marta and a.user_id is null and a.service_id = lesson and a.title = 'Lesson'
    and a.payment_status = 'none' and a.price_cents = 0 and a.direct_price_cents = 2000
    and a.description = 'Bring the essay' and a.booked_email = 'marta@fixture.invalid'
    and a.ends_at = evening + interval '50 minutes' and a.external_call_url is null;
  assert found, 'confirmed at once, outside her hours, owed directly at the lesson type''s price';
  assert exists (select 1 from private.booking_tokens k where k.appointment_id = made and k.token = r -> 'added' -> 0 ->> 'token'),
    'the link is kept';
  set local role anon;

  -- The link opens the booking for the client.
  assert (public.booking_by_token(t, r -> 'added' -> 0 ->> 'token') ->> 'id')::uuid = made, 'the client''s link works';

  -- ---- the same time again is left out, not an error ----------------------------
  r := public.session_add(t, ada_user, marta, null, null, null, chat, null, null, array[evening + interval '20 minutes'], null, null, null);
  assert jsonb_array_length(r -> 'added') = 0 and r -> 'skipped' -> 0 ->> 'reason' = 'taken', format('a clash is left out: %s', r);

  -- ---- a one-off, for someone new, no charge, on a link of its own ---------------
  r := public.session_add(t, ada_user, null, ' Noor New ', 'Noor@Fixture.invalid', '@noor', null, 'Mock interview', 45,
    array[evening + interval '2 hours'], 0, 'https://meet.example.com/abc-defg', null);
  assert jsonb_array_length(r -> 'added') = 1, format('a one-off: %s', r);
  reset role;
  perform 1 from public.appointments a
  join public.clients c on c.id = a.client_id
  where a.id = (r -> 'added' -> 0 ->> 'id')::uuid and c.name = 'Noor New' and c.email = 'noor@fixture.invalid' and c.contact = '@noor'
    and c.expert_id = ada and a.service_id is null and a.title = 'Mock interview' and a.duration_minutes = 45
    and a.direct_price_cents is null and a.external_call_url = 'https://meet.example.com/abc-defg';
  assert found, 'a new client is made, and the session is free and held on the link given';
  set local role anon;

  -- The same address again uses the record that is there.
  r := public.session_add(t, ada_user, null, 'Noor Again', 'noor@fixture.invalid', null, chat, null, null, array[evening + interval '1 day'], null, null, null);
  reset role;
  assert (select count(*) from public.clients c where c.expert_id = ada and c.email = 'noor@fixture.invalid') = 1, 'one record to an address';
  assert (select name from public.clients c where c.expert_id = ada and c.email = 'noor@fixture.invalid') = 'Noor New', 'and its name stays';
  set local role anon;

  -- ---- what is refused --------------------------------------------------------------
  begin
    perform public.session_add(t, ada_user, null, '', null, null, chat, null, null, array[evening + interval '2 days'], null, null, null);
    raise exception 'TEST FAILED: a new client with no name';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, null, 'Me', 'ADA@fixture.invalid', null, chat, null, null, array[evening + interval '2 days'], null, null, null);
    raise exception 'TEST FAILED: the expert as her own client';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, null, '', 60, array[evening + interval '2 days'], null, null, null);
    raise exception 'TEST FAILED: a one-off with no name';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, null, 'Odd length', 47, array[evening + interval '2 days'], null, null, null);
    raise exception 'TEST FAILED: a length off the five minutes';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, lesson, null, null, array[evening + interval '2 days'], 100001, null, null);
    raise exception 'TEST FAILED: a price over the limit';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, lesson, null, null, array[evening + interval '2 days'], null, 'http://not-secure.example.com/x', null);
    raise exception 'TEST FAILED: a call link that is not https';
  exception when check_violation then null;
  end;
  begin
    perform public.session_add(t, ada_user, marta, null, null, null, lesson, null, null, array[]::timestamptz[], null, null, null);
    raise exception 'TEST FAILED: no times at all';
  exception when check_violation then null;
  end;

  -- A time gone by is left out.
  r := public.session_add(t, ada_user, marta, null, null, null, chat, null, null, array[now() - interval '1 hour'], null, null, null);
  assert jsonb_array_length(r -> 'added') = 0 and r -> 'skipped' -> 0 ->> 'reason' = 'past', 'not in the past';

  -- ---- a weekly series: a closed day and a clash are left out, the rest are added -----
  reset role;
  insert into public.availability_overrides (expert_id, day, start_minute, end_minute)
  values (ada, current_date + 54, null, null);
  set local role anon;

  -- Four weeks at 14:00 from day 40: the third falls on the closed day. The first is taken by a session at the same hour.
  starts := array[
    ((current_date + 40)::text || ' 14:00')::timestamp at time zone 'Europe/Berlin',
    ((current_date + 47)::text || ' 14:00')::timestamp at time zone 'Europe/Berlin',
    ((current_date + 54)::text || ' 14:00')::timestamp at time zone 'Europe/Berlin',
    ((current_date + 61)::text || ' 14:00')::timestamp at time zone 'Europe/Berlin'
  ];
  perform public.session_add(t, ada_user, null, 'Early Bird', null, null, chat, null, null, array[starts[1] + interval '10 minutes'], null, null, null);

  r := public.session_times_check(t, ada_user, starts, 50);
  assert (select array_agg(x ->> 'state' order by ord) from jsonb_array_elements(r) with ordinality as e(x, ord))
    = array['taken', 'free', 'day-off', 'free'], format('the form is told what will happen: %s', r);

  r := public.session_add(t, ada_user, marta, null, null, null, lesson, null, null, starts, 1500, null, null);
  assert jsonb_array_length(r -> 'added') = 2, format('two of four are added: %s', r);
  assert (select array_agg(x ->> 'reason' order by ord) from jsonb_array_elements(r -> 'skipped') with ordinality as e(x, ord))
    = array['taken', 'day-off'], format('and two are left out, with the reason: %s', r);
  reset role;
  assert (select count(*) from public.appointments a where a.client_id = marta and a.direct_price_cents = 1500 and a.added_by_expert) = 2,
    'the price given is what each one costs';
  set local role anon;

  -- One session alone may go on a closed day: she chose it.
  r := public.session_add(t, ada_user, marta, null, null, null, chat, null, null, array[starts[3]], null, null, null);
  assert jsonb_array_length(r -> 'added') = 1, format('a single session on a day off: %s', r);

  -- ---- what she adds does not use up what the client may book ------------------------
  -- Ten more for Marta, one a day in the evening: twelve and more upcoming, all added by Ada.
  select array_agg(((current_date + 70 + g)::text || ' 19:00')::timestamp at time zone 'Europe/Berlin') into starts
  from generate_series(1, 10) as g;
  r := public.session_add(t, ada_user, marta, null, null, null, chat, null, null, starts, null, null, null);
  assert jsonb_array_length(r -> 'added') = 10, format('a term of ten: %s', r);

  nine := ((current_date + 20)::text || ' 09:00')::timestamp at time zone 'Europe/Berlin';
  r := public.booking_request(t, ada, chat, nine, null, 'Marta', 'marta@fixture.invalid', '', null);
  assert r ->> 'status' = 'approved', format('Marta still books by link: %s', r);
  reset role;
  assert (select count(*) from public.appointments a where a.client_id = marta and a.status = 'approved' and a.scheduled_at > now()) > 10,
    'with more than ten ahead of her';
  assert not (select added_by_expert from public.appointments a where a.id = (r ->> 'id')::uuid), 'her own booking is marked as hers';

  -- A time Ada filled is no longer offered on her page.
  assert not exists (
    select 1 from public.open_times(ada, chat, (evening at time zone 'Europe/Berlin')::date, 1) where starts_at = evening
  ), 'an added session takes its time';
  set local role anon;

  -- ---- the tokens stay out of reach -------------------------------------------------
  begin
    perform 1 from private.booking_tokens;
    raise exception 'TEST FAILED: a visitor read the links';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Ada sees what she added among her bookings; Ben sees none of it.
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.appointments where added_by_expert) >= 15, 'the expert reads her added sessions';
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.appointments where added_by_expert) = 0, 'another expert reads none of them';
end $$;
reset role;
