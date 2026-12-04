-- Reminders of a confirmed session, a day before and an hour before, for both
-- people. This is only the part that decides which reminders are due and makes
-- sure each goes once; the emails are the site's, and so is whatever calls it
-- every few minutes.
--
-- A reminder is claimed before it is sent: if the sending then fails, that one
-- reminder is lost, which is better than the same one arriving twice.
--
-- Only the live site claims. Development shares this database, and a test
-- machine must not take reminders away from the people they are for.
--
-- Additive: one table and one function. Nothing that exists changes.

create table public.session_reminders (
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  kind text not null check (kind in ('day', 'hour')),
  claimed_at timestamptz not null default now(),
  primary key (appointment_id, kind)
);

-- Nobody reads or writes this through the Data API: it is the server's own book.
alter table public.session_reminders enable row level security;
revoke all on public.session_reminders from anon, authenticated;
grant all on public.session_reminders to service_role;

-- The reminders that are due now and have not been claimed, claimed.
--   day   from 24 hours before the start until 3 hours before, for a session
--         that has been in the schedule since at least 26 hours before it
--   hour  from 60 minutes before the start until 10 minutes before, for a
--         session that has been in the schedule since at least 3 hours before it
-- So nobody is reminded of something they booked a moment ago, and a reminder
-- that is late (the caller was down) still goes while it is of use.
-- Judged now: a session cancelled since is not confirmed, and gets nothing.
create function public.reminders_claim(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  claimed jsonb;
begin
  if not live then
    return '[]'::jsonb;
  end if;

  with due as (
    select a.id, k.kind
    from public.appointments a
    cross join (values ('day'), ('hour')) as k (kind)
    where a.status = 'approved'
      and (
        (
          k.kind = 'day'
          and now() >= a.scheduled_at - interval '24 hours'
          and now() < a.scheduled_at - interval '3 hours'
          and a.created_at <= a.scheduled_at - interval '26 hours'
        )
        or (
          k.kind = 'hour'
          and now() >= a.scheduled_at - interval '60 minutes'
          and now() < a.scheduled_at - interval '10 minutes'
          and a.created_at <= a.scheduled_at - interval '3 hours'
        )
      )
  ),
  taken as (
    insert into public.session_reminders (appointment_id, kind)
    select d.id, d.kind from due d
    on conflict do nothing
    returning appointment_id, kind
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.appointment_id, 'kind', t.kind)), '[]'::jsonb)
  into claimed
  from taken t;

  return claimed;
end;
$$;

revoke execute on function public.reminders_claim(text) from public;
grant execute on function public.reminders_claim(text) to anon, authenticated;
