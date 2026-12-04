-- Homework from exercises: who may give it, that the student's side goes
-- through the server only, three tries and no more, and who reads the results.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tara@fixture.invalid', now(), '{"full_name":"Tara Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'omar@fixture.invalid', now(), '{"full_name":"Omar Other","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sam@fixture.invalid', now(), '{"full_name":"Sam Student","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000c4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nell@fixture.invalid', now(), '{"full_name":"Nell Nosy","role":"user"}');

update public.expert_profiles set subscription_type = 'premium'
where user_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;

-- Tara adds two sessions: one for a guest, one for Sam, who has an account.
set local role anon;
do $$
declare
  added jsonb;
begin
  added := public.session_add('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000c1', null,
    'Gus Guest', 'gus@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '1 day'], 0, null, null);
  insert into t_ids (k, v, t) values ('guest', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
  added := public.session_add('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000c1', null,
    'Sam Student', 'sam@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '2 days'], 0, null, null);
  insert into t_ids (k, v, t) values ('sams', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
end $$;
reset role;
update public.appointments set user_id = '00000000-0000-4000-8000-0000000000c3' where id = (select v from t_ids where k = 'sams');

-- ---- Tara writes exercises and gives them ---------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
declare
  guest constant uuid := (select v from t_ids where k = 'guest');
  sams constant uuid := (select v from t_ids where k = 'sams');
  one uuid;
  two uuid;
  added integer;
begin
  one := public.exercise_save(null, 'gaps', 'Spelling', 'Fill in.', '', 'My [colour].', false, '', '',
    '[{"text":["My ","."],"gaps":[{"ok":["colour"],"no":[]}]}]');
  two := public.exercise_save(null, 'pairs', 'Food', '', '', 'a = b', false, '', '',
    '[{"left":"apple","right":"manzana"},{"left":"bread","right":"pan"}]');
  insert into t_ids (k, v) values ('one', one), ('two', two);

  added := public.homework_assign(guest, array[one, two]);
  assert added = 2, 'two exercises are given';
  added := public.homework_assign(guest, array[one]);
  assert added = 0, 'one already given to the session is passed over';
  added := public.homework_assign(sams, array[one]);
  assert added = 1, 'the same exercise can go to another session';
  assert (select count(*) from public.homework) = 3, 'the expert reads what she gave';
  assert (select array_agg(position order by position) from public.homework where appointment_id = guest) = array[0, 1], 'in the order given';

  -- What was given is a copy: the library's own can change or go.
  perform public.exercise_save(one, 'gaps', 'Spelling, changed', '', '', 'My [color].', false, '', '',
    '[{"text":["My ","."],"gaps":[{"ok":["color"],"no":[]}]}]');
  delete from public.exercises where id = two;
  assert (select title from public.homework where appointment_id = guest and position = 0) = 'Spelling', 'a later edit does not reach homework given';
  assert (select count(*) from public.homework where appointment_id = guest) = 2, 'removing from the library leaves homework where it is';
  assert (select exercise_id from public.homework where appointment_id = guest and position = 1) is null, 'and only forgets where it came from';

  -- Nothing but the function writes.
  begin
    insert into public.homework (appointment_id, expert_id, kind, title, items)
    values (guest, (select id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000c1'), 'pairs', 'Direct', '[]');
    raise exception 'TEST FAILED: homework was written directly';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.homework_attempts (homework_id, n, answers, marks, score, total)
    values ((select id from public.homework limit 1), 1, '[]', '[]', 1, 1);
    raise exception 'TEST FAILED: the expert wrote a try herself';
  exception when insufficient_privilege then null;
  end;

  -- More than ten for one session is refused, whole.
  for n in 1..9 loop
    insert into t_ids (k, v) values ('fill' || n, public.exercise_save(null, 'pairs', 'Filler ' || n, '', '', 'a = b', false, '', '',
      '[{"left":"a","right":"b"},{"left":"c","right":"d"}]'));
  end loop;
  begin
    perform public.homework_assign(guest, (select array_agg(v) from t_ids where k like 'fill%'));
    raise exception 'TEST FAILED: an eleventh exercise was given to one session';
  exception when program_limit_exceeded then null;
  end;
  assert (select count(*) from public.homework where appointment_id = guest) = 2, 'and nothing of the refused lot is kept';

  begin
    perform public.homework_assign(guest, array[]::uuid[]);
    raise exception 'TEST FAILED: nothing at all was given';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- ---- another expert, even on Pro, gives nothing to her sessions and reads nothing --
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
do $$
declare
  gone integer;
begin
  begin
    perform public.homework_assign((select v from t_ids where k = 'guest'), array[(select v from t_ids where k = 'one')]);
    raise exception 'TEST FAILED: another expert gave homework to a session not theirs';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.homework) = 0, 'another expert reads no homework of hers';
  delete from public.homework;
  get diagnostics gone = row_count;
  assert gone = 0, 'and removes none';
end $$;

-- ---- the student, signed in, gets nothing from the tables --------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.homework) = 0, 'the student cannot read the rows that hold the answers';
  assert (select count(*) from public.homework_attempts) = 0, 'nor the tries';
  begin
    perform public.homework_assign((select v from t_ids where k = 'sams'), array[(select v from t_ids where k = 'one')]);
    raise exception 'TEST FAILED: a student gave homework';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---- the server, for the student ---------------------------------------------------
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  guest_token constant text := (select t from t_ids where k = 'guest');
  sams constant uuid := (select v from t_ids where k = 'sams');
  sam constant uuid := '00000000-0000-4000-8000-0000000000c3';
  nell constant uuid := '00000000-0000-4000-8000-0000000000c4';
  got jsonb;
  hw uuid;
  sams_hw uuid;
  n integer;
begin
  -- The tables themselves are closed to a visitor.
  begin
    perform count(*) from public.homework;
    raise exception 'TEST FAILED: a visitor read homework';
  exception when insufficient_privilege then null;
  end;

  -- No secret, nothing.
  begin
    perform public.homework_for_booking('not-the-secret-not-the-secret-not-the', guest_token, null, null);
    raise exception 'TEST FAILED: homework was read with a wrong secret';
  exception when insufficient_privilege then null;
  end;

  -- By the booking's link.
  got := public.homework_for_booking(secret, guest_token, null, null);
  assert jsonb_array_length(got) = 2, 'the link opens that session''s homework';
  assert got -> 0 ->> 'title' = 'Spelling' and got -> 0 -> 'attempts' = '[]'::jsonb, 'as it was given, with no tries yet';
  hw := (got -> 0 ->> 'id')::uuid;

  -- By the account that booked, and only that account.
  got := public.homework_for_booking(secret, null, sams, sam);
  assert jsonb_array_length(got) = 1, 'the account that booked opens its homework';
  sams_hw := (got -> 0 ->> 'id')::uuid;
  assert public.homework_for_booking(secret, null, sams, nell) is null, 'another account does not';
  assert public.homework_for_booking(secret, 'f00d', null, null) is null, 'a link that is no booking''s opens nothing';
  assert public.homework_for_booking(secret, null, null, null) is null, 'and neither does nothing at all';

  -- A try is recorded for the right session only.
  begin
    perform public.homework_submit(secret, guest_token, null, null, sams_hw, '["x"]', '["wrong"]', 0, 1);
    raise exception 'TEST FAILED: a try was recorded on another session''s homework';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.homework_submit(secret, null, sams, nell, sams_hw, '["x"]', '["wrong"]', 0, 1);
    raise exception 'TEST FAILED: another account recorded a try';
  exception when insufficient_privilege then null;
  end;

  -- Three tries, and no fourth.
  n := public.homework_submit(secret, guest_token, null, null, hw, '["color"]', '["wrong"]', 0, 1);
  assert n = 1, 'the first try';
  n := public.homework_submit(secret, guest_token, null, null, hw, '["coler"]', '["wrong"]', 0, 1);
  n := public.homework_submit(secret, guest_token, null, null, hw, '["colur"]', '["wrong"]', 0, 1);
  assert n = 3, 'the third try';
  begin
    perform public.homework_submit(secret, guest_token, null, null, hw, '["colour"]', '["right"]', 1, 1);
    raise exception 'TEST FAILED: a fourth try was recorded';
  exception when sqlstate 'LIM03' then null;
  end;

  -- All right at once: no second try.
  n := public.homework_submit(secret, null, sams, sam, sams_hw, '["colour"]', '["right"]', 1, 1);
  begin
    perform public.homework_submit(secret, null, sams, sam, sams_hw, '["colour"]', '["right"]', 1, 1);
    raise exception 'TEST FAILED: a try was recorded after a perfect one';
  exception when sqlstate 'LIM03' then null;
  end;

  got := public.homework_for_booking(secret, guest_token, null, null);
  assert jsonb_array_length(got -> 0 -> 'attempts') = 3 and got -> 0 -> 'attempts' -> 0 ->> 'n' = '1', 'the tries come back in order';

  -- What the account's list of bookings is told.
  got := public.homework_counts(secret, sam);
  assert got = jsonb_build_array(jsonb_build_object('appointment_id', sams, 'total', 1, 'done', 1)), 'one given, one finished';
  assert public.homework_counts(secret, nell) = '[]'::jsonb, 'nothing for an account with no homework';
end $$;
reset role;

-- ---- the expert reads the results; and when Pro ends ------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.homework_attempts) = 4, 'the expert reads every try at her homework';
  assert (select score from public.homework_attempts t join public.homework h on h.id = t.homework_id
          where h.appointment_id = (select v from t_ids where k = 'sams') and t.n = 1) = 1, 'with its score';
end $$;
reset role;
update public.expert_profiles set subscription_type = 'free' where user_id = '00000000-0000-4000-8000-0000000000c1';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
declare
  gone integer;
begin
  begin
    perform public.homework_assign((select v from t_ids where k = 'sams'), array[(select v from t_ids where k = 'fill1')]);
    raise exception 'TEST FAILED: homework was given after Pro ended';
  exception when sqlstate 'PRO01' then null;
  end;
  assert (select count(*) from public.homework) = 3, 'homework given before is still hers to read';
  delete from public.homework where appointment_id = (select v from t_ids where k = 'sams');
  get diagnostics gone = row_count;
  assert gone = 1, 'and to take back';
end $$;
reset role;

-- The student's side still works without the expert's Pro.
set local role anon;
do $$
begin
  assert jsonb_array_length(public.homework_for_booking('fixture-test-secret-0123456789abcdef0123', (select t from t_ids where k = 'guest'), null, null)) = 2,
    'homework already given stays open to the student';
end $$;
reset role;
