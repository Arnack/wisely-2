-- The language noted for a booking: set and read by the server only.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lena@fixture.invalid', now(), '{"full_name":"Lena Tutor","role":"expert"}');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;

set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  added jsonb;
  booking uuid;
  link text;
begin
  added := public.session_add(secret, '00000000-0000-4000-8000-0000000000d1', null,
    'Gus Guest', 'gus@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '1 day'], 0, null, null);
  booking := (added -> 'added' -> 0 ->> 'id')::uuid;
  link := added -> 'added' -> 0 ->> 'token';
  insert into t_ids values ('b', booking, link);

  assert public.booking_locale_get(secret, booking) is null, 'nothing is noted for a new booking';

  -- By the booking's id, then by its link; the later one is the one kept.
  perform public.booking_locale_set(secret, booking, null, 'ru');
  assert public.booking_locale_get(secret, booking) = 'ru', 'the language is noted by id';
  perform public.booking_locale_set(secret, null, link, 'zh-Hans');
  assert public.booking_locale_get(secret, booking) = 'zh-Hans', 'and by the link, replacing the one before';
  perform public.booking_locale_set(secret, null, link, 'zh-Hans');

  -- A booking that is not there, or a link that is nobody's: nothing happens.
  perform public.booking_locale_set(secret, '00000000-0000-4000-8000-00000000dead', null, 'ru');
  perform public.booking_locale_set(secret, null, 'f00d', 'ru');
  perform public.booking_locale_set(secret, null, null, 'ru');

  -- What is not a language tag is refused.
  begin
    perform public.booking_locale_set(secret, booking, null, 'Russian; drop table');
    raise exception 'TEST FAILED: something that is not a language was noted';
  exception when invalid_parameter_value then null;
  end;

  -- No secret, nothing.
  begin
    perform public.booking_locale_set('not-the-secret-not-the-secret-not-the', booking, null, 'ru');
    raise exception 'TEST FAILED: a language was noted with a wrong secret';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.booking_locale_get('not-the-secret-not-the-secret-not-the', booking);
    raise exception 'TEST FAILED: a language was read with a wrong secret';
  exception when insufficient_privilege then null;
  end;

  -- The table itself is closed.
  begin
    perform count(*) from public.booking_locales;
    raise exception 'TEST FAILED: a visitor read the table';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$
begin
  begin
    perform count(*) from public.booking_locales;
    raise exception 'TEST FAILED: a signed-in person read the table';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- One row for the booking, and it goes with the booking.
do $$
begin
  assert (select count(*) from public.booking_locales) = 1, 'one language for a booking';
  delete from public.appointments where id = (select v from t_ids where k = 'b');
  assert (select count(*) from public.booking_locales) = 0, 'removed with the booking';
end $$;
