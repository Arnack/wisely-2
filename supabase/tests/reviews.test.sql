-- Reviews: who may leave one, what it does to the rating, and who can read it.
--
-- Run with supabase/tests/run.sh. The secret below is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@fixture.invalid', '{"full_name":"Client One","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c2@fixture.invalid', '{"full_name":"Client Two","role":"user"}'),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x1@fixture.invalid', '{"full_name":"Expert One","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'x2@fixture.invalid', '{"full_name":"Expert Two","role":"expert"}');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant all on t_ids to anon, authenticated;

insert into t_ids
select 'x1', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d1'
union all select 'x2', e.id from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d2';

-- Sessions with expert one, made directly:
--   done     completed, free                     by client one
--   ended    confirmed, ended an hour ago, free  by client one
--   ahead    confirmed, tomorrow                 by client one
--   asked    still a request                     by client one
--   dropped  cancelled                           by client one
--   test     completed, paid with test money     by client one
--   live     completed, paid for real            by client two
--   live2    completed, paid for real            by client two
--   back     completed, paid for real, refunded  by client two
with made as (
  insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode)
  select v.who::uuid, (select v from t_ids where k = 'x1'), v.k, now() + v.starts, 60, v.status, v.price, v.payment, v.live
  from (values
    ('done',    '00000000-0000-4000-8000-0000000000c1', interval '-3 days',  'completed', 0,    'none',     null::boolean),
    ('ended',   '00000000-0000-4000-8000-0000000000c1', interval '-2 hours', 'approved',  0,    'none',     null),
    ('ahead',   '00000000-0000-4000-8000-0000000000c1', interval '1 day',    'approved',  0,    'none',     null),
    ('asked',   '00000000-0000-4000-8000-0000000000c1', interval '-1 day',   'pending',   0,    'none',     null),
    ('dropped', '00000000-0000-4000-8000-0000000000c1', interval '-1 day',   'cancelled', 0,    'none',     null),
    ('test',    '00000000-0000-4000-8000-0000000000c1', interval '-4 days',  'completed', 9000, 'captured', false),
    ('live',    '00000000-0000-4000-8000-0000000000c2', interval '-5 days',  'completed', 9000, 'captured', true),
    ('live2',   '00000000-0000-4000-8000-0000000000c2', interval '-6 days',  'completed', 9000, 'captured', true),
    ('back',    '00000000-0000-4000-8000-0000000000c2', interval '-7 days',  'completed', 9000, 'refunded', true)
  ) as v(k, who, starts, status, price, payment, live)
  returning id, title
)
insert into t_ids select title, id from made;

do $$ begin
  assert has_function_privilege('authenticated', 'public.review_submit(uuid, integer, text)', 'execute')
    and has_function_privilege('authenticated', 'public.reviews_for_expert(uuid, integer)', 'execute'), 'signed-in people can call the review functions';
  -- Reading reviews is open to visitors too (the public directory); leaving one is not.
  assert has_function_privilege('anon', 'public.reviews_for_expert(uuid, integer)', 'execute'), 'visitors can read reviews';
  assert not has_function_privilege('anon', 'public.review_submit(uuid, integer, text)', 'execute')
    and not has_function_privilege('authenticated', 'private.refresh_expert_rating(uuid)', 'execute'), 'nobody else can';
end $$;

-- ---- client one ---------------------------------------------------------------
select set_config('wisely.server_call', '', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);

do $$
declare
  r jsonb;
  which text;
