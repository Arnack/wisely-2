-- Sessions an expert adds themselves: for a time agreed by message, once or as
-- a weekly series. Nothing here goes through a card: such a session is either
-- paid to the expert directly or not charged for.
--
-- Additive only. The site that is live keeps working on this schema: it never
-- reads the new column, and booking_request keeps its arguments and its result.

alter table public.appointments
  -- Put in the schedule by the expert, not booked by the client.
  add column added_by_expert boolean not null default false;

-- What stands in the way of a session of the expert's own making at this time,
-- or 'free'. In a series, a day the expert has closed is left out; a single
-- session may be put anywhere, hours or not, because the expert chose it.
create function private.session_state(p_expert public.expert_profiles, p_start timestamptz, p_minutes integer, p_series boolean)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_start is null or p_start <= now() then 'past'
    when p_start > now() + interval '1 year' then 'far'
    when p_series and exists (
      select 1 from public.availability_overrides o
      where o.expert_id = p_expert.id
        and o.day = (p_start at time zone p_expert.timezone)::date
        and o.start_minute is null
    ) then 'day-off'
    when exists (
      select 1 from public.appointments a
      where a.expert_id = p_expert.id
        and a.status in ('pending', 'approved')
        and tstzrange(a.scheduled_at, a.ends_at) && tstzrange(p_start, p_start + make_interval(mins => p_minutes))
    ) then 'taken'
    else 'free'
  end;
$$;

-- For the form, before anything is added: which of these times could be taken.
create function public.session_times_check(p_secret text, p_actor_id uuid, p_starts timestamptz[], p_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  expert public.expert_profiles%rowtype;
begin
  select * into expert from public.expert_profiles e where e.user_id = p_actor_id;
  if not found then
    raise exception 'Set up your booking page first' using errcode = '42501';
  end if;
  if p_starts is null or coalesce(array_length(p_starts, 1), 0) not between 1 and 26
    or p_minutes is null or p_minutes not between 10 and 480 then
    raise exception 'Between one and 26 times, of 10 minutes to 8 hours' using errcode = '23514';
  end if;

  return (
    select jsonb_agg(
      jsonb_build_object(
        'starts_at', s.at,
        'state', private.session_state(expert, s.at, p_minutes, array_length(p_starts, 1) > 1)
      )
      order by s.n
    )
    from unnest(p_starts) with ordinality as s(at, n)
  );
end;
$$;

-- Add one session, or one for each time given (a weekly series), for a client
-- of the expert's: one they have, or a new one made here. The expert is
-- p_actor_id, the person signed in, as the server found them.
--
-- A session is confirmed as it is added. It carries no card payment: p_price_cents
-- is what the client owes the expert directly, and 0 means no charge. Times that
-- clash with a booking, and in a series days the expert has closed, are left out
-- and named in the answer; the rest are added. Each session has a secret link of
-- its own for the client, handed back to the server to send or show.
create function public.session_add(
  p_secret text,
  p_actor_id uuid,
  p_client_id uuid,
  p_name text,
  p_email text,
  p_contact text,
  p_service_id uuid,
  p_title text,
  p_minutes integer,
  p_starts timestamptz[],
  p_price_cents integer,
  p_call_url text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  expert public.expert_profiles%rowtype;
  svc public.services%rowtype;
  client public.clients%rowtype;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_email text := private.clean_email(p_email);
  v_contact text := left(btrim(coalesce(p_contact, '')), 120);
  v_title text := left(btrim(coalesce(p_title, '')), 120);
  v_url text := nullif(btrim(coalesce(p_call_url, '')), '');
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 2000), '');
  v_minutes integer;
  v_price integer;
  series boolean;
  s timestamptz;
  state text;
  new_id uuid;
  new_token text;
  added jsonb := '[]'::jsonb;
  skipped jsonb := '[]'::jsonb;
