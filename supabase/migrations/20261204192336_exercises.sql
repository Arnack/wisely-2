-- Interactive exercises: a tutor's own library.
--
-- An exercise is a title, an instruction and up to twenty items of one kind
-- (choose, type, drag words, match, put in order, sort). The tutor writes it as
-- plain lines (`source`); the site turns those into `items`, which hold the
-- answer key. Both are kept: the lines to edit again, the items to play.
--
-- Exercises are for experts on Pro, and that is decided here, not on the
-- pages: the one function that writes checks the plan. An expert whose Pro has
-- ended keeps the library, can read it and delete from it, and can write
-- nothing until Pro is back.
--
-- The table is read by its owner only and written by nobody directly.
--
-- Additive: one table and four functions. Nothing that exists changes.

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  kind text not null check (kind in ('choice', 'gaps', 'bank', 'pairs', 'order', 'groups')),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  instruction text not null default '' check (char_length(instruction) <= 200),
  -- A name that keeps the exercises of one class together, and their order in it.
  lesson text not null default '' check (char_length(lesson) <= 60),
  position integer not null default 0,
  -- The lines as the tutor wrote them.
  source text not null check (char_length(source) between 1 and 6000),
  -- order: the lines are one sequence, not a sentence each.
  sequence boolean not null default false,
  -- Shown above the exercise: a text to read, a video or a recording to follow.
  passage text not null default '' check (char_length(passage) <= 3000),
  link text not null default '' check (link = '' or (link ~ '^https://' and char_length(link) <= 300)),
  -- What is played, with the answer key. Small enough for one message of a call.
  items jsonb not null check (jsonb_typeof(items) = 'array' and octet_length(items::text) <= 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index exercises_expert_idx on public.exercises (expert_id, lesson, position);

alter table public.exercises enable row level security;

create policy "Read own exercises"
  on public.exercises for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Deleting needs no plan: someone whose Pro has ended can still clear out.
create policy "Remove own exercises"
  on public.exercises for delete to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- The one place that says who is on Pro.
create function private.expert_is_pro(p_expert_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.expert_profiles e where e.id = p_expert_id and e.subscription_type = 'premium'
  );
$$;

-- What is wrong with a set of items, or null. A floor, not the last word: the
-- site's own reader checks again before drawing anything.
create function private.exercise_items_problem(p_kind text, p_items jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
  gap jsonb;
  n integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return 'The items are not a list.';
  end if;
  n := jsonb_array_length(p_items);
  if n < 1 or n > 20 then
    return 'An exercise has 1 to 20 items.';
  end if;
  if octet_length(p_items::text) > 10000 then
    return 'The exercise is too large.';
  end if;
  if p_kind in ('pairs', 'groups') and n < 2 then
    return 'This kind needs at least two items.';
  end if;
  if p_kind = 'groups' and n > 4 then
    return 'At most four groups.';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) <> 'object' then
      return 'An item is not an object.';
    end if;

    if p_kind in ('choice', 'gaps', 'bank') then
      if jsonb_typeof(item -> 'text') is distinct from 'array' or jsonb_typeof(item -> 'gaps') is distinct from 'array' then
        return 'A text item needs its text and its gaps.';
      end if;
      if jsonb_array_length(item -> 'gaps') not between 1 and 12
        or jsonb_array_length(item -> 'text') <> jsonb_array_length(item -> 'gaps') + 1 then
        return 'A text item has 1 to 12 gaps, and one more piece of text than gaps.';
      end if;
      if exists (select 1 from jsonb_array_elements(item -> 'text') t where jsonb_typeof(t.value) <> 'string') then
        return 'A piece of text is not text.';
      end if;
      for gap in select value from jsonb_array_elements(item -> 'gaps') loop
        if jsonb_typeof(gap -> 'ok') is distinct from 'array' or jsonb_typeof(gap -> 'no') is distinct from 'array' then
          return 'A gap needs its right and its wrong answers.';
        end if;
        if jsonb_array_length(gap -> 'ok') not between 1 and 6 or jsonb_array_length(gap -> 'no') > 6 then
          return 'A gap has 1 to 6 right answers and at most 6 wrong ones.';
        end if;
        if p_kind = 'choice' and jsonb_array_length(gap -> 'no') < 1 then
          return 'A choice needs a wrong option.';
        end if;
        if exists (
          select 1 from jsonb_array_elements((gap -> 'ok') || (gap -> 'no')) a
          where jsonb_typeof(a.value) <> 'string' or char_length(a.value #>> '{}') not between 1 and 60
        ) then
          return 'An answer is text of 1 to 60 characters.';
        end if;
      end loop;

    elsif p_kind = 'pairs' then
      if jsonb_typeof(item -> 'left') is distinct from 'string' or jsonb_typeof(item -> 'right') is distinct from 'string'
        or char_length(item ->> 'left') not between 1 and 80 or char_length(item ->> 'right') not between 1 and 80 then
        return 'A pair is two texts of 1 to 80 characters.';
      end if;

    elsif p_kind = 'order' then
      if jsonb_typeof(item -> 'parts') is distinct from 'array' or jsonb_array_length(item -> 'parts') not between 2 and 12 then
        return 'Something to put in order has 2 to 12 parts.';
      end if;
      if exists (
        select 1 from jsonb_array_elements(item -> 'parts') a
        where jsonb_typeof(a.value) <> 'string' or char_length(a.value #>> '{}') not between 1 and 160
      ) then
        return 'A part is text of 1 to 160 characters.';
      end if;

    elsif p_kind = 'groups' then
      if jsonb_typeof(item -> 'name') is distinct from 'string' or char_length(item ->> 'name') not between 1 and 60
        or jsonb_typeof(item -> 'members') is distinct from 'array' or jsonb_array_length(item -> 'members') not between 1 and 10 then
        return 'A group is a name and 1 to 10 words.';
      end if;
      if exists (
        select 1 from jsonb_array_elements(item -> 'members') a
        where jsonb_typeof(a.value) <> 'string' or char_length(a.value #>> '{}') not between 1 and 60
      ) then
        return 'A word is text of 1 to 60 characters.';
      end if;

    else
      return 'Not a kind of exercise.';
    end if;
  end loop;

  return null;
end;
$$;

-- Saves an exercise of the signed-in expert: a new one (p_id null) or one of
-- their own. The owner comes from who is signed in, never from the browser.
--   42501  not an expert, or not their exercise
--   PRO01  not on Pro
--   22023  the items are not an exercise
--   54000  the library is full
create function public.exercise_save(
  p_id uuid,
  p_kind text,
  p_title text,
  p_instruction text,
  p_lesson text,
  p_source text,
  p_sequence boolean,
  p_passage text,
  p_link text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  expert uuid;
  problem text;
  saved uuid;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- Locked, so two saves at once cannot both slip under the cap.
  select e.id into expert from public.expert_profiles e where e.user_id = me for update;
  if expert is null then
    raise exception 'not an expert' using errcode = '42501';
  end if;
  if not private.expert_is_pro(expert) then
    raise exception 'Exercises are part of Pro.' using errcode = 'PRO01';
  end if;

  problem := private.exercise_items_problem(p_kind, p_items);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;

  if p_id is null then
    if (select count(*) from public.exercises x where x.expert_id = expert) >= 200 then
      raise exception 'Two hundred exercises is the most. Remove one first.' using errcode = '54000';
    end if;
    insert into public.exercises (expert_id, kind, title, instruction, lesson, position, source, sequence, passage, link, items)
    values (
      expert, p_kind, btrim(p_title), coalesce(p_instruction, ''), btrim(coalesce(p_lesson, '')),
      (select coalesce(max(x.position), -1) + 1 from public.exercises x
        where x.expert_id = expert and x.lesson = btrim(coalesce(p_lesson, ''))),
      p_source, coalesce(p_sequence, false), coalesce(p_passage, ''), coalesce(p_link, ''), p_items
    )
    returning id into saved;
  else
    update public.exercises x
    set kind = p_kind,
        title = btrim(p_title),
        instruction = coalesce(p_instruction, ''),
        -- Moved to another lesson: it goes to the end of that one.
        position = case
          when x.lesson = btrim(coalesce(p_lesson, '')) then x.position
          else (select coalesce(max(y.position), -1) + 1 from public.exercises y
                 where y.expert_id = expert and y.lesson = btrim(coalesce(p_lesson, '')))
        end,
        lesson = btrim(coalesce(p_lesson, '')),
        source = p_source,
        sequence = coalesce(p_sequence, false),
        passage = coalesce(p_passage, ''),
        link = coalesce(p_link, ''),
        items = p_items,
        updated_at = now()
    where x.id = p_id and x.expert_id = expert
    returning x.id into saved;
    if saved is null then
      raise exception 'not your exercise' using errcode = '42501';
    end if;
  end if;

  return saved;
end;
$$;

-- Puts the exercises of one lesson in the order given. Only the caller's own
-- exercises move; anything else in the list is passed over.
create function public.exercise_order(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  expert uuid;
begin
  select e.id into expert from public.expert_profiles e where e.user_id = me;
  if expert is null then
    raise exception 'not an expert' using errcode = '42501';
  end if;
  if not private.expert_is_pro(expert) then
    raise exception 'Exercises are part of Pro.' using errcode = 'PRO01';
  end if;
  if p_ids is null or cardinality(p_ids) > 200 then
    raise exception 'too many' using errcode = '22023';
  end if;

  update public.exercises x
  set position = listed.at - 1
  from unnest(p_ids) with ordinality as listed (id, at)
  where x.id = listed.id and x.expert_id = expert;
end;
$$;

-- Data API grants. Read and delete by the owner (see the policies); writing is the functions'.
revoke all on public.exercises from anon, authenticated;
grant select, delete on public.exercises to authenticated;
grant all on public.exercises to service_role;

revoke execute on function private.expert_is_pro(uuid) from public, anon, authenticated;
revoke execute on function private.exercise_items_problem(text, jsonb) from public, anon, authenticated;

revoke execute on function public.exercise_save(uuid, text, text, text, text, text, boolean, text, text, jsonb) from public, anon;
grant execute on function public.exercise_save(uuid, text, text, text, text, text, boolean, text, text, jsonb) to authenticated;

revoke execute on function public.exercise_order(uuid[]) from public, anon;
grant execute on function public.exercise_order(uuid[]) to authenticated;