begin
  -- not before the session has taken place, and not for one that never did
  foreach which in array array['ahead', 'asked', 'dropped'] loop
    begin
      perform public.review_submit((select v from t_ids where t_ids.k = which), 5, null);
      raise exception 'TEST FAILED: reviewed a session that has not taken place (%)', which;
    exception when object_not_in_prerequisite_state then null;
    end;
  end loop;

  -- not someone else's session, and not one that does not exist
  begin
    perform public.review_submit((select v from t_ids where t_ids.k = 'live'), 1, 'Not mine');
    raise exception 'TEST FAILED: reviewed another client''s session';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.review_submit(gen_random_uuid(), 5, null);
    raise exception 'TEST FAILED: reviewed a session that does not exist';
  exception when insufficient_privilege then null;
  end;

  -- a rating is a whole number from 1 to 5; a comment has a limit
  foreach which in array array['0', '6'] loop
    begin
      perform public.review_submit((select v from t_ids where t_ids.k = 'done'), which::integer, null);
      raise exception 'TEST FAILED: rating % accepted', which;
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.review_submit((select v from t_ids where t_ids.k = 'done'), null, null);
    raise exception 'TEST FAILED: no rating accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.review_submit((select v from t_ids where t_ids.k = 'done'), 5, repeat('x', 2001));
    raise exception 'TEST FAILED: an endless comment accepted';
  exception when invalid_parameter_value then null;
  end;

  -- a completed session, and a confirmed one that has ended
  r := public.review_submit((select v from t_ids where t_ids.k = 'done'), 4, '  Clear and kind.  ');
  assert (r ->> 'rating')::int = 4 and r ->> 'comment' = 'Clear and kind.', 'review saved, comment trimmed';
  r := public.review_submit((select v from t_ids where t_ids.k = 'ended'), 5, '   ');
  assert (r ->> 'rating')::int = 5 and r -> 'comment' = 'null'::jsonb, 'an empty comment is no comment';

  -- the same session again changes the review instead of adding one
  r := public.review_submit((select v from t_ids where t_ids.k = 'done'), 3, 'On reflection, fine.');
  assert (select count(*) from public.reviews) = 2, 'one review per session';
  assert (select rating = 3 and comment = 'On reflection, fine.' from public.reviews where appointment_id = (select v from t_ids where t_ids.k = 'done')), 'the review was changed';

  -- test money: saved, but kept off the public profile
  perform public.review_submit((select v from t_ids where t_ids.k = 'test'), 1, 'Paid with a test card.');
  assert (select count(*) from public.reviews) = 3, 'the client reads their own three reviews';

  -- the table itself is closed
  begin
    insert into public.reviews (appointment_id, expert_id, user_id, rating)
    values ((select v from t_ids where t_ids.k = 'ahead'), (select v from t_ids where t_ids.k = 'x1'), '00000000-0000-4000-8000-0000000000c1', 5);
    raise exception 'TEST FAILED: wrote a review straight into the table';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.reviews set rating = 5;
    raise exception 'TEST FAILED: changed reviews straight in the table';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.reviews;
    raise exception 'TEST FAILED: deleted reviews straight from the table';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$ begin
  -- public: (3 + 5) / 2 = 4, from the two free sessions; the test-money one does not count
  assert (select rating = 4.00 and total_reviews = 2 from public.expert_profiles where id = (select v from t_ids where k = 'x1')), 'the public rating follows the reviews';
  assert (select rating = 0 and total_reviews = 0 from public.expert_profiles where id = (select v from t_ids where k = 'x2')), 'another expert is untouched';
end $$;

-- ---- client two, who paid for real ---------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
do $$
declare
  n int;
begin
  assert (select count(*) from public.reviews) = 0, 'a client does not read other clients'' reviews from the table';

  perform public.review_submit((select v from t_ids where k = 'live'), 5, 'Worth every cent.');
  perform public.review_submit((select v from t_ids where k = 'live2'), 2, 'The second time less so.');
  perform public.review_submit((select v from t_ids where k = 'back'), 1, 'Refunded.');

  -- what anyone signed in sees on the profile: no names, nothing paid with test money
  select count(*) into n from public.reviews_for_expert((select v from t_ids where k = 'x1'));
  assert n = 5, 'five public reviews';
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1')) r where r.comment = 'Paid with a test card.') = 0, 'the test-money review is not shown';
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1')) r where r.paid) = 2, 'two are marked as paid sessions; the refunded one is not';
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x1'), 2)) = 2, 'the list can be cut short';
  assert (select count(*) from public.reviews_for_expert((select v from t_ids where k = 'x2'))) = 0, 'none for the other expert';
end $$;
reset role;

do $$ begin
  -- public: 3, 5, 5, 2, 1 -> 3.2 from five
  assert (select rating = 3.20 and total_reviews = 5 from public.expert_profiles where id = (select v from t_ids where k = 'x1')), 'the public rating counts free and really paid sessions';
end $$;

-- ---- the rating that lowers the fee ---------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  terms jsonb;
begin
  -- test mode: one client paid with test money and gave 1
  terms := public.payouts_terms(t, '00000000-0000-4000-8000-0000000000d1');
  assert (terms -> 'rating' ->> 'reviews')::int = 1 and (terms -> 'rating' ->> 'rating')::numeric = 1, 'in test mode only test-paid reviews count';
  assert not (terms -> 'rating' ->> 'earned')::boolean and (terms ->> 'bps')::int = 1250, 'and one review earns nothing';
end $$;