begin
  select * into expert from public.expert_profiles e where e.user_id = p_actor_id;
  if not found then
    raise exception 'Set up your booking page first' using errcode = '42501';
  end if;

  if p_starts is null or coalesce(array_length(p_starts, 1), 0) not between 1 and 26 then
    raise exception 'Between one and 26 sessions at a time' using errcode = '23514';
  end if;
  series := array_length(p_starts, 1) > 1;

  -- The same lock as a booking by link, so the two never take one time.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || expert.id::text, 0));

  -- What it is: one of the expert's lesson types, or a one-off with a name and a length of its own.
  if p_service_id is not null then
    select * into svc from public.services x where x.id = p_service_id and x.expert_id = expert.id;
    if not found then
      raise exception 'That is not one of your lesson types' using errcode = '23514';
    end if;
    v_title := svc.name;
    v_minutes := svc.duration_minutes;
    v_price := coalesce(p_price_cents, svc.price_cents);
  else
    if v_title = '' then
      raise exception 'Give the session a name' using errcode = '23514';
    end if;
    if p_minutes is null or p_minutes not between 10 and 480 or p_minutes % 5 <> 0 then
      raise exception 'A session lasts 10 minutes to 8 hours, on the five minutes' using errcode = '23514';
    end if;
    v_minutes := p_minutes;
    v_price := coalesce(p_price_cents, 0);
  end if;
  if v_price not between 0 and 100000 then
    raise exception 'A price is between nothing and $1,000' using errcode = '23514';
  end if;
  if v_url is not null and not (v_url ~ '^https://[^[:space:]]+$' and char_length(v_url) between 12 and 500) then
    raise exception 'A call link starts with https://' using errcode = '23514';
  end if;

  -- Who it is for.
  if p_client_id is not null then
    select * into client from public.clients c where c.id = p_client_id and c.expert_id = expert.id;
    if not found then
      raise exception 'That is not one of your clients' using errcode = '23514';
    end if;
  else
    if v_name = '' then
      raise exception 'The client''s name is needed' using errcode = '23514';
    end if;
    if v_email is not null then
      select * into client from public.clients c where c.expert_id = expert.id and c.email = v_email;
    end if;
    if client.id is null then
      insert into public.clients (expert_id, name, email, contact)
      values (expert.id, v_name, v_email, v_contact)
      returning * into client;
    end if;
  end if;
  if client.user_id = expert.user_id or exists (
    select 1 from public.users u
    where u.id = expert.user_id and client.email is not null and private.clean_email(u.email) = client.email
  ) then
    raise exception 'You cannot book yourself' using errcode = '23514';
  end if;

  foreach s in array p_starts loop
    state := private.session_state(expert, s, v_minutes, series);
    if state <> 'free' then
      skipped := skipped || jsonb_build_object('starts_at', s, 'reason', state);
      continue;
    end if;

    begin
      insert into public.appointments (
        user_id, expert_id, client_id, service_id, title, description, scheduled_at, duration_minutes, status,
        price_cents, payment_status, is_trial, auto_confirm, booked_email, direct_price_cents,
        external_call_url, added_by_expert
      )
      values (
        client.user_id, expert.id, client.id, svc.id, v_title, v_note, s, v_minutes, 'approved',
        0, 'none', false, true, client.email, nullif(v_price, 0),
        v_url, true
      )
      returning id into new_id;
    exception when exclusion_violation then
      -- Two of the times given overlap each other.
      skipped := skipped || jsonb_build_object('starts_at', s, 'reason', 'taken');
      continue;
    end;

    new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into private.booking_tokens (appointment_id, token) values (new_id, new_token);
    added := added || jsonb_build_object('id', new_id, 'token', new_token, 'starts_at', s);
  end loop;

  return jsonb_build_object(
    'client_id', client.id,
    'minutes', v_minutes,
    'added', added,
    'skipped', skipped
  );
end;
$$;

