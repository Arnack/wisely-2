-- The public directory: what a visitor who is not signed in can and cannot read.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client@fixture.invalid', '{"full_name":"Private Client","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'expert@fixture.invalid', '{"full_name":"Public Expert","role":"expert"}');

update public.expert_profiles set title = 'Coach', hourly_rate = 90 where user_id = '00000000-0000-4000-8000-0000000000f1';

-- three times: one open and ahead, one ahead but booked, one open but past
insert into public.availability_slots (expert_id, start_time, end_time, is_booked)
select e.id, now() + s.starts, now() + s.starts + interval '1 hour', s.booked
from public.expert_profiles e
cross join (values (interval '2 days', false), (interval '3 days', true), (interval '-2 days', false)) as s(starts, booked)
where e.user_id = '00000000-0000-4000-8000-0000000000f1';

-- a free session that took place, and its review
with made as (
  insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status)
  select '00000000-0000-4000-8000-0000000000c1', e.id, 'Private topic', now() - interval '3 days', 60, 'completed'
  from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000f1'
  returning id, expert_id, user_id
)
insert into public.reviews (appointment_id, expert_id, user_id, rating, comment)
select id, expert_id, user_id, 5, 'Worth it.' from made;

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;
insert into t_ids select 'expert', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000f1';

-- ---- a visitor ------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  n int;
  expert uuid := (select v from t_ids where k = 'expert');
begin
  -- the directory, as the pages ask for it
  select count(*) into n
  from public.expert_profiles e
  join public.users u on u.id = e.user_id
  where e.id = expert and u.full_name = 'Public Expert' and e.title = 'Coach' and e.hourly_rate = 90;
  assert n = 1, 'a visitor reads an expert''s profile and name';
  assert (select rating = 5 and total_reviews = 1 from public.expert_profiles where id = expert), 'and the rating';

  -- names of experts only
  assert (select count(*) from public.users) = 1, 'a visitor sees experts, not clients';
  assert (select count(*) from public.users where full_name = 'Private Client') = 0, 'a client''s name is not readable';

  -- never an email address, however it is asked for
  begin
    perform email from public.users;
    raise exception 'TEST FAILED: a visitor read email addresses';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.users;
    raise exception 'TEST FAILED: a visitor read whole user rows';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.users where email like '%fixture%';
    raise exception 'TEST FAILED: a visitor searched by email address';
  exception when insufficient_privilege then null;
  end;
  begin
    perform role from public.users;
    raise exception 'TEST FAILED: a visitor read roles';
  exception when insufficient_privilege then null;
  end;

  -- open times ahead, and only those
  assert (select count(*) from public.availability_slots) = 1, 'a visitor sees only times that are open and ahead';
  assert (select count(*) from public.availability_slots where is_booked or start_time <= now()) = 0, 'no booked or past times';

  -- reviews, without names
  assert (select count(*) from public.reviews_for_expert(expert)) = 1, 'a visitor reads reviews through the function';
  begin
    perform 1 from public.reviews;
    raise exception 'TEST FAILED: a visitor read the reviews table';
  exception when insufficient_privilege then null;
  end;

  -- nothing private
  begin
    perform 1 from public.appointments;
    raise exception 'TEST FAILED: a visitor read bookings';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.payout_accounts;
    raise exception 'TEST FAILED: a visitor read payout accounts';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.payout_batches;
    raise exception 'TEST FAILED: a visitor read payouts';
  exception when insufficient_privilege then null;
  end;

  -- and nothing can be written
  begin
    update public.expert_profiles set hourly_rate = 1;
    raise exception 'TEST FAILED: a visitor changed a profile';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.users set full_name = 'Defaced';
    raise exception 'TEST FAILED: a visitor changed a name';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.availability_slots (expert_id, start_time, end_time) values (expert, now() + interval '9 days', now() + interval '9 days 1 hour');
    raise exception 'TEST FAILED: a visitor added a time';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.availability_slots;
    raise exception 'TEST FAILED: a visitor removed times';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.review_submit(gen_random_uuid(), 5, null);
    raise exception 'TEST FAILED: a visitor left a review';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---- signed-in people see what they saw before -------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.availability_slots) = 3, 'a signed-in person still sees every time';
  assert (select count(*) from public.users where role = 'expert') = 1, 'and the experts';
end $$;
reset role;

do $$ begin
  assert (select full_name = 'Public Expert' from public.users where id = '00000000-0000-4000-8000-0000000000f1'), 'nothing was changed';
  assert (select hourly_rate = 90 from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000f1'), 'the profile is as it was';
end $$;
