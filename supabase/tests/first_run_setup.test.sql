-- The first run, as the browser of a brand-new expert does it: what they do and
-- their link, a first session type, hours from a preset. After that the page
-- must have times to book.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nora@fixture.invalid', now(), '{"full_name":"Nora New","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'omar@fixture.invalid', now(), '{"full_name":"Omar Other","role":"expert"}');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to authenticated;
insert into t_ids (k, v)
select 'nora', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000f1'
union all select 'omar', id from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000f2';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","role":"authenticated"}', true);

do $$
declare
  nora constant uuid := (select v from t_ids where k = 'nora');
  omar constant uuid := (select v from t_ids where k = 'omar');
  lesson uuid;
  monday date := (date_trunc('week', now() + interval '7 days'))::date;
begin
  -- A new page: nothing set up, and the headline every page starts with.
  assert (select title from public.expert_profiles where id = nora) = 'Expert', 'a new page starts with the placeholder headline';
  assert (select count(*) from public.services where expert_id = nora) = 0, 'a new page has no session types';
  assert (select count(*) from public.availability_rules where expert_id = nora) = 0, 'a new page has no hours';

  -- Step 1: what they do, a headline, the link they asked for.
  update public.expert_profiles set field = 'coaching', handle = 'nora-coach', title = 'Career coaching' where id = nora;
  assert (select field || ' ' || handle || ' ' || title from public.expert_profiles where id = nora) = 'coaching nora-coach Career coaching',
    'the first step is saved';

  -- Left blank, the headline is not sent (the database would take an empty one), and the page keeps the one it has.
  update public.expert_profiles set field = 'tutoring', handle = 'nora-new' where id = nora;
  assert (select title from public.expert_profiles where id = nora) = 'Career coaching', 'a headline not sent is kept';

  -- A word the site keeps, and a link someone has.
  begin
    update public.expert_profiles set handle = 'tutor' where id = nora;
    raise exception 'TEST FAILED: a reserved link was taken';
  exception when check_violation then
    assert sqlerrm like '%handle%', 'the refusal names the handle, which is how the page tells it from other refusals';
  end;
  begin
    update public.expert_profiles set handle = (select handle from public.expert_profiles where id = omar) where id = nora;
    raise exception 'TEST FAILED: a link someone has was taken';
  exception when unique_violation then null;
  end;

  -- Step 2: a first session type, paid directly.
  insert into public.services (expert_id, slug, name, description, duration_minutes, price_cents, pay_online, newcomers_only, is_active, position)
  values (nora, 'lesson', 'Lesson', '', 50, 2000, false, false, true, 0)
  returning id into lesson;

  begin
    insert into public.services (expert_id, slug, name, description, duration_minutes, price_cents, pay_online, newcomers_only, is_active, position)
    values (nora, 'long', repeat('x', 61), '', 50, 2000, false, false, true, 1);
    raise exception 'TEST FAILED: a name of 61 characters was saved';
  exception when check_violation then null;
  end;

  -- Nobody adds a session type to someone else's page.
  begin
    insert into public.services (expert_id, slug, name, description, duration_minutes, price_cents, pay_online, newcomers_only, is_active, position)
    values (omar, 'lesson', 'Lesson', '', 50, 2000, false, false, true, 0);
    raise exception 'TEST FAILED: a session type was added to another page';
  exception when insufficient_privilege or check_violation then null;
  end;

  -- Step 3: "Weekdays, daytime" in the browser's time zone.
  perform public.hours_save('Asia/Bangkok', '[
    {"weekday":1,"start":540,"end":1020},{"weekday":2,"start":540,"end":1020},{"weekday":3,"start":540,"end":1020},
    {"weekday":4,"start":540,"end":1020},{"weekday":5,"start":540,"end":1020}
  ]');
  assert (select timezone from public.expert_profiles where id = nora) = 'Asia/Bangkok', 'the preset sets the time zone';
  assert (select count(*) from public.availability_rules where expert_id = nora) = 5, 'the preset is five weekdays';

  -- The page is live: next Monday has times to book.
  assert (select count(*) from public.open_times(nora, lesson, monday, 1)) > 0, 'after the first run the page has open times';
end $$;

reset role;
