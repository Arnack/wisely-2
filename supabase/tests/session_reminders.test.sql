-- Reminders: which are due, that each is claimed once, and who may claim.
--
-- Run with supabase/tests/run.sh. The secrets are fixtures.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex')),
  ('billing:live', encode(sha256(convert_to('fixture-live-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000f7', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rita@fixture.invalid', now(), '{"full_name":"Rita Tutor","role":"expert"}');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

-- Eight sessions, each for someone else, at the starts that matter.
set local role anon;
do $$
declare
  added jsonb;
  item record;
begin
  for item in
    select * from (values
      ('day',        interval '23 hours'),
      ('not-yet',    interval '27 hours'),
      ('hour',       interval '55 minutes'),
      ('too-late',   interval '5 minutes'),
      ('just-made',  interval '22 hours'),
      ('cancelled',  interval '21 hours'),
      ('made-today', interval '21 minutes'),
      ('both',       interval '20 hours')
    ) as v (name, ahead)
  loop
    added := public.session_add('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000f7', null,
      'Client ' || item.name, item.name || '@fixture.invalid', null, null, 'Lesson', 15, array[now() + item.ahead], 0, null, null);
    insert into t_ids (k, v) values (item.name, (added -> 'added' -> 0 ->> 'id')::uuid);
  end loop;
  assert (select count(*) from t_ids where v is not null) = 8, 'all eight sessions went into the schedule';
end $$;
reset role;

-- All but two have been in the schedule for days.
update public.appointments set created_at = now() - interval '3 days'
where id in (select v from t_ids where k not in ('just-made', 'made-today'));
update public.appointments set created_at = now() - interval '1 hour' where id = (select v from t_ids where k = 'just-made');
update public.appointments set created_at = now() - interval '2 hours' where id = (select v from t_ids where k = 'made-today');
update public.appointments set status = 'cancelled' where id = (select v from t_ids where k = 'cancelled');

set local role anon;
do $$
declare
  got jsonb;
  kinds text;
begin
  -- A wrong secret is turned away; a test machine claims nothing.
  begin
    perform public.reminders_claim('not-the-secret-not-the-secret-not-the');
    raise exception 'TEST FAILED: a wrong secret was taken';
  exception when insufficient_privilege then null;
  end;
  got := public.reminders_claim('fixture-test-secret-0123456789abcdef0123');
  assert got = '[]'::jsonb, 'development claims no reminders';

  -- The live site: three sessions are due.
  got := public.reminders_claim('fixture-live-secret-0123456789abcdef0123');
  select string_agg(label, ', ' order by label) into kinds
  from (
    select (select k from t_ids where v = (item ->> 'id')::uuid) || ':' || (item ->> 'kind') as label
    from jsonb_array_elements(got) item
  ) named;
  assert kinds = 'both:day, day:day, hour:hour', format('due now: %s', kinds);

  -- Asked again, nothing: each goes once.
  got := public.reminders_claim('fixture-live-secret-0123456789abcdef0123');
  assert got = '[]'::jsonb, 'a second ask claims nothing';
end $$;
reset role;

-- Time passes for "both": it is now 38 minutes away. And "day" is cancelled before its hour.
update public.appointments set scheduled_at = now() + interval '38 minutes', ends_at = now() + interval '53 minutes', created_at = now() - interval '3 days'
where id = (select v from t_ids where k = 'both');
update public.appointments set scheduled_at = now() + interval '40 minutes', status = 'cancelled'
where id = (select v from t_ids where k = 'day');

set local role anon;
do $$
declare
  got jsonb := public.reminders_claim('fixture-live-secret-0123456789abcdef0123');
begin
  assert jsonb_array_length(got) = 1 and got -> 0 ->> 'kind' = 'hour'
    and (got -> 0 ->> 'id')::uuid = (select v from t_ids where k = 'both'),
    format('the hour reminder follows the day one, and a cancelled session gets none: %s', got);

  -- A visitor cannot read the book of what was sent.
  begin
    perform count(*) from public.session_reminders;
    raise exception 'TEST FAILED: a visitor read the reminders';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
