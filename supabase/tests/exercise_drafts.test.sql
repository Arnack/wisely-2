-- AI drafts: the count per month, the wait between two, who may ask, and that
-- only the server (with its secret) takes a draft or gives one back.
--
-- Run with supabase/tests/run.sh. The secrets are fixtures.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex')),
  ('billing:live', encode(sha256(convert_to('fixture-live-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dora@fixture.invalid', now(), '{"full_name":"Dora Pro","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'finn@fixture.invalid', now(), '{"full_name":"Finn Free","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cara@fixture.invalid', now(), '{"full_name":"Cara Client","role":"user"}');

update public.expert_profiles set subscription_type = 'premium' where user_id = '00000000-0000-4000-8000-0000000000b1';

-- The server calls with the public key: no signed-in user.
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  dora constant uuid := '00000000-0000-4000-8000-0000000000b1';
  left_now integer;
begin
  -- A wrong secret gets nothing.
  begin
    perform public.exercise_draft_claim('not-the-secret-not-the-secret-not-the', dora);
    raise exception 'TEST FAILED: a draft was taken with a wrong secret';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.exercise_draft_release('not-the-secret-not-the-secret-not-the', dora);
    raise exception 'TEST FAILED: a draft was given back with a wrong secret';
  exception when insufficient_privilege then null;
  end;

  -- Not on Pro, and not an expert at all.
  begin
    perform public.exercise_draft_claim(secret, '00000000-0000-4000-8000-0000000000b2');
    raise exception 'TEST FAILED: an expert without Pro took a draft';
  exception when sqlstate 'PRO01' then null;
  end;
  begin
    perform public.exercise_draft_claim(secret, '00000000-0000-4000-8000-0000000000b3');
    raise exception 'TEST FAILED: someone who is not an expert took a draft';
  exception when insufficient_privilege then null;
  end;

  -- The first of the month's hundred.
  left_now := public.exercise_draft_claim(secret, dora);
  assert left_now = 99, 'the first draft leaves ninety-nine';

  -- Not two within five seconds.
  begin
    perform public.exercise_draft_claim(secret, dora);
    raise exception 'TEST FAILED: two drafts were taken at once';
  exception when sqlstate 'LIM02' then null;
  end;

  -- A failed draft is given back, and the wait with it.
  perform public.exercise_draft_release(secret, dora);
  left_now := public.exercise_draft_claim(secret, dora);
  assert left_now = 99, 'a draft given back can be taken again, at once';

  -- Giving back never goes below nothing.
  perform public.exercise_draft_release(secret, dora);
  perform public.exercise_draft_release(secret, dora);
  left_now := public.exercise_draft_claim(secret, dora);
  assert left_now = 99, 'the count does not go below zero';
end $$;
reset role;

-- The other 99, with the wait between them taken out of the way.
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  dora constant uuid := '00000000-0000-4000-8000-0000000000b1';
  left_now integer;
begin
  for n in 2..100 loop
    update public.exercise_draft_usage set last_at = now() - interval '1 minute';
    left_now := public.exercise_draft_claim(secret, dora);
  end loop;
  assert left_now = 0, 'the hundredth leaves none';

  update public.exercise_draft_usage set last_at = now() - interval '1 minute';
  begin
    perform public.exercise_draft_claim(secret, dora);
    raise exception 'TEST FAILED: a 101st draft was taken';
  exception when sqlstate 'LIM01' then null;
  end;

  -- Last month's count is last month's.
  update public.exercise_draft_usage set month = (month - interval '1 month')::date;
  left_now := public.exercise_draft_claim(secret, dora);
  assert left_now = 99, 'a new month starts from a hundred';
end $$;

-- The expert reads their own count and cannot change it; nobody else reads it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.exercise_draft_usage) = 2, 'an expert sees their own months';
  begin
    update public.exercise_draft_usage set used = 0;
    raise exception 'TEST FAILED: an expert reset their own count';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.exercise_draft_usage;
    raise exception 'TEST FAILED: an expert deleted their own count';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.exercise_draft_usage) = 0, 'another expert sees nothing of it';
end $$;

set local role anon;
do $$
begin
  begin
    perform count(*) from public.exercise_draft_usage;
    raise exception 'TEST FAILED: a visitor read the draft counts';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
