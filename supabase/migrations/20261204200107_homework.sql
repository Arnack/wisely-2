-- Exercises given as homework after a session.
--
-- An expert gives exercises from their library to one booking. Each is copied
-- as it stood (`homework`), answers and all, so changing or removing the
-- library's copy later changes nothing for the student. The student has three
-- tries at each; every try is kept (`homework_attempts`) with its marks.
--
-- Who sees what:
--   the expert   their own homework and every try at it, straight from the tables;
--   the student  never the tables. A row holds the right answers and row
--                security cannot hide a column, so the student's pages are
--                built by the web server, which reads through
--                homework_for_booking() with its secret, takes the answers
--                out, and judges each try itself.
-- The student is whoever holds the booking's own link, or the account the
-- booking belongs to.
--
-- Giving homework is part of Pro. Doing homework already given is not: it
-- stays open to the student whatever happens to the expert's plan.
--
-- Additive: two tables and five functions.

create table public.homework (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- Where it was copied from, while that still exists.
  exercise_id uuid references public.exercises (id) on delete set null,
  kind text not null check (kind in ('choice', 'gaps', 'bank', 'pairs', 'order', 'groups')),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  instruction text not null default '' check (char_length(instruction) <= 200),
  passage text not null default '' check (char_length(passage) <= 3000),
  link text not null default '' check (link = '' or (link ~ '^https://' and char_length(link) <= 300)),
  items jsonb not null check (jsonb_typeof(items) = 'array' and octet_length(items::text) <= 10000),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index homework_appointment_idx on public.homework (appointment_id, position);
create index homework_expert_idx on public.homework (expert_id);
create index homework_exercise_idx on public.homework (exercise_id);

create table public.homework_attempts (
  homework_id uuid not null references public.homework (id) on delete cascade,
  n smallint not null check (n between 1 and 3),
  -- By unit, as the exercise numbers them: what was answered, and whether it was right.
  answers jsonb not null check (jsonb_typeof(answers) = 'array' and octet_length(answers::text) <= 60000),
  marks jsonb not null check (jsonb_typeof(marks) = 'array' and octet_length(marks::text) <= 4000),
  score integer not null check (score >= 0),
  total integer not null check (total >= 1),
  created_at timestamptz not null default now(),
  primary key (homework_id, n),
  check (score <= total)
);

alter table public.homework enable row level security;
alter table public.homework_attempts enable row level security;

create policy "Read own homework"
  on public.homework for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Taking homework back needs no plan.
create policy "Remove own homework"
  on public.homework for delete to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Read the tries at own homework"
  on public.homework_attempts for select to authenticated
  using (
    homework_id in (
      select h.id from public.homework h
      where h.expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
    )
  );

-- Gives exercises from the signed-in expert's library to one of their sessions.
-- One already given to that session is passed over. Says how many were added.
--   42501  not their session
--   PRO01  not on Pro
--   22023  the session is not confirmed, or nothing was asked for
--   54000  more than ten for one session
create function public.homework_assign(p_appointment_id uuid, p_exercise_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  b record;
  x record;
  have integer;
  next_position integer;
  added integer := 0;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  -- Locked, so two requests at once cannot both slip under the cap.
  select a.id, a.expert_id, a.status into b
  from public.appointments a
  join public.expert_profiles e on e.id = a.expert_id
  where a.id = p_appointment_id and e.user_id = me
  for update of a;
  if not found then
    raise exception 'not your session' using errcode = '42501';
  end if;
  if not private.expert_is_pro(b.expert_id) then
    raise exception 'Exercises are part of Pro.' using errcode = 'PRO01';
  end if;
  if b.status not in ('approved', 'completed') then
    raise exception 'Homework is for a confirmed session.' using errcode = '22023';
  end if;
  if p_exercise_ids is null or cardinality(p_exercise_ids) not between 1 and 10 then
    raise exception 'Choose one to ten exercises.' using errcode = '22023';
  end if;

  select count(*), coalesce(max(h.position), -1) + 1 into have, next_position
  from public.homework h where h.appointment_id = b.id;

  for x in
    select e.*
    from unnest(p_exercise_ids) with ordinality as asked (id, at)
    join public.exercises e on e.id = asked.id
    where e.expert_id = b.expert_id
      and not exists (select 1 from public.homework h where h.appointment_id = b.id and h.exercise_id = e.id)
    order by asked.at
  loop
    if have + added >= 10 then
      raise exception 'Ten exercises is the most for one session.' using errcode = '54000';
    end if;
    insert into public.homework (appointment_id, expert_id, exercise_id, kind, title, instruction, passage, link, items, position)
    values (b.id, b.expert_id, x.id, x.kind, x.title, x.instruction, x.passage, x.link, x.items, next_position + added);
    added := added + 1;
  end loop;

  return added;
end;
$$;

-- Which session a student's request is about: the one the secret link belongs
-- to, or one booked by this account. Null when neither fits.
create function private.homework_appointment(p_token text, p_appointment_id uuid, p_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_token is not null then
      (select t.appointment_id from private.booking_tokens t where t.token = p_token)
    when p_appointment_id is not null and p_user_id is not null then
      (select a.id from public.appointments a where a.id = p_appointment_id and a.user_id = p_user_id)
  end;
$$;

-- For the web server: a session's homework with the tries made so far. Null
-- when the session is not the asker's; an empty list when it has no homework.
-- This holds the right answers: the server takes them out before anything
-- reaches the student.
create function public.homework_for_booking(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment uuid;
begin
  perform private.secret_livemode(p_secret);
  appointment := private.homework_appointment(p_token, p_appointment_id, p_user_id);
  if appointment is null then
    return null;
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', h.id, 'kind', h.kind, 'title', h.title, 'instruction', h.instruction,
        'passage', h.passage, 'link', h.link, 'items', h.items,
        'attempts', (
          select coalesce(jsonb_agg(
            jsonb_build_object('n', t.n, 'answers', t.answers, 'marks', t.marks, 'score', t.score, 'total', t.total)
            order by t.n), '[]'::jsonb)
          from public.homework_attempts t where t.homework_id = h.id
        )
      ) order by h.position, h.created_at), '[]'::jsonb)
    from public.homework h
    where h.appointment_id = appointment
  );
