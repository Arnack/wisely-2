-- Moving a booking to another time.
--
-- The client moves it, by its link or their account, to another open time up
-- to 24 hours before it starts (the same window as a free cancel). The expert
-- moves it to any free time before it starts, as they add a session. Nothing
-- about the money changes; a confirmed booking stays confirmed, a request stays
-- a request. After the expert moves it, the client may still cancel it as if
-- it were early: the time is no longer the one they chose.
--
-- Additive. The site that is live keeps working on this schema: open_times and
-- booking_decide_as keep their arguments and results; booking_view gains a key.

alter table public.appointments
  add column moved_at timestamptz,
  add column moved_from timestamptz,
  add column moved_by text check (moved_by in ('client', 'expert')),
  add column moves integer not null default 0;

-- ---------------------------------------------------------------------------
-- Open times, shared: for a new booking, and for moving one (leaving it out).
-- ---------------------------------------------------------------------------

-- The times a lesson of p_minutes can start with this expert, from p_from for
-- p_days days, leaving out the booking p_except (the one being moved).
create function private.open_starts(
  p_expert public.expert_profiles,
  p_minutes integer,
  p_from date,
  p_days integer,
  p_except uuid
)
returns table (starts_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with days as (
    select (p_from + i)::date as d
    from generate_series(0, least(greatest(coalesce(p_days, 31), 1), 62) - 1) as i
  ),
  stretches as (
    select d.d, o.start_minute as sm, o.end_minute as em
    from days d
    join public.availability_overrides o on o.expert_id = p_expert.id and o.day = d.d
    where o.start_minute is not null
    union all
    select d.d, r.start_minute, r.end_minute
    from days d
    join public.availability_rules r on r.expert_id = p_expert.id and r.weekday = extract(isodow from d.d)::integer
    where not exists (
      select 1 from public.availability_overrides o where o.expert_id = p_expert.id and o.day = d.d
    )
  ),
  starts as (
    select distinct
      (s.d::timestamp + make_interval(mins => m)) as local_start,
      (s.d::timestamp + make_interval(mins => m)) at time zone p_expert.timezone as start_at
    from stretches s
    cross join lateral generate_series(s.sm, s.em - p_minutes, case when p_minutes <= 15 then 15 else 30 end) as m
  )
  select c.start_at
  from starts c
  -- A wall-clock time that does not exist that day (clocks going forward) is skipped.
  where p_from is not null
    and (c.start_at at time zone p_expert.timezone) = c.local_start
    and c.start_at >= now() + make_interval(mins => p_expert.min_notice_minutes)
    and c.start_at < now() + make_interval(days => p_expert.horizon_days)
    and not exists (
      select 1
      from public.appointments a
      where a.expert_id = p_expert.id
        and a.status in ('pending', 'approved')
        and a.id is distinct from p_except
        and a.scheduled_at < c.start_at + make_interval(mins => p_minutes + p_expert.buffer_minutes)
        and a.ends_at > c.start_at - make_interval(mins => p_expert.buffer_minutes)
    )
  order by c.start_at;
$$;

-- As before, now on the shared part.
create or replace function public.open_times(p_expert_id uuid, p_service_id uuid, p_from date, p_days integer default 31)
returns table (starts_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_expert public.expert_profiles%rowtype;
  v_service public.services%rowtype;
begin
  select * into v_expert from public.expert_profiles e where e.id = p_expert_id;
  if not found or not v_expert.is_available or p_from is null then
    return;
  end if;

  select * into v_service
  from public.services s
  where s.id = p_service_id and s.expert_id = p_expert_id and s.is_active;
  if not found then
    return;
  end if;
  -- A trial is offered while the expert is on Pro.
  if v_service.newcomers_only and v_expert.subscription_type <> 'premium' then
    return;
  end if;

  return query
  select o.starts_at from private.open_starts(v_expert, v_service.duration_minutes, p_from, p_days, null) as o;
end;
$$;

-- The times a booking can be moved to by its client: the expert's open times
-- for a lesson of its length, as if it were not there. Before its package runs
-- out, for a lesson of a package. Anyone holding the booking's id may ask; it
-- says no more than open_times does.
create function public.move_times(p_booking_id uuid, p_from date, p_days integer default 31)
returns table (starts_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.starts_at
  from public.appointments a
  join public.expert_profiles e on e.id = a.expert_id
  cross join lateral private.open_starts(e, a.duration_minutes, p_from, p_days, a.id) as o
  where a.id = p_booking_id
    and a.status in ('pending', 'approved')
    and o.starts_at < coalesce(
      (select pk.expires_at from public.packages pk where pk.id = a.package_id),
      'infinity'::timestamptz
    )
  order by o.starts_at;
$$;

-- ---------------------------------------------------------------------------
-- Moving.
-- ---------------------------------------------------------------------------

-- Move a booking to p_start: by its link (p_token, as its client), or as the
-- person signed in (p_id and p_actor_id, its client by account or its expert).
create function public.booking_move(p_secret text, p_id uuid, p_token text, p_actor_id uuid, p_start timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  v_id uuid;
  b public.appointments%rowtype;
  expert public.expert_profiles%rowtype;
  role text;
  ends timestamptz;
begin
  if p_token is not null then
    select t.appointment_id into v_id from private.booking_tokens t where t.token = p_token;
  else
    v_id := p_id;
  end if;
  select * into b from public.appointments a where a.id = v_id;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  select * into expert from public.expert_profiles e where e.id = b.expert_id;

  -- One change of the calendar at a time per expert, as a booking is made.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || b.expert_id::text, 0));
  select * into b from public.appointments a where a.id = v_id for update;

  role := case when p_token is not null then 'client' else private.booking_role(b, expert.user_id, p_actor_id) end;

  if b.status not in ('pending', 'approved') then
    raise exception 'This booking can no longer be moved' using errcode = '55000';
  end if;
  if b.payment_status = 'awaiting' then
    raise exception 'Finish paying for it first' using errcode = '55000';
  end if;
  if p_start is null or p_start = b.scheduled_at then
    raise exception 'Pick another time' using errcode = '23514';
  end if;
  if now() >= b.scheduled_at then
    raise exception 'It has already started' using errcode = '55000';
  end if;

  if role = 'client' then
    if now() > b.scheduled_at - interval '24 hours' then
      raise exception 'It can be moved up to 24 hours before the start' using errcode = '55000';
    end if;
    if not exists (
      select 1
      from public.move_times(b.id, (p_start at time zone expert.timezone)::date, 1) as t
      where t.starts_at = p_start
    ) then
      raise exception 'That time is no longer open' using errcode = '23505';
    end if;
  else
    -- The expert's own choice, hours or not, as when they add a session.
    if p_start <= now() or p_start > now() + interval '1 year' then
      raise exception 'Pick a time within the next year' using errcode = '23514';
    end if;
    ends := p_start + make_interval(mins => b.duration_minutes);
    if exists (
      select 1 from public.appointments a
      where a.expert_id = b.expert_id
        and a.id <> b.id
        and a.status in ('pending', 'approved')
        and tstzrange(a.scheduled_at, a.ends_at) && tstzrange(p_start, ends)
    ) then
      raise exception 'Another booking is at that time' using errcode = '23505';
    end if;
    if b.package_id is not null and p_start >= coalesce(
      (select pk.expires_at from public.packages pk where pk.id = b.package_id),
      'infinity'::timestamptz
    ) then
      raise exception 'That is after the package runs out' using errcode = '23514';
    end if;
  end if;

  -- A time from the old fixed slots is let go.
  if b.availability_slot_id is not null then
    update public.availability_slots set is_booked = false where id = b.availability_slot_id;
  end if;

  update public.appointments
  set scheduled_at = p_start,
      availability_slot_id = null,
      moved_from = b.scheduled_at,
      moved_at = now(),
      moved_by = role,
      moves = b.moves + 1
  where id = b.id;

  -- Reminders follow the new time.
  delete from public.session_reminders r where r.appointment_id = b.id;

  return jsonb_build_object(
    'id', b.id,
    'token', (select t.token from private.booking_tokens t where t.appointment_id = b.id),
    'role', role,
    'scheduled_at', p_start,
    'moved_from', b.scheduled_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Cancelling after the expert moved it: as if early, for the client.
-- ---------------------------------------------------------------------------

create or replace function private.booking_decide_as(b public.appointments, p_role text, p_action text, p_done text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  is_client boolean := p_role = 'client';
  is_expert boolean := p_role = 'expert';
  planning boolean := p_done is null;
  ends_at timestamptz := b.scheduled_at + make_interval(mins => b.duration_minutes);
  -- A lesson of a package that has been paid for.
  of_package boolean := b.package_id is not null and b.payment_status = 'captured';
  -- The client may cancel as if early: in good time, or the expert moved it last.
  in_time boolean := now() <= b.scheduled_at - interval '24 hours' or b.moved_by = 'expert';
begin
  if not (is_client or is_expert) then
    raise exception 'This is not your booking' using errcode = '42501';
  end if;
  if p_action = 'approve' then
    if not is_expert or b.status <> 'pending' then
      raise exception 'Only the expert can confirm a pending request' using errcode = '42501';
    end if;
    if planning and now() >= b.scheduled_at then
      raise exception 'That time has passed' using errcode = '55000';
    end if;
    if b.payment_status = 'none' or of_package then
      return 'none';
    end if;
    if b.payment_status <> 'authorized' or (planning and b.hold_expires_at <= now()) then
      raise exception 'The hold on the card is no longer valid' using errcode = '55000';
    end if;
    return 'capture';
  elsif p_action = 'decline' then
    if not is_expert or b.status <> 'pending' then
      raise exception 'Only the expert can decline a pending request' using errcode = '42501';
    end if;
    if b.payment_status = 'awaiting' then
      raise exception 'This request has not been paid for yet' using errcode = '55000';
    end if;
    return case when b.payment_status = 'authorized' then 'release' else 'none' end;
  elsif p_action = 'cancel' then
    if is_expert then
      if b.status <> 'approved' then
        raise exception 'Decline a request instead of cancelling it' using errcode = '55000';
      end if;
    elsif b.status not in ('pending', 'approved') then
      raise exception 'This booking can no longer be cancelled' using errcode = '55000';
    end if;
    if planning and now() >= ends_at then
      raise exception 'This session has already ended' using errcode = '55000';
    end if;
    if b.payment_status in ('awaiting', 'authorized') then
      -- awaiting: nothing is held yet, but the open checkout must be closed.
      return 'release';
    elsif of_package then
      if b.status = 'approved' and b.payout_status <> 'due' then
        raise exception 'The expert has already been paid for this session' using errcode = '55000';
      end if;
      -- A request nobody confirmed, or the expert cancelling: the lesson goes back.
      if b.status = 'pending' or is_expert then
        return 'credit';
      end if;
      if p_done in ('credit', 'keep') then
        return p_done;
      end if;
      -- The client gets the lesson back up to 24 hours before the start.
      return case when in_time then 'credit' else 'keep' end;
    elsif b.payment_status = 'captured' then
      -- Money that has gone to the expert is never refunded from here.
      if b.payout_status <> 'due' then
        raise exception 'The expert has already been paid for this session' using errcode = '55000';
      end if;
      -- The expert cancelling always refunds.
      if is_expert then
        return 'refund';
      end if;
      if p_done in ('refund', 'keep') then
        return p_done;
      end if;
      -- The client gets a refund up to 24 hours before the start.
      return case when in_time then 'refund' else 'keep' end;
    end if;
    return 'none';
  elsif p_action = 'complete' then
    if b.status <> 'approved' or now() < b.scheduled_at - interval '15 minutes' then
      raise exception 'A session can be completed once it has started' using errcode = '55000';
    end if;
    return 'none';
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end;
$$;

-- ---------------------------------------------------------------------------
-- The booking as its pages see it: when and by whom it was last moved.
-- ---------------------------------------------------------------------------

create or replace function private.booking_view(b public.appointments)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', b.id,
    'token', (select t.token from private.booking_tokens t where t.appointment_id = b.id),
    'status', b.status,
    'payment_status', b.payment_status,
    'livemode', b.payment_livemode,
    'title', b.title,
    'note', b.description,
    'scheduled_at', b.scheduled_at,
    'ends_at', b.ends_at,
    'duration_minutes', b.duration_minutes,
    'price_cents', b.price_cents,
    'service_fee_cents', coalesce(b.service_fee_cents, 0),
    'refunded_cents', b.refunded_cents,
    'direct_price_cents', b.direct_price_cents,
    'direct_paid', b.direct_paid_at is not null,
    'currency', b.currency,
    'is_trial', b.is_trial,
    'auto_confirm', b.auto_confirm,
    'cancelled_by', b.cancelled_by,
    'hold_expires_at', b.hold_expires_at,
    'checkout_session', b.stripe_checkout_session_id,
    'user_id', b.user_id,
    'room_key', b.room_key,
    'external_call_url', b.external_call_url,
    'moved', case when b.moves > 0 then jsonb_build_object(
      'from', b.moved_from, 'at', b.moved_at, 'by', b.moved_by, 'count', b.moves
    ) end,
    'expert', (
      select jsonb_build_object(
        'id', e.id, 'user_id', e.user_id, 'handle', e.handle, 'name', u.full_name, 'email', u.email,
        'avatar_url', u.avatar_url, 'timezone', e.timezone, 'field', e.field,
        'contact_note', coalesce(p.contact_note, ''), 'pay_note', coalesce(p.pay_note, '')
      )
      from public.expert_profiles e
      join public.users u on u.id = e.user_id
      left join public.expert_private p on p.expert_id = e.id
      where e.id = b.expert_id
    ),
    'client', (
      select jsonb_build_object(
        'id', c.id, 'user_id', c.user_id, 'name', c.name, 'email', coalesce(b.booked_email, c.email), 'contact', c.contact
      )
      from public.clients c
      where c.id = b.client_id
    ),
    'service', (
      select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug)
      from public.services s
      where s.id = b.service_id
    ),
    'package', (
      select jsonb_build_object(
        'id', pk.id,
        'token', (select t.token from private.package_tokens t where t.package_id = pk.id),
        'status', pk.status,
        'lessons', pk.lessons,
        'left', case when pk.status = 'active' then private.package_left(pk) else 0 end,
        -- Which of the lessons this is, counting those that are used.
        'number', (
          select count(*)
          from public.appointments x
          where x.package_id = pk.id
            and private.lesson_counts(x)
            and (x.scheduled_at, x.id) <= (b.scheduled_at, b.id)
        ),
        'price_cents', pk.lessons * pk.lesson_cents,
        'service_fee_cents', pk.service_fee_cents,
        'lesson_cents', pk.lesson_cents,
        'expires_at', pk.expires_at
      )
      from public.packages pk
      where pk.id = b.package_id
    )
  );
$$;

revoke execute on function private.open_starts(public.expert_profiles, integer, date, integer, uuid) from public, anon, authenticated;
revoke execute on function public.move_times(uuid, date, integer) from public;
revoke execute on function public.booking_move(text, uuid, text, uuid, timestamptz) from public;
grant execute on function public.move_times(uuid, date, integer) to anon, authenticated;
-- Guarded by the server secret, like the other booking functions.
grant execute on function public.booking_move(text, uuid, text, uuid, timestamptz) to anon, authenticated;
