-- An expert's field, the languages on a tutor's profile, the introduction video,
-- and the public fee schedule.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tutor@fixture.invalid', '{"full_name":"Field Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'other@fixture.invalid', '{"full_name":"Other Expert","role":"expert"}');

do $$
begin
  assert (select field from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000d1') = 'languages',
    'a new expert starts as a language tutor';
  assert (select teaches = '{}' and speaks = '[]'::jsonb and video_id is null
          from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000d1'),
    'with nothing filled in';
end $$;

-- ---- the tutor edits their own profile -----------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);

update public.expert_profiles
set field = 'languages',
    teaches = '{English,Spanish}',
    speaks = '[{"language":"English","level":"native"},{"language":"Spanish","level":"c1"}]',
    video_host = 'youtube',
    video_id = 'dQw4w9WgXcQ'
where user_id = '00000000-0000-4000-8000-0000000000d1';

do $$
declare
  bad text[] := array[
    $q$update public.expert_profiles set field = 'cooking' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set teaches = '{English,english}' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set teaches = '{" "}' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set teaches = '{a,b,c,d,e,f,g,h,i}' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set speaks = '[{"language":"English","level":"fluent"}]' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set speaks = '[{"language":"English","level":"c1","extra":"x"}]' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set speaks = '{"language":"English","level":"c1"}' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set speaks = '[{"language":"English","level":"c1"},{"language":"ENGLISH","level":"a1"}]' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set video_id = 'javascript:x' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set video_host = 'vimeo' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set speaks = '[{"name":"English","level":"c1"}]' where user_id = '00000000-0000-4000-8000-0000000000d1'$q$,
    $q$update public.expert_profiles set video_host = null where user_id = '00000000-0000-4000-8000-0000000000d1'$q$
  ];
  statement text;
begin
  assert (select teaches = '{English,Spanish}' and speaks -> 1 ->> 'level' = 'c1' and video_id = 'dQw4w9WgXcQ'
          from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000d1'),
    'the tutor saves languages and a video';

  foreach statement in array bad loop
    begin
      execute statement;
      raise exception 'TEST FAILED: accepted %', statement;
    exception when check_violation then null;
    end;
  end loop;

  -- a vimeo id is digits
  update public.expert_profiles set video_host = 'vimeo', video_id = '76979871'
  where user_id = '00000000-0000-4000-8000-0000000000d1';

  -- someone else's profile stays as it is
  update public.expert_profiles set field = 'it' where user_id = '00000000-0000-4000-8000-0000000000d2';
  reset role;
  assert (select field from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000d2') = 'languages',
    'nobody edits another expert''s field';
end $$;

-- ---- a visitor ------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  s jsonb := public.fee_schedule();
begin
  assert (select teaches = '{English,Spanish}' and video_host = 'vimeo' and jsonb_array_length(speaks) = 2
          from public.expert_profiles e
          join public.users u on u.id = e.user_id
          where u.full_name = 'Field Tutor'),
    'a visitor reads the languages and the video';

  assert (s ->> 'base_bps')::int = 1250 and (s ->> 'floor_bps')::int = 1000, 'the schedule is public';
  assert (s ->> 'service_fee_cents')::int = 62 and (s ->> 'min_price_cents')::int = 300, 'with the service fee and minimum';
  assert (s ->> 'payout_fee_min_cents')::int > 0
     and (s ->> 'payout_fee_max_cents')::int >= (s ->> 'payout_fee_min_cents')::int, 'and the payout cost range';

  begin
    perform private.fee_schedule();
    raise exception 'TEST FAILED: a visitor called a private function';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.expert_profiles set field = 'it';
    raise exception 'TEST FAILED: a visitor edited a profile';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

-- The terms read the same schedule.
do $$
begin
  assert (private.expert_terms(
            (select id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000d1'), false
          ) ->> 'bps')::int = 1250, 'a new expert''s fee is the base';
end $$;