end;
$$;

-- For the web server: records one try, which it has judged. Says which try it was.
--   42501  wrong secret, or not the asker's homework
--   LIM03  nothing more to try: all right already, or three tries made
create function public.homework_submit(
  p_secret text,
  p_token text,
  p_appointment_id uuid,
  p_user_id uuid,
  p_homework_id uuid,
  p_answers jsonb,
  p_marks jsonb,
  p_score integer,
  p_total integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment uuid;
  found uuid;
  tries integer;
  perfect boolean;
begin
  perform private.secret_livemode(p_secret);
  appointment := private.homework_appointment(p_token, p_appointment_id, p_user_id);
  if appointment is null then
    raise exception 'not your homework' using errcode = '42501';
  end if;

  -- Locked: two tries sent at once are counted one after the other.
  select h.id into found from public.homework h
  where h.id = p_homework_id and h.appointment_id = appointment
  for update;
  if found is null then
    raise exception 'not your homework' using errcode = '42501';
  end if;

  select count(*), coalesce(bool_or(t.score = t.total), false) into tries, perfect
  from public.homework_attempts t where t.homework_id = found;
  if perfect then
    raise exception 'This one is done already.' using errcode = 'LIM03';
  end if;
  if tries >= 3 then
    raise exception 'All three tries are used.' using errcode = 'LIM03';
  end if;

  insert into public.homework_attempts (homework_id, n, answers, marks, score, total)
  values (found, tries + 1, p_answers, p_marks, p_score, p_total);
  return tries + 1;
end;
$$;

-- For the web server: how much homework each of this account's sessions has, and how much of it is finished.
create function public.homework_counts(p_secret text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.secret_livemode(p_secret);
  return (
    select coalesce(jsonb_agg(jsonb_build_object('appointment_id', s.appointment_id, 'total', s.total, 'done', s.done)), '[]'::jsonb)
    from (
      select h.appointment_id,
             count(*) as total,
             count(*) filter (where exists (
               select 1 from public.homework_attempts t
               where t.homework_id = h.id and (t.score = t.total or t.n = 3)
             )) as done
      from public.homework h
      join public.appointments a on a.id = h.appointment_id
      where a.user_id = p_user_id
      group by h.appointment_id
    ) s
  );
end;
$$;

-- Data API grants. The expert reads, and removes homework; everything else is the functions'.
revoke all on public.homework from anon, authenticated;
grant select, delete on public.homework to authenticated;
grant all on public.homework to service_role;

revoke all on public.homework_attempts from anon, authenticated;
grant select on public.homework_attempts to authenticated;
grant all on public.homework_attempts to service_role;

revoke execute on function private.homework_appointment(text, uuid, uuid) from public, anon, authenticated;

revoke execute on function public.homework_assign(uuid, uuid[]) from public, anon;
grant execute on function public.homework_assign(uuid, uuid[]) to authenticated;

-- The server calls these with the public key and its secret, as it does the booking functions.
revoke execute on function public.homework_for_booking(text, text, uuid, uuid) from public;
grant execute on function public.homework_for_booking(text, text, uuid, uuid) to anon, authenticated;
revoke execute on function public.homework_submit(text, text, uuid, uuid, uuid, jsonb, jsonb, integer, integer) from public;
grant execute on function public.homework_submit(text, text, uuid, uuid, uuid, jsonb, jsonb, integer, integer) to anon, authenticated;
revoke execute on function public.homework_counts(text, uuid) from public;
grant execute on function public.homework_counts(text, uuid) to anon, authenticated;