-- nine more clients pay with test money and give five stars; the first one's 1 still counts
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-' || lpad((2000 + n)::text, 12, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'fan' || n || '@fixture.invalid', '{"full_name":"Fan","role":"user"}'
from generate_series(1, 9) as n;

insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status, payment_livemode)
select ('00000000-0000-4000-8000-' || lpad((2000 + n)::text, 12, '0'))::uuid, (select v from t_ids where k = 'x1'), 'fan ' || n,
  now() - make_interval(days => n), 60, 'completed', 9000, 'captured', false
from generate_series(1, 9) as n;

insert into public.reviews (appointment_id, expert_id, user_id, rating)
select a.id, a.expert_id, a.user_id, 5 from public.appointments a where a.title like 'fan %';

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  terms jsonb;
begin
  -- (1 + 9 * 5) / 10 = 4.6: ten clients, but under 4.8
  terms := public.payouts_terms(t, '00000000-0000-4000-8000-0000000000d1');
  assert (terms -> 'rating' ->> 'reviews')::int = 10 and (terms -> 'rating' ->> 'rating')::numeric = 4.6
    and not (terms -> 'rating' ->> 'earned')::boolean, 'ten paying clients, 4.6: not enough';
end $$;

-- the first client pays again and is happier: their latest review is the one that counts
insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status, payment_livemode)
values ('00000000-0000-4000-8000-0000000000c1', (select v from t_ids where k = 'x1'), 'test again', now() - interval '1 hour', 30, 'completed', 4500, 'captured', false);
-- (written a minute later: inside this one test transaction every "now" is the same instant)
insert into public.reviews (appointment_id, expert_id, user_id, rating, created_at)
select a.id, a.expert_id, a.user_id, 5, now() + interval '1 minute' from public.appointments a where a.title = 'test again';

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  terms jsonb;
begin
  terms := public.payouts_terms(t, '00000000-0000-4000-8000-0000000000d1');
  assert (terms -> 'rating' ->> 'reviews')::int = 10 and (terms -> 'rating' ->> 'rating')::numeric = 5
    and (terms -> 'rating' ->> 'earned')::boolean and (terms ->> 'bps')::int = 1150, 'one review per client, the latest: 5.0 from ten takes a point off';
end $$;

-- a review of a session that cost less than the minimum does not count towards the fee
update public.appointments set price_cents = 299 where title = 'fan 3';
do $$
declare
  terms jsonb := public.payouts_terms('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000d1');
begin
  assert (terms -> 'rating' ->> 'reviews')::int = 9 and not (terms -> 'rating' ->> 'earned')::boolean,
    'nine reviews of sessions at the minimum or more are not ten';
end $$;
update public.appointments set price_cents = 9000 where title = 'fan 3';

-- one fan writes five more reviews of five more sessions: still one client
insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status, payment_livemode)
select '00000000-0000-4000-8000-000000002001', (select v from t_ids where k = 'x1'), 'again ' || n, now() - make_interval(hours => n + 2), 30, 'completed', 4500, 'captured', false
from generate_series(1, 5) as n;
insert into public.reviews (appointment_id, expert_id, user_id, rating)
select a.id, a.expert_id, a.user_id, 5 from public.appointments a where a.title like 'again %';

-- and a refund takes a review out of the count
update public.appointments set payment_status = 'refunded' where title = 'fan 9';

do $$
declare
  t constant text := 'fixture-test-secret-0123456789abcdef0123';
  terms jsonb;
begin
  terms := public.payouts_terms(t, '00000000-0000-4000-8000-0000000000d1');
  assert (terms -> 'rating' ->> 'reviews')::int = 9 and not (terms -> 'rating' ->> 'earned')::boolean
    and (terms ->> 'bps')::int = 1250, 'many reviews from one client are one; a refunded session is none';
end $$;

-- ---- the expert reads what was written about them; a removed session takes its review along
select set_config('wisely.server_call', '', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.reviews) = 21, 'an expert reads every review of their sessions';
  begin
    perform public.review_submit((select v from t_ids where k = 'done'), 5, 'I was great.');
    raise exception 'TEST FAILED: an expert reviewed their own session';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d2","role":"authenticated"}', true);
do $$ begin
  assert (select count(*) from public.reviews) = 0, 'another expert reads none of them';
end $$;
reset role;

delete from public.appointments where id = (select v from t_ids where k = 'live');
do $$ begin
  -- public now: 3, 5, 2, 1 -> 2.75 from four
  assert (select rating = 2.75 and total_reviews = 4 from public.expert_profiles where id = (select v from t_ids where k = 'x1')), 'a removed session takes its review out of the rating';
end $$;