-- A booking by link, as before, with one change: the limit of ten upcoming
-- bookings counts only what the client booked, not what their expert added.
create or replace function public.booking_request(
  p_secret text,
  p_expert_id uuid,
  p_service_id uuid,
  p_start timestamptz,
  p_user_id uuid,
  p_name text,
  p_email text,
  p_contact text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  expert public.expert_profiles%rowtype;
  svc public.services%rowtype;
  booker public.users%rowtype;
  client public.clients%rowtype;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_email text := private.clean_email(p_email);
  v_contact text := left(btrim(coalesce(p_contact, '')), 120);
  terms jsonb;
  price integer;
  paid boolean;
  auto boolean;
  fee integer := 0;
  service integer := 0;
  new_status text;
  new_id uuid;
  new_token text;
begin
  select * into expert from public.expert_profiles e where e.id = p_expert_id;
  if not found then
    raise exception 'No such expert' using errcode = '23514';
  end if;

  -- One booking at a time per expert, so two people cannot take the same time.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || p_expert_id::text, 0));

  select * into svc
  from public.services s
  where s.id = p_service_id and s.expert_id = p_expert_id and s.is_active;
  if not found then
    raise exception 'That is not offered any more' using errcode = '23514';
  end if;

  if p_user_id is not null then
    select * into booker from public.users u where u.id = p_user_id;
    if not found then
      raise exception 'No such person' using errcode = '23514';
    end if;
    if booker.id = expert.user_id then
      raise exception 'You cannot book yourself' using errcode = '23514';
    end if;
    -- The account's own address, not one typed into the form.
    v_email := coalesce(private.clean_email(booker.email), v_email);
  else
    if v_name = '' then
      raise exception 'Your name is needed' using errcode = '23514';
    end if;
    if v_email is null then
      raise exception 'An email address is needed' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.users u where u.id = expert.user_id and private.clean_email(u.email) = v_email
    ) then
      raise exception 'You cannot book yourself' using errcode = '23514';
    end if;
  end if;

  if p_start is null or not exists (
    select 1
    from public.open_times(p_expert_id, p_service_id, (p_start at time zone expert.timezone)::date, 1) as t
    where t.starts_at = p_start
  ) then
    raise exception 'That time is no longer open' using errcode = '23505';
  end if;

  -- The client record. A guest never changes the name or the notes of one that exists.
  if p_user_id is not null then
    select * into client from public.clients c where c.id = private.client_for_user(p_expert_id, p_user_id);
  else
    select * into client from public.clients c where c.expert_id = p_expert_id and c.email = v_email;
    if not found then
      insert into public.clients (expert_id, name, email, contact)
      values (p_expert_id, v_name, v_email, v_contact)
      returning * into client;
    end if;
  end if;
  if v_contact <> '' and client.contact = '' then
    update public.clients c set contact = v_contact where c.id = client.id;
  end if;

  -- No account is needed to book, so a few limits keep a calendar from being filled with junk.
  if (
    select count(*) from public.appointments a
    where a.client_id = client.id and a.status in ('pending', 'approved') and a.scheduled_at > now()
      and not a.added_by_expert
  ) >= 10 then
    raise exception 'You already have ten upcoming bookings here' using errcode = '54000';
  end if;
  if p_user_id is null and (
    (
      select count(*) from public.appointments a
      where a.expert_id = p_expert_id and a.user_id is null
        and a.created_at > now() - interval '1 hour' and a.status = 'pending'
    ) >= 6
    or (
      select count(*) from public.appointments a
      where a.expert_id = p_expert_id and a.user_id is null and a.created_at > now() - interval '1 hour'
    ) >= 30
  ) then
    raise exception 'Too many requests right now. Try again in a little while.' using errcode = '54000';
  end if;

  if svc.newcomers_only and private.client_has_booked(client.id) then
    raise exception 'This one is for a first booking. Pick another.' using errcode = '23514';
  end if;

  terms := private.expert_terms(p_expert_id, live);
  price := svc.price_cents;
  paid := svc.pay_online and price > 0 and coalesce((terms ->> 'active')::boolean, false);

  if paid then
    -- The percentage, rounded to the cent, plus the fixed part; never more than half the price.
    fee := least(
      ((price::bigint * (terms ->> 'bps')::integer + 5000) / 10000)::integer + coalesce((terms ->> 'fixed_cents')::integer, 0),
      price / 2
    );
    service := private.service_fee_cents();
  end if;

  auto := expert.confirm_mode = 'instant';
  new_status := case when auto and not paid then 'approved' else 'pending' end;

  insert into public.appointments (
    user_id, expert_id, client_id, service_id, title, description, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode, hold_expires_at,
    fee_bps, fee_fixed_cents, expert_cents, service_fee_cents,
    is_trial, auto_confirm, booked_email, direct_price_cents
  )
  values (
    p_user_id, p_expert_id, client.id, svc.id, svc.name, nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
    p_start, svc.duration_minutes, new_status,
    case when paid then price else 0 end,
    case when paid then 'awaiting' else 'none' end,
    case when paid then live end,
    case when paid then now() + interval '45 minutes' end,
    case when paid then (terms ->> 'bps')::integer end,
    case when paid then coalesce((terms ->> 'fixed_cents')::integer, 0) end,
    case when paid then price - fee end,
    case when paid then service end,
    svc.newcomers_only, auto, v_email,
    case when not paid and price > 0 then price end
  )
  returning id into new_id;

  new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into private.booking_tokens (appointment_id, token) values (new_id, new_token);

  return jsonb_build_object(
    'id', new_id,
    'token', new_token,
    'status', new_status,
    'paid', paid,
    'trial', svc.newcomers_only,
    'auto_confirm', auto,
    'price_cents', case when paid then price else 0 end,
    'service_fee_cents', service,
    'charged_cents', case when paid then price + service else 0 end,
    'expert_cents', case when paid then price - fee else 0 end,
    'direct_price_cents', case when not paid and price > 0 then price end,
    'currency', 'usd',
    'minutes', svc.duration_minutes,
    'scheduled_at', p_start,
    'client_id', client.id
  );
end;
$$;

revoke execute on function private.session_state(public.expert_profiles, timestamptz, integer, boolean) from public, anon, authenticated;
revoke execute on function public.session_times_check(text, uuid, timestamptz[], integer) from public;
revoke execute on function public.session_add(text, uuid, uuid, text, text, text, uuid, text, integer, timestamptz[], integer, text, text) from public;

-- Guarded by the server secret, like the other booking functions.
grant execute on function public.session_times_check(text, uuid, timestamptz[], integer) to anon, authenticated;
grant execute on function public.session_add(text, uuid, uuid, text, text, text, uuid, text, integer, timestamptz[], integer, text, text) to anon, authenticated;
