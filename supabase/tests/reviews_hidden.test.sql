-- Hiding reviews from the public pages: a switch on one's own profile that
-- only counts while on Pro.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@fixture.invalid', '{"full_name":"Client One","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x1@fixture.invalid', '{"full_name":"Expert One","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x2@fixture.invalid', '{"full_name":"Expert Two","role":"expert"}');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

insert into t_ids
select 'x1', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d1'
union all select 'x2', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d2';

-- One session with expert one that took place, and its review.
with made as (
  insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status)
  values ('00000000-0000-4000-8000-0000000000c1', (select v from t_ids where k = 'x1'), 'done', now() - interval '3 days', 60, 'completed', 0, 'none')
  returning id
)
insert into t_ids select 'done', id from made;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$ begin
  perform public.review_submit((select v from t_ids where k = 'done'), 4, 'Clear and patient.');
end $$;

-- ---- a visitor, before anything is hidden ---------------------------------------
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 1, 'a visitor reads the review';
end $$;

-- ---- expert two cannot hide expert one's reviews -------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d2","role":"authenticated"}', true);
do $$
declare
  changed integer;
begin
  update public.expert_profiles set reviews_hidden = true where id = (select v from t_ids where k = 'x1');
  get diagnostics changed = row_count;
  assert changed = 0, 'nobody sets the switch on another person''s profile';
end $$;

-- ---- expert one, not on Pro: the switch is theirs to set, and changes nothing ---
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$
declare
  changed integer;
begin
  update public.expert_profiles set reviews_hidden = true where id = (select v from t_ids where k = 'x1');
  get diagnostics changed = row_count;
  assert changed = 1, 'the expert sets the switch on their own profile';
end $$;

set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 1,
    'without Pro the reviews stay on show';
end $$;

-- ---- on Pro: nothing is given out ----------------------------------------------
reset role;
update public.expert_profiles set subscription_type = 'premium' where id = (select v from t_ids where k = 'x1');

set local role anon;
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 0,
    'on Pro, hidden reviews are not given to visitors';
end $$;

-- A signed-in visitor gets nothing either; the expert still reads their own from the table.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d2","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 0, 'nor to someone signed in';
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.reviews r where r.expert_id = (select v from t_ids where k = 'x1')) = 1,
    'the expert still reads what was written about them';
end $$;

-- ---- the plan lapses: they are on show again, the switch untouched --------------
reset role;
update public.expert_profiles set subscription_type = 'free' where id = (select v from t_ids where k = 'x1');
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 1, 'a lapsed plan shows them again';
  assert (select reviews_hidden from public.expert_profiles where id = (select v from t_ids where k = 'x1')), 'and the choice is kept for when Pro is back';
end $$;

-- ---- back on Pro, switched off: shown -------------------------------------------
reset role;
update public.expert_profiles set subscription_type = 'premium', reviews_hidden = false where id = (select v from t_ids where k = 'x1');
set local role anon;
do $$ begin
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 10)) = 1, 'on Pro with the switch off they show';
end $$;
reset role;
