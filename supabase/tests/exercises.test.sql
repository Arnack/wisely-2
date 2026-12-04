-- The exercise library: only an expert on Pro writes, only the owner reads,
-- nobody writes the table directly, and an expert whose Pro has ended keeps
-- what they have.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pia@fixture.invalid', now(), '{"full_name":"Pia Pro","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fred@fixture.invalid', now(), '{"full_name":"Fred Free","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olga@fixture.invalid', now(), '{"full_name":"Olga Other","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cleo@fixture.invalid', now(), '{"full_name":"Cleo Client","role":"user"}');

-- Pro is set by a live subscription; here, by hand.
update public.expert_profiles set subscription_type = 'premium'
where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a3');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

-- ---- an expert on Pro builds a library ------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
declare
  made uuid;
  kept integer;
begin
  -- One of each kind.
  made := public.exercise_save(null, 'choice', 'Past or perfect', 'Choose.', 'Unit 1', 'She [went/has gone] home.', false, '', '',
    '[{"text":["She "," home."],"gaps":[{"ok":["went"],"no":["has gone"]}]}]');
  insert into t_ids values ('choice', made);
  made := public.exercise_save(null, 'gaps', 'Spelling', '', 'Unit 1', 'My [colour|color].', false, '', '',
    '[{"text":["My ","."],"gaps":[{"ok":["colour","color"],"no":[]}]}]');
  insert into t_ids values ('gaps', made);
  made := public.exercise_save(null, 'bank', 'Warm-up', '', 'Unit 1', 'The [language] is [soft/hard].', false, 'A text to read first.', 'https://youtu.be/dQw4w9WgXcQ',
    '[{"text":["The "," is ","."],"gaps":[{"ok":["language"],"no":[]},{"ok":["soft"],"no":["hard"]}]}]');
  insert into t_ids values ('bank', made);
  perform public.exercise_save(null, 'pairs', 'Food', '', '', 'apple = manzana', false, '', '',
    '[{"left":"apple","right":"manzana"},{"left":"bread","right":"pan"}]');
  perform public.exercise_save(null, 'order', 'Word order', '', '', 'to be or not', false, '', '',
    '[{"parts":["to","be","or","not"]}]');
  perform public.exercise_save(null, 'groups', 'Tenses', '', '', 'A: x', false, '', '',
    '[{"name":"Simple","members":["usually"]},{"name":"Continuous","members":["now"]}]');
  assert (select count(*) from public.exercises) = 6, 'each kind saves, and the owner reads them';
  assert (select count(*) from public.exercises_to_run()) = 6, 'and gets them, with the answers, to show in a call';
  assert (select string_agg(r.title, ', ') from public.exercises_to_run() r where r.lesson = 'Unit 1') = 'Past or perfect, Spelling, Warm-up',
    'in the order of the lesson';

  -- New ones go to the end of their lesson.
  assert (select array_agg(position order by position) from public.exercises where lesson = 'Unit 1') = array[0, 1, 2],
    'a lesson keeps its exercises in the order they were added';

  -- Saved again, it changes; moved to another lesson, it goes to that one's end.
  made := (select v from t_ids where k = 'gaps');
  perform public.exercise_save(made, 'gaps', 'Spelling, British', '', '', 'My [colour].', false, '', '',
    '[{"text":["My ","."],"gaps":[{"ok":["colour"],"no":[]}]}]');
  assert (select title || '/' || lesson || '/' || position from public.exercises where id = made) = 'Spelling, British//3',
    'an edit is kept, and a move to another lesson lands at its end';

  -- Put in another order.
  perform public.exercise_order(array[(select v from t_ids where k = 'bank'), (select v from t_ids where k = 'choice')]);
  assert (select position from public.exercises where id = (select v from t_ids where k = 'bank')) = 0
    and (select position from public.exercises where id = (select v from t_ids where k = 'choice')) = 1, 'the order given is the order kept';

  -- What is not an exercise is refused.
  begin
    perform public.exercise_save(null, 'choice', 'No wrong option', '', '', 'x', false, '', '',
      '[{"text":["She "," home."],"gaps":[{"ok":["went"],"no":[]}]}]');
    raise exception 'TEST FAILED: a choice with nothing wrong to pick was saved';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.exercise_save(null, 'pairs', 'One pair', '', '', 'x', false, '', '', '[{"left":"a","right":"b"}]');
    raise exception 'TEST FAILED: a single pair was saved';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.exercise_save(null, 'gaps', 'Junk', '', '', 'x', false, '', '', '{"not":"a list"}');
    raise exception 'TEST FAILED: junk was saved as items';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.exercise_save(null, 'gaps', 'Wrong shape', '', '', 'x', false, '', '', '[{"text":["a"],"gaps":[{"ok":["b"],"no":[]}]}]');
    raise exception 'TEST FAILED: text and gaps that do not fit were saved';
  exception when invalid_parameter_value then null;
  end;
  -- Size is counted in bytes: this Cyrillic text is under 10,000 characters and over 10,000 bytes.
  begin
    perform public.exercise_save(null, 'order', 'Too large', '', '', 'x', false, '', '',
      (select jsonb_agg(jsonb_build_object('parts', jsonb_build_array(repeat('д', 150), repeat('я', 150)))) from generate_series(1, 20)));
    raise exception 'TEST FAILED: an exercise over the size limit was saved';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.exercise_save(null, 'gaps', '   ', '', '', 'x', false, '', '', '[{"text":["My ","."],"gaps":[{"ok":["a"],"no":[]}]}]');
    raise exception 'TEST FAILED: an exercise with no title was saved';
  exception when check_violation then null;
  end;
  begin
    perform public.exercise_save(null, 'gaps', 'Plain link', '', '', 'x', false, '', 'http://example.com/a.mp3', '[{"text":["My ","."],"gaps":[{"ok":["a"],"no":[]}]}]');
    raise exception 'TEST FAILED: a link that is not https was saved';
  exception when check_violation then null;
  end;

  -- The table itself takes no writes.
  begin
    insert into public.exercises (expert_id, kind, title, source, items)
    values ((select id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), 'pairs', 'Direct', 'x', '[]');
    raise exception 'TEST FAILED: the table was written to directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.exercises set title = 'Direct';
    raise exception 'TEST FAILED: the table was changed directly';
  exception when insufficient_privilege then null;
  end;

  -- The library holds two hundred.
  for n in 7..200 loop
    perform public.exercise_save(null, 'pairs', 'Filler ' || n, '', 'Filler', 'a = b', false, '', '',
      '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
  end loop;
  begin
    perform public.exercise_save(null, 'pairs', 'One too many', '', '', 'a = b', false, '', '', '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
    raise exception 'TEST FAILED: a 201st exercise was saved';
  exception when program_limit_exceeded then null;
  end;
  -- A full library can still be edited.
  perform public.exercise_save((select v from t_ids where k = 'choice'), 'choice', 'Past or perfect, again', '', 'Unit 1', 'She [went/has gone] home.', false, '', '',
    '[{"text":["She "," home."],"gaps":[{"ok":["went"],"no":["has gone"]}]}]');
  get diagnostics kept = row_count;
end $$;

-- ---- an expert who is not on Pro -------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.exercises) = 0, 'another expert''s library is not theirs to read';
  begin
    perform public.exercise_save(null, 'pairs', 'Mine', '', '', 'a = b', false, '', '', '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
    raise exception 'TEST FAILED: an expert without Pro saved an exercise';
  exception when sqlstate 'PRO01' then null;
  end;
  begin
    perform count(*) from public.exercises_to_run();
    raise exception 'TEST FAILED: an expert without Pro got exercises to show in a call';
  exception when sqlstate 'PRO01' then null;
  end;
end $$;

-- ---- another expert on Pro: neither reads nor writes someone else's --------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}', true);
do $$
declare
  theirs constant uuid := (select v from t_ids where k = 'choice');
  gone integer;
begin
  assert (select count(*) from public.exercises) = 0, 'a Pro expert reads only their own';
  assert (select count(*) from public.exercises_to_run()) = 0, 'and has only their own to show';
  begin
    perform public.exercise_save(theirs, 'pairs', 'Taken over', '', '', 'a = b', false, '', '', '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
    raise exception 'TEST FAILED: another expert wrote over an exercise';
  exception when insufficient_privilege then null;
  end;
  -- Putting someone else's in order moves nothing; deleting them removes nothing.
  perform public.exercise_order(array[theirs]);
  delete from public.exercises where id = theirs;
  get diagnostics gone = row_count;
  assert gone = 0, 'someone else''s exercise cannot be deleted';
end $$;

-- ---- a client, and a visitor -----------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a4","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.exercises) = 0, 'a client reads no exercises';
  begin
    perform public.exercise_save(null, 'pairs', 'Mine', '', '', 'a = b', false, '', '', '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
    raise exception 'TEST FAILED: someone who is not an expert saved an exercise';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.exercises_to_run();
    raise exception 'TEST FAILED: someone who is not an expert got exercises to show';
  exception when insufficient_privilege then null;
  end;
end $$;

set local role anon;
do $$
begin
  begin
    perform count(*) from public.exercises;
    raise exception 'TEST FAILED: a visitor read the exercises';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.exercise_save(null, 'pairs', 'Mine', '', '', 'a = b', false, '', '', '[{"left":"a","right":"b"},{"left":"c","right":"d"}]');
    raise exception 'TEST FAILED: a visitor saved an exercise';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.exercises_to_run();
    raise exception 'TEST FAILED: a visitor got exercises to show';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---- Pro ends: the library stays, and can only shrink ----------------------------
select position as choice_position from public.exercises where id = (select v from t_ids where k = 'choice') \gset
update public.expert_profiles set subscription_type = 'free' where user_id = '00000000-0000-4000-8000-0000000000a1';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
declare
  gone integer;
begin
  assert (select count(*) from public.exercises) = 200, 'the library is still there to read';
  assert (select title from public.exercises where id = (select v from t_ids where k = 'choice')) = 'Past or perfect, again',
    'and the last edit before Pro ended was kept';
  begin
    perform public.exercise_save((select v from t_ids where k = 'choice'), 'choice', 'After Pro', '', '', 'She [went/has gone] home.', false, '', '',
      '[{"text":["She "," home."],"gaps":[{"ok":["went"],"no":["has gone"]}]}]');
    raise exception 'TEST FAILED: an exercise was edited after Pro ended';
  exception when sqlstate 'PRO01' then null;
  end;
  begin
    perform public.exercise_order(array[(select v from t_ids where k = 'choice')]);
    raise exception 'TEST FAILED: exercises were reordered after Pro ended';
  exception when sqlstate 'PRO01' then null;
  end;
  begin
    perform count(*) from public.exercises_to_run();
    raise exception 'TEST FAILED: exercises were handed out for a call after Pro ended';
  exception when sqlstate 'PRO01' then null;
  end;
  delete from public.exercises where id = (select v from t_ids where k = 'pairs');
  delete from public.exercises where id = (select v from t_ids where k = 'choice');
  get diagnostics gone = row_count;
  assert gone = 1, 'an exercise can still be deleted';
end $$;
reset role;
