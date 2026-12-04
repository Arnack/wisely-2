-- AI drafts of exercises: a count of how many each expert has asked for.
--
-- A draft is written by an outside model and costs money per request, so
-- there is a cap: one hundred a month for an expert on Pro, and not two within
-- five seconds. The web server takes one from the month before it asks the
-- model, and gives it back if the model fails.
--
-- Both functions are the server's (they ask for its secret): if the browser
-- could give a draft back, the cap would mean nothing. The expert may read
-- their own count, to be told how many are left.
--
-- Additive: one table and two functions.

create table public.exercise_draft_usage (
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- The first day of the month, in UTC.
  month date not null,
  used integer not null default 0 check (used >= 0),
  last_at timestamptz,
  primary key (expert_id, month)
);

alter table public.exercise_draft_usage enable row level security;

create policy "Read own draft count"
  on public.exercise_draft_usage for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Takes one draft of this month for the expert, and says how many are left.
--   42501  wrong secret, or not an expert
--   PRO01  not on Pro
--   LIM01  the month's drafts are used up
--   LIM02  too soon after the last one
create function public.exercise_draft_claim(p_secret text, p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cap constant integer := 100;
  this_month constant date := (date_trunc('month', now() at time zone 'utc'))::date;
  expert uuid;
  taken integer;
  last timestamptz;
begin
  perform private.secret_livemode(p_secret);

  -- Locked, so two requests at once take their turns.
  select e.id into expert from public.expert_profiles e where e.user_id = p_user_id for update;
  if expert is null then
    raise exception 'not an expert' using errcode = '42501';
  end if;
  if not private.expert_is_pro(expert) then
    raise exception 'Exercises are part of Pro.' using errcode = 'PRO01';
  end if;

  select u.used, u.last_at into taken, last
  from public.exercise_draft_usage u
  where u.expert_id = expert and u.month = this_month;
  taken := coalesce(taken, 0);

  if taken >= cap then
    raise exception 'All % drafts of this month are used. There are more on the 1st.', cap using errcode = 'LIM01';
  end if;
  if last is not null and last > now() - interval '5 seconds' then
    raise exception 'One draft at a time. Try again in a few seconds.' using errcode = 'LIM02';
  end if;

  insert into public.exercise_draft_usage (expert_id, month, used, last_at)
  values (expert, this_month, 1, now())
  on conflict (expert_id, month) do update
    set used = public.exercise_draft_usage.used + 1, last_at = now();

  return cap - taken - 1;
end;
$$;

-- Gives back a draft that came to nothing (the model failed, or wrote something unusable).
create function public.exercise_draft_release(p_secret text, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.secret_livemode(p_secret);

  update public.exercise_draft_usage u
  -- The wait before the next one is lifted too: a failure is no reason to make someone wait.
  set used = greatest(u.used - 1, 0), last_at = null
  from public.expert_profiles e
  where e.user_id = p_user_id
    and u.expert_id = e.id
    and u.month = (date_trunc('month', now() at time zone 'utc'))::date;
end;
$$;

-- Data API grants. The count is read by its owner; it is written by the two functions only.
revoke all on public.exercise_draft_usage from anon, authenticated;
grant select on public.exercise_draft_usage to authenticated;
grant all on public.exercise_draft_usage to service_role;

-- The server calls these with the public key and its secret, as it does the booking functions.
revoke execute on function public.exercise_draft_claim(text, uuid) from public;
grant execute on function public.exercise_draft_claim(text, uuid) to anon, authenticated;
revoke execute on function public.exercise_draft_release(text, uuid) from public;
grant execute on function public.exercise_draft_release(text, uuid) to anon, authenticated;
