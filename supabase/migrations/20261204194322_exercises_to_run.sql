-- Exercises, as a tutor's side of a call needs them: all of the signed-in
-- expert's own, in the order of their lessons, with the answers.
--
-- The call room asks for them here and not from the table, so that showing an
-- exercise in a call is decided where saving one is: an expert who is not on
-- Pro gets a refusal (PRO01) and no rows. The library page still reads the
-- table, which is how someone whose Pro has ended sees what they have.
--
-- Additive: one function.

create function public.exercises_to_run()
returns table (
  id uuid,
  kind text,
  title text,
  instruction text,
  lesson text,
  "position" integer,
  passage text,
  link text,
  items jsonb
)
language plpgsql
stable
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

  return query
    select x.id, x.kind, x.title, x.instruction, x.lesson, x.position, x.passage, x.link, x.items
    from public.exercises x
    where x.expert_id = expert
    order by x.lesson, x.position, x.created_at;
end;
$$;

revoke execute on function public.exercises_to_run() from public, anon;
grant execute on function public.exercises_to_run() to authenticated;
