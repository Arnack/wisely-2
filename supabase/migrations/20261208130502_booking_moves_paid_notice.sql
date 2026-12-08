-- Moving a booking: a lesson paid by card (held or charged, a package's too) is
-- moved by its expert only to a time at least 24 hours away, so its client has
-- a day to see the new time and cancel in full if it does not suit them.
-- Free lessons, and those paid directly, move to any free time as before.
--
-- Same arguments and result; only the expert's branch gains the check.

create or replace function public.booking_move(p_secret text, p_id uuid, p_token text, p_actor_id uuid, p_start timestamptz)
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
    -- A lesson paid by card moves only to a time its client has a day to see, and to say no to.
    if b.payment_status in ('authorized', 'captured') and p_start < now() + interval '24 hours' then
      raise exception 'A paid booking moves to a time at least 24 hours away' using errcode = '55000';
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
