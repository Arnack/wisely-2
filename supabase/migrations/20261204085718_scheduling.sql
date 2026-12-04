-- Scheduling: the site turns from a directory with hand-made slots into a
-- booking page per expert, in the manner of cal.com.
--
--   * an expert has a handle (speakpick.com/<handle>), a time zone, weekly
--     hours with exceptions for single days, and a few lesson types, each with
--     its own length and price;
--   * open times are worked out here from those, never stored;
--   * anyone can book, with or without an account. A booking belongs to a
--     client record of the expert's (the start of a small CRM); a guest reaches
--     their booking through a secret link;
--   * a booking is confirmed at once or after the expert's approval, as the
--     expert chooses;
--   * nothing is fenced in: a lesson can be paid for directly, held on any
--     call link, and both sides see how to reach each other.
--
-- The site that is live while this is applied keeps working: nothing it calls
-- changes its arguments or its result. The old slots and booking_create stay
-- until the new pages are out.

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- The expert's booking page settings.
-- ---------------------------------------------------------------------------

-- A handle is the path of a booking page, so it must never be a path the site
-- uses or may come to use.
create function private.valid_handle(p_handle text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_handle ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'
    and p_handle !~ '--'
    and p_handle <> all (array[
      -- paths of the site
      'login', 'signup', 'welcome', 'appointments', 'billing', 'call', 'call-demo', 'customer', 'dashboard',
      'expert', 'experts', 'test-call', 'privacy', 'terms', 'api', 'auth', 'join',
      -- paths that are redirected elsewhere
      'club', 'talks', 'talk', 'calendar', 'friends', 'people', 'plans', 'progress', 'reports', 'settings',
      'admin', 'lab', 'zh-hans',
      -- kept for later
      'about', 'help', 'support', 'contact', 'pricing', 'blog', 'docs', 'legal', 'static', 'assets', 'public',
      'favicon', 'robots', 'sitemap', 'manifest', 'icon', 'apple-icon', 'opengraph-image', 'home', 'index',
      'new', 'edit', 'account', 'accounts', 'user', 'users', 'tutor', 'tutors', 'teacher', 'teachers',
      'student', 'students', 'lesson', 'lessons', 'session', 'sessions', 'book', 'booking', 'bookings',
      'schedule', 'hours', 'clients', 'client', 'payouts', 'payout', 'pay', 'checkout', 'stripe', 'webhook',
      'webhooks', 'www', 'mail', 'email', 'app', 'speakpick', 'speak-pick', 'wisely', 'yuyin', 'null',
      'undefined', 'true', 'false', 'root', 'system', 'official', 'security', 'status', 'room', 'rooms',
      'meet', 'meeting', 'zoom', 'search', 'explore', 'discover', 'find', 'invite', 'link', 'links', 'setup'
    ]);
$$;

-- A time zone by its IANA name ("Europe/Berlin"), and one the database knows.
create function private.valid_timezone(p_zone text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_zone is null or p_zone !~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$' then
    return false;
  end if;
  perform now() at time zone p_zone;
  return true;
exception when others then
  return false;
end;
$$;

alter table public.expert_profiles
  add column handle text,
  add column timezone text not null default 'UTC',
  -- instant: a booking is confirmed when it is made (and paid for, if it is paid online).
  -- approval: the expert confirms each request.
  add column confirm_mode text not null default 'instant' check (confirm_mode in ('instant', 'approval')),
  add column min_notice_minutes integer not null default 240 check (min_notice_minutes between 0 and 20160),
  add column horizon_days integer not null default 60 check (horizon_days between 1 and 365),
  add column buffer_minutes integer not null default 0 check (buffer_minutes between 0 and 120),
  -- room: the call room on this site. link: the expert's own link, kept in expert_private.
  add column call_place text not null default 'room' check (call_place in ('room', 'link')),
  -- Shown in the public directory. The booking page works either way.
  add column listed boolean not null default false;

alter table public.expert_profiles
  add constraint expert_profiles_handle_valid check (private.valid_handle(handle)),
  add constraint expert_profiles_timezone_valid check (private.valid_timezone(timezone));

create unique index expert_profiles_handle_key on public.expert_profiles (handle);

-- A free handle made from a name: "Anna Ivanova" gives anna-ivanova, or
-- anna-ivanova-3f9c1 when that is taken.
create function private.new_handle(p_name text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  base text := btrim(left(btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '-'), 22), '-');
  candidate text;
begin
  if private.valid_handle(base) and not exists (select 1 from public.expert_profiles e where e.handle = base) then
    return base;
  end if;
  if char_length(base) < 2 then
    base := 'tutor';
  end if;
  loop
    candidate := base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    exit when private.valid_handle(candidate)
      and not exists (select 1 from public.expert_profiles e where e.handle = candidate);
  end loop;
  return candidate;
end;
$$;

create function private.fill_expert_handle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.handle is null then
    new.handle := private.new_handle((select u.full_name from public.users u where u.id = new.user_id));
  end if;
  return new;
end;
$$;

create trigger expert_profiles_fill_handle
  before insert on public.expert_profiles
  for each row execute function private.fill_expert_handle();

do $$
declare
  r record;
begin
  for r in
    select e.id, u.full_name
    from public.expert_profiles e
    join public.users u on u.id = e.user_id
    where e.handle is null
    order by e.created_at
  loop
    update public.expert_profiles set handle = private.new_handle(r.full_name) where id = r.id;
  end loop;
end $$;

alter table public.expert_profiles alter column handle set not null;

-- Profiles that exist today stay in the directory; new ones choose.
update public.expert_profiles set listed = true;

-- What only the expert sees of their own settings. expert_profiles is readable
-- by everyone, so a personal call link cannot live there.
create table public.expert_private (
  expert_id uuid primary key references public.expert_profiles (id) on delete cascade,
  -- Where lessons are held when call_place is 'link': Zoom, Meet or anything else.
  call_link text check (call_link ~ '^https://[^[:space:]]+$' and char_length(call_link) between 12 and 500),
  -- Shown to a client once their booking is confirmed: how to reach the expert, how to pay them directly.
  contact_note text not null default '' check (char_length(contact_note) <= 300),
  pay_note text not null default '' check (char_length(pay_note) <= 500),
  updated_at timestamptz not null default now()
);

create trigger expert_private_touch_updated_at
  before update on public.expert_private
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Lesson types.
-- ---------------------------------------------------------------------------

create table public.services (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- The last part of the lesson type's own link: speakpick.com/<handle>/<slug>.
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 40),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 300),
  duration_minutes integer not null check (duration_minutes between 15 and 240 and duration_minutes % 5 = 0),
  price_cents integer not null default 0 check (price_cents between 0 and 100000),
  -- true: paid by card through the site when the expert can be paid.
  -- false: the price is shown, and the two settle it between themselves.
  pay_online boolean not null default true,
  -- A trial: only for someone who has not booked this expert before. Works while the expert is on Pro.
  newcomers_only boolean not null default false,
  is_active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (expert_id, slug),
  constraint services_online_price check (not pay_online or price_cents = 0 or price_cents >= private.min_paid_cents())
);

create index services_expert_idx on public.services (expert_id, position);

create function private.limit_services()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.services s where s.expert_id = new.expert_id) >= 20 then
    raise exception 'Twenty lesson types is the most' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger services_limit
  before insert on public.services
  for each row execute function private.limit_services();

create trigger services_touch_updated_at
  before update on public.services
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Hours: a weekly pattern, and single days that differ from it. Minutes count
-- from midnight in the expert's time zone.
-- ---------------------------------------------------------------------------

create table public.availability_rules (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- 1 is Monday, 7 is Sunday.
  weekday smallint not null check (weekday between 1 and 7),
  start_minute integer not null,
  end_minute integer not null,
  check (
    start_minute between 0 and 1435 and end_minute between 5 and 1440
    and start_minute < end_minute and start_minute % 5 = 0 and end_minute % 5 = 0
  ),
  constraint availability_rules_no_overlap
    exclude using gist (expert_id with =, weekday with =, int4range(start_minute, end_minute) with &&)
);

-- A day with rows here follows them instead of the weekly pattern. A row with
-- no minutes closes the day.
create table public.availability_overrides (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  day date not null,
  start_minute integer,
  end_minute integer,
  check ((start_minute is null) = (end_minute is null)),
  check (
    start_minute is null
    or (
      start_minute between 0 and 1435 and end_minute between 5 and 1440
      and start_minute < end_minute and start_minute % 5 = 0 and end_minute % 5 = 0
    )
  ),
  constraint availability_overrides_no_overlap
    exclude using gist (
      expert_id with =,
      day with =,
      int4range(coalesce(start_minute, 0), coalesce(end_minute, 1440)) with &&
    )
);

-- ---------------------------------------------------------------------------
-- Clients: the people who book an expert, with or without an account.
-- ---------------------------------------------------------------------------

-- An email address in the one form it is kept in, or null when it is not one.
create function private.clean_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(btrim(p_email)) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and char_length(btrim(p_email)) <= 254
      then lower(btrim(p_email))
  end;
$$;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- The client's account, once they have one and it is known to be theirs.
  user_id uuid references public.users (id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- (Written so it cannot come out null: an address that is not one is refused, not let through.)
  email text check (email is null or private.clean_email(email) is not distinct from email),
  -- A phone number or a messenger name, if the client left one.
  contact text not null default '' check (char_length(contact) <= 120),
  -- The expert's own notes. Never shown to the client.
  notes text not null default '' check (char_length(notes) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index clients_expert_user_key on public.clients (expert_id, user_id) where user_id is not null;
create unique index clients_expert_email_key on public.clients (expert_id, email) where email is not null;

create function private.tidy_client()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.email := nullif(lower(btrim(new.email)), '');
  new.contact := btrim(coalesce(new.contact, ''));
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger clients_tidy
  before insert or update on public.clients
  for each row execute function private.tidy_client();

-- The client record of a signed-in person with an expert, made if there is none.
-- A record a guest left under the same address becomes theirs only when the
-- account's address is confirmed.
create function private.client_for_user(p_expert_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_id uuid;
  person public.users%rowtype;
  mail text;
  confirmed boolean;
begin
  select c.id into found_id from public.clients c where c.expert_id = p_expert_id and c.user_id = p_user_id;
  if found_id is not null then
    return found_id;
  end if;

  select * into person from public.users u where u.id = p_user_id;
  mail := private.clean_email(person.email);
  confirmed := exists (select 1 from auth.users a where a.id = p_user_id and a.email_confirmed_at is not null);

  if mail is not null and confirmed then
    update public.clients c set user_id = p_user_id
    where c.expert_id = p_expert_id and c.user_id is null and c.email = mail
    returning c.id into found_id;
    if found_id is not null then
      return found_id;
    end if;
  end if;

  insert into public.clients (expert_id, user_id, name, email)
  values (
    p_expert_id,
    p_user_id,
    coalesce(nullif(btrim(person.full_name), ''), 'Client'),
    case
      when exists (select 1 from public.clients c where c.expert_id = p_expert_id and c.email = mail) then null
      else mail
    end
  )
  returning id into found_id;
  return found_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Bookings learn about clients, lesson types and calls held elsewhere.
-- ---------------------------------------------------------------------------

alter table public.appointments
  -- Null for a guest: someone who booked without an account.
  alter column user_id drop not null,
  -- A client with bookings cannot be removed. (Checked at the end of the statement, so
  -- removing an expert, which takes their clients and bookings together, still works.)
  add column client_id uuid references public.clients (id),
  add column service_id uuid references public.services (id) on delete set null,
  -- scheduled_at plus the length. Kept by the triggers; the overlap rule below needs it as a column.
  add column ends_at timestamptz,
  -- The call room's key. The signalling channel is named after it, so knowing a booking's id is not enough to join.
  add column room_key text not null default replace(gen_random_uuid()::text, '-', ''),
  -- Set when the lesson is held elsewhere (Zoom, Meet...). Null means the room on this site.
  add column external_call_url text
    check (external_call_url ~ '^https://[^[:space:]]+$' and char_length(external_call_url) between 12 and 500),
  -- The expert confirms bookings at once: a paid one is charged as soon as the card is held.
  add column auto_confirm boolean not null default false,
  -- The address typed when booking. An account with this address, once confirmed, can take the booking over.
  add column booked_email text,
  -- What went back to the client when a paid booking was refunded.
  add column refunded_cents integer check (refunded_cents >= 0),
  -- A lesson paid for directly: the price shown when booking, and when the expert marked it as paid.
  add column direct_price_cents integer check (direct_price_cents between 0 and 100000),
  add column direct_paid_at timestamptz;

-- Bring the bookings that exist up to date, without the update trigger second-guessing it.
alter table public.appointments disable trigger appointments_guard_update;

update public.appointments set ends_at = scheduled_at + make_interval(mins => duration_minutes);

-- A confirmed session whose call has closed took place. Saying so also lets the
-- overlap rule below stand: old slots could overlap, and a few past bookings do.
update public.appointments set status = 'completed'
where status = 'approved' and ends_at < now() - interval '30 minutes';

insert into public.clients (expert_id, user_id, name, email)
select distinct on (a.expert_id, a.user_id)
  a.expert_id, a.user_id, coalesce(nullif(btrim(u.full_name), ''), 'Client'), private.clean_email(u.email)
from public.appointments a
join public.users u on u.id = a.user_id
order by a.expert_id, a.user_id
on conflict do nothing;

-- Anyone left out by a clash of addresses gets a record without one.
insert into public.clients (expert_id, user_id, name)
select distinct on (a.expert_id, a.user_id)
  a.expert_id, a.user_id, coalesce(nullif(btrim(u.full_name), ''), 'Client')
from public.appointments a
join public.users u on u.id = a.user_id
where not exists (select 1 from public.clients c where c.expert_id = a.expert_id and c.user_id = a.user_id)
order by a.expert_id, a.user_id;

update public.appointments a set client_id = c.id
from public.clients c
where c.expert_id = a.expert_id and c.user_id = a.user_id;

alter table public.appointments enable trigger appointments_guard_update;

alter table public.appointments
  alter column client_id set not null,
  alter column ends_at set not null;

-- One expert, one booking at a time: requests and confirmed bookings never overlap.
alter table public.appointments
  add constraint appointments_no_overlap
  exclude using gist (expert_id with =, tstzrange(scheduled_at, ends_at) with &&)
  where (status in ('pending', 'approved'));

create index appointments_client_idx on public.appointments (client_id, scheduled_at);

-- One live trial per client. (The older rule, per account, stays beside it.)
create unique index appointments_one_trial_per_client_idx
  on public.appointments (client_id)
  where is_trial and status in ('pending', 'approved', 'completed');

-- The secret links guests manage their bookings by. Kept out of appointments:
-- the expert reads that table, and a guest's link also cancels in the guest's name.
create table private.booking_tokens (
  appointment_id uuid primary key references public.appointments (id) on delete cascade,
  token text not null unique
);

revoke all on table private.booking_tokens from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers.
-- ---------------------------------------------------------------------------

-- The client has a request, a confirmed or a past booking with their expert.
create function private.client_has_booked(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appointments a
    where a.client_id = p_client_id and a.status in ('pending', 'approved', 'completed')
  );
$$;

-- The expert's own call link, when their lessons are held there.
create function private.call_link_for(p_expert_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.call_link
  from public.expert_profiles e
  join public.expert_private p on p.expert_id = e.id
  where e.id = p_expert_id and e.call_place = 'link';
$$;

-- ---------------------------------------------------------------------------
-- The two booking triggers: as before, plus the end time, the client record of
-- a booking made the old way, and the outside call link on confirmation.
-- ---------------------------------------------------------------------------

create or replace function private.prepare_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  slot public.availability_slots%rowtype;
begin
  if not private.is_server_call() and (select auth.uid()) is not null and exists (
    select 1
    from public.expert_profiles e
    where e.id = new.expert_id and e.payouts_ready and coalesce(e.hourly_rate, 0) > 0
  ) then
    raise exception 'This expert takes paid bookings. Book through the site.' using errcode = '42501';
  end if;

  if new.availability_slot_id is not null and new.status in ('pending', 'approved') then
    select * into slot
    from public.availability_slots s
    where s.id = new.availability_slot_id
    for update;

    if not found or slot.expert_id <> new.expert_id then
      raise exception 'That time does not belong to this expert' using errcode = '23514';
    end if;

    if slot.is_booked then
      raise exception 'That time is already booked' using errcode = '23505';
    end if;

    new.scheduled_at := slot.start_time;
    new.duration_minutes := greatest(1, (extract(epoch from (slot.end_time - slot.start_time)) / 60)::integer);

    update public.availability_slots set is_booked = true where id = slot.id;
  end if;

  new.ends_at := new.scheduled_at + make_interval(mins => new.duration_minutes);

  if new.client_id is null and new.user_id is not null then
    new.client_id := private.client_for_user(new.expert_id, new.user_id);
  end if;

  if new.status = 'approved' then
    new.meeting_room_name := 'appointment-' || new.id;
    new.meeting_url := '/call/' || new.meeting_room_name || '?appointmentId=' || new.id;
    new.external_call_url := coalesce(new.external_call_url, private.call_link_for(new.expert_id));
  end if;

  return new;
end;
$$;

create or replace function private.guard_appointment_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  by_customer boolean;
  by_expert boolean;
begin
  if not private.is_server_call() and uid is not null then
    by_customer := old.user_id is not null and old.user_id = uid;
    by_expert := exists (
      select 1 from public.expert_profiles e where e.id = old.expert_id and e.user_id = uid
    );

    -- A booking with money on it changes only through the server. Its expert
    -- may still say where it is held, which is not a change of its state.
    if old.payment_status <> 'none' and (new.status is distinct from old.status or not by_expert) then
      raise exception 'A paid booking is changed through the site' using errcode = '42501';
    end if;

    if new.status is distinct from old.status then
      if not (
        (by_expert and old.status = 'pending' and new.status in ('approved', 'declined'))
        or (by_customer and old.status = 'pending' and new.status = 'cancelled')
        or ((by_expert or by_customer) and old.status = 'approved' and new.status in ('completed', 'cancelled'))
      ) then
        raise exception 'A booking cannot go from % to % here', old.status, new.status
          using errcode = '42501';
      end if;
    end if;

    -- Where the lesson is held and whether it was paid for directly are the expert's to say.
    if (
      new.external_call_url is distinct from old.external_call_url
      or new.direct_paid_at is distinct from old.direct_paid_at
    ) and not by_expert then
      raise exception 'Only the expert sets this' using errcode = '42501';
    end if;
  end if;

  new.ends_at := new.scheduled_at + make_interval(mins => new.duration_minutes);

  if new.status = 'approved' and old.status <> 'approved' then
    new.meeting_room_name := 'appointment-' || new.id;
    new.meeting_url := '/call/' || new.meeting_room_name || '?appointmentId=' || new.id;
    new.external_call_url := coalesce(new.external_call_url, private.call_link_for(new.expert_id));
  end if;

  if new.status in ('declined', 'cancelled')
    and old.status in ('pending', 'approved')
    and old.availability_slot_id is not null
  then
    update public.availability_slots set is_booked = false where id = old.availability_slot_id;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Open times.
-- ---------------------------------------------------------------------------

-- The times a lesson of this type can start, from p_from for p_days days of the
-- expert's calendar. Anyone may ask. It reads the hours, the bookings already
-- made (with the expert's gap between them), how far ahead and how late a
-- booking may be made; it says nothing about who booked what.
--
-- Starts fall on the half hour (the quarter, for a lesson of 15 minutes),
-- counted from the start of each stretch of hours.
create function public.open_times(p_expert_id uuid, p_service_id uuid, p_from date, p_days integer default 31)
returns table (starts_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_expert public.expert_profiles%rowtype;
  v_service public.services%rowtype;
  v_days integer := least(greatest(coalesce(p_days, 31), 1), 62);
  v_step integer;
  v_length interval;
  v_gap interval;
  v_earliest timestamptz;
  v_latest timestamptz;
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

  v_step := case when v_service.duration_minutes <= 15 then 15 else 30 end;
  v_length := make_interval(mins => v_service.duration_minutes);
  v_gap := make_interval(mins => v_expert.buffer_minutes);
  v_earliest := now() + make_interval(mins => v_expert.min_notice_minutes);
  v_latest := now() + make_interval(days => v_expert.horizon_days);

  return query
  with days as (
    select (p_from + i)::date as d from generate_series(0, v_days - 1) as i
  ),
  stretches as (
    select d.d, o.start_minute as sm, o.end_minute as em
    from days d
    join public.availability_overrides o on o.expert_id = p_expert_id and o.day = d.d
    where o.start_minute is not null
    union all
    select d.d, r.start_minute, r.end_minute
    from days d
    join public.availability_rules r on r.expert_id = p_expert_id and r.weekday = extract(isodow from d.d)::integer
    where not exists (
      select 1 from public.availability_overrides o where o.expert_id = p_expert_id and o.day = d.d
    )
  ),
  starts as (
    select distinct
      (s.d::timestamp + make_interval(mins => m)) as local_start,
      (s.d::timestamp + make_interval(mins => m)) at time zone v_expert.timezone as start_at
    from stretches s
    cross join lateral generate_series(s.sm, s.em - v_service.duration_minutes, v_step) as m
  )
  select c.start_at
  from starts c
  -- A wall-clock time that does not exist that day (clocks going forward) is skipped.
  where (c.start_at at time zone v_expert.timezone) = c.local_start
    and c.start_at >= v_earliest
    and c.start_at < v_latest
    and not exists (
      select 1
      from public.appointments a
      where a.expert_id = p_expert_id
        and a.status in ('pending', 'approved')
        and a.scheduled_at < c.start_at + v_length + v_gap
        and a.ends_at > c.start_at - v_gap
    )
  order by c.start_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- What the expert calls, signed in: saving hours.
-- ---------------------------------------------------------------------------

-- Replace the weekly hours, and set the time zone they are in.
-- p_rules: [{"weekday": 1, "start": 540, "end": 1020}, ...]
create function public.hours_save(p_timezone text, p_rules jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  eid uuid;
begin
  select e.id into eid from public.expert_profiles e where e.user_id = uid;
  if uid is null or eid is null then
    raise exception 'Set up your booking page first' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rules) is distinct from 'array' or jsonb_array_length(p_rules) > 42 then
    raise exception 'Hours are a list of at most 42 stretches' using errcode = '22023';
  end if;

  update public.expert_profiles set timezone = p_timezone where id = eid;

  delete from public.availability_rules r where r.expert_id = eid;
  insert into public.availability_rules (expert_id, weekday, start_minute, end_minute)
  select eid, (r ->> 'weekday')::smallint, (r ->> 'start')::integer, (r ->> 'end')::integer
  from jsonb_array_elements(p_rules) as r;
end;
$$;

-- Set one day's hours apart from the weekly pattern.
-- p_ranges: null puts the day back on the weekly pattern, [] closes it,
-- [{"start": 600, "end": 780}, ...] gives it hours of its own.
create function public.override_save(p_day date, p_ranges jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  eid uuid;
begin
  select e.id into eid from public.expert_profiles e where e.user_id = uid;
  if uid is null or eid is null then
    raise exception 'Set up your booking page first' using errcode = '42501';
  end if;
  if p_day is null or p_day < current_date - 1 or p_day > current_date + 400 then
    raise exception 'That day is out of range' using errcode = '22023';
  end if;

  delete from public.availability_overrides o where o.expert_id = eid and o.day = p_day;

  if p_ranges is null or jsonb_typeof(p_ranges) = 'null' then
    return;
  end if;
  if jsonb_typeof(p_ranges) <> 'array' or jsonb_array_length(p_ranges) > 6 then
    raise exception 'A day has at most 6 stretches' using errcode = '22023';
  end if;

  if jsonb_array_length(p_ranges) = 0 then
    insert into public.availability_overrides (expert_id, day) values (eid, p_day);
  else
    insert into public.availability_overrides (expert_id, day, start_minute, end_minute)
    select eid, p_day, (r ->> 'start')::integer, (r ->> 'end')::integer
    from jsonb_array_elements(p_ranges) as r;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Deciding what may be done to a booking. The rules are the ones from
-- paid_sessions; they now go by the part a person plays (client or expert), so
-- that a guest, who has no account to compare, can be the client too.
-- ---------------------------------------------------------------------------

-- The part p_actor plays in a booking. Raises when they play none.
create function private.booking_role(b public.appointments, p_expert_user uuid, p_actor uuid)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_actor is not null and p_expert_user = p_actor then
    return 'expert';
  end if;
  -- A guest's booking has no account on it, and so nobody is its client by account.
  if p_actor is not null and b.user_id is not null and b.user_id = p_actor then
    return 'client';
  end if;
  raise exception 'This is not your booking' using errcode = '42501';
end;
$$;

create function private.booking_decide_as(b public.appointments, p_role text, p_action text, p_done text)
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
    if b.payment_status = 'none' then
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
      return case when now() <= b.scheduled_at - interval '24 hours' then 'refund' else 'keep' end;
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

-- The old entry point, by account. Same arguments, same answers.
create or replace function private.booking_decide(
  b public.appointments,
  p_expert_user uuid,
  p_actor uuid,
  p_action text,
  p_done text
)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  return private.booking_decide_as(b, private.booking_role(b, p_expert_user, p_actor), p_action, p_done);
end;
$$;

-- What a refund gives back. The client cancelling in time gets the price; the
-- service fee, which covered the card costs already spent, stays. The expert
-- cancelling gives back everything.
create function private.refund_cents(b public.appointments, p_role text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select b.price_cents + case when p_role = 'expert' then coalesce(b.service_fee_cents, 0) else 0 end;
$$;

create function private.booking_plan_as(p_live boolean, b public.appointments, p_role text, p_action text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  step text;
begin
  if b.payment_status <> 'none' and b.payment_livemode is distinct from p_live then
    raise exception 'This booking was paid in the other Stripe mode' using errcode = '55000';
  end if;

  step := private.booking_decide_as(b, p_role, p_action, null);

  return jsonb_build_object(
    'id', b.id,
    'step', step,
    'payment_intent', b.stripe_payment_intent_id,
    'checkout_session', b.stripe_checkout_session_id,
    'payment_status', b.payment_status,
    'price_cents', b.price_cents,
    'service_fee_cents', coalesce(b.service_fee_cents, 0),
    'refund_cents', case when step = 'refund' then private.refund_cents(b, p_role) end
  );
end;
$$;

-- b must be locked by the caller.
create function private.booking_apply_as(p_live boolean, b public.appointments, p_role text, p_action text, p_step text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  step text;
begin
  if b.payment_status <> 'none' and b.payment_livemode is distinct from p_live then
    raise exception 'This booking was paid in the other Stripe mode' using errcode = '55000';
  end if;

  step := private.booking_decide_as(b, p_role, p_action, p_step);
  if step is distinct from p_step then
    raise exception 'The booking changed while this was in progress' using errcode = '40001';
  end if;

  update public.appointments
  set status = case p_action
        when 'approve' then 'approved'
        when 'decline' then 'declined'
        when 'cancel' then 'cancelled'
        when 'complete' then 'completed'
      end,
      payment_status = case step
        when 'capture' then 'captured'
        when 'release' then 'released'
        when 'refund' then 'refunded'
        else payment_status
      end,
      payout_status = case
        when step = 'capture' then 'due'
        when step = 'refund' and payout_status = 'due' then 'none'
        else payout_status
      end,
      hold_expires_at = case when step in ('capture', 'release') then null else hold_expires_at end,
      refunded_cents = case when step = 'refund' then private.refund_cents(b, p_role) else refunded_cents end,
      cancelled_by = case when p_action = 'cancel' then p_role else cancelled_by end
  where id = b.id;
end;
$$;

create or replace function public.booking_plan(p_secret text, p_id uuid, p_actor_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
  expert_user uuid;
begin
  select * into b from public.appointments a where a.id = p_id;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  select e.user_id into expert_user from public.expert_profiles e where e.id = b.expert_id;

  return private.booking_plan_as(live, b, private.booking_role(b, expert_user, p_actor_id), p_action);
end;
$$;

create or replace function public.booking_apply(p_secret text, p_id uuid, p_actor_id uuid, p_action text, p_step text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
  expert_user uuid;
begin
  select * into b from public.appointments a where a.id = p_id for update;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  select e.user_id into expert_user from public.expert_profiles e where e.id = b.expert_id;

  perform private.booking_apply_as(live, b, private.booking_role(b, expert_user, p_actor_id), p_action, p_step);
end;
$$;

-- The same two steps for whoever holds a booking's secret link: they are its
-- client. A client cancels, or marks a lesson that has started as done.
create function public.booking_plan_guest(p_secret text, p_token text, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
begin
  select a.* into b
  from public.appointments a
  join private.booking_tokens t on t.appointment_id = a.id
  where t.token = p_token;
  if not found or p_action not in ('cancel', 'complete') then
    raise exception 'No such booking' using errcode = '42501';
  end if;

  return private.booking_plan_as(live, b, 'client', p_action);
end;
$$;

create function public.booking_apply_guest(p_secret text, p_token text, p_action text, p_step text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
begin
  select a.* into b
  from public.appointments a
  where a.id = (select t.appointment_id from private.booking_tokens t where t.token = p_token)
  for update;
  if not found or p_action not in ('cancel', 'complete') then
    raise exception 'No such booking' using errcode = '42501';
  end if;

  perform private.booking_apply_as(live, b, 'client', p_action, p_step);
end;
$$;

-- ---------------------------------------------------------------------------
-- Making a booking.
-- ---------------------------------------------------------------------------

-- Book a lesson type at one of its open times. p_user_id is the signed-in
-- person, or null for a guest, who gives a name and an email address.
--
-- The price is the lesson type's. It is paid by card through the site when the
-- lesson type says so and the expert can be paid in this Stripe mode; otherwise
-- nothing is charged here, and a price that is shown is settled directly.
-- A booking that needs no card and no approval is confirmed at once.
--
-- Returns the booking, and its secret link token.
create function public.booking_request(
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

-- ---------------------------------------------------------------------------
-- Reading a booking, for the server: everything a page or an email about it
-- needs, both people included. The server decides what each of them is shown.
-- ---------------------------------------------------------------------------

create function private.booking_view(b public.appointments)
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
    )
  );
$$;

-- By the secret link. Null when the link is not a booking's.
create function public.booking_by_token(p_secret text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
begin
  select a.* into b
  from public.appointments a
  join private.booking_tokens t on t.appointment_id = a.id
  where t.token = p_token;
  if not found then
    return null;
  end if;
  return private.booking_view(b);
end;
$$;

-- By id, for emails about a booking. A booking made the old way gets its link here.
create function public.booking_context(p_secret text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
begin
  select * into b from public.appointments a where a.id = p_id;
  if not found then
    return null;
  end if;
  insert into private.booking_tokens (appointment_id, token)
  values (b.id, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
  on conflict (appointment_id) do nothing;
  return private.booking_view(b);
end;
$$;

-- The booking a finished checkout pays for, and whether it is to be confirmed
-- at once: the server then charges the held card in the expert's name.
create function public.booking_confirm_target(p_secret text, p_session_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return (
    select jsonb_build_object(
      'id', a.id,
      'auto_confirm', a.auto_confirm,
      'status', a.status,
      'payment_status', a.payment_status,
      'expert_user_id', e.user_id
    )
    from public.appointments a
    join public.expert_profiles e on e.id = a.expert_id
    where a.stripe_checkout_session_id = p_session_id and a.payment_livemode = live
  );
end;
$$;

-- Bookings that should have been confirmed at once and were not: the card is
-- held, and charging it failed or never ran. The periodic sweep tries again.
create function public.bookings_to_confirm(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'expert_user_id', e.user_id) order by a.scheduled_at), '[]'::jsonb)
    from public.appointments a
    join public.expert_profiles e on e.id = a.expert_id
    where a.auto_confirm
      and a.status = 'pending'
      and a.payment_status = 'authorized'
      and a.payment_livemode = live
      and a.scheduled_at > now()
      and a.hold_expires_at > now()
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- A guest gets an account: their bookings come with them.
-- ---------------------------------------------------------------------------

-- Put the bookings a guest made under an address under the account that has
-- shown the address is theirs. p_client_id may turn out to be a second record
-- of the same person with that expert; then the bookings move to the record
-- the account already has.
create function private.adopt_client(p_client_id uuid, p_user_id uuid, p_only_email text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.clients%rowtype;
  mine uuid;
  moved integer;
  was text;
begin
  select * into c from public.clients x where x.id = p_client_id for update;
  if not found then
    return 0;
  end if;
  -- Never one's own booking page.
  if exists (select 1 from public.expert_profiles e where e.id = c.expert_id and e.user_id = p_user_id) then
    return 0;
  end if;

  select x.id into mine from public.clients x where x.expert_id = c.expert_id and x.user_id = p_user_id;
  if mine is null then
    if c.user_id is not null then
      return 0;
    end if;
    update public.clients set user_id = p_user_id where id = c.id;
    mine := c.id;
  end if;

  -- Whose account a booking is on is not the caller's to write, paid or not: the
  -- update trigger lets it through as it does the server's changes, for this statement only.
  was := coalesce(current_setting('wisely.server_call', true), '');
  perform set_config('wisely.server_call', '1', true);
  update public.appointments a
  set user_id = p_user_id, client_id = mine
  where a.client_id = c.id
    and a.user_id is null
    and a.booked_email = p_only_email;
  get diagnostics moved = row_count;
  perform set_config('wisely.server_call', was, true);

  if mine <> c.id then
    delete from public.clients x
    where x.id = c.id and x.user_id is null and x.notes = ''
      and not exists (select 1 from public.appointments a where a.client_id = x.id);
  end if;
  return moved;
end;
$$;

-- "Add this booking to my account", from its secret link. The link proves this
-- one booking and no more: the address typed when booking was never checked, so
-- other bookings under it may be someone else's. The booking moves to the
-- account's own client record with that expert.
create function public.booking_claim(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  b public.appointments%rowtype;
  mine uuid;
  was text;
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  select a.* into b
  from public.appointments a
  join private.booking_tokens t on t.appointment_id = a.id
  where t.token = p_token;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  if b.user_id = uid then
    return b.id;
  end if;
  if b.user_id is not null then
    raise exception 'This booking belongs to another account' using errcode = '42501';
  end if;

  if exists (select 1 from public.expert_profiles e where e.id = b.expert_id and e.user_id = uid) then
    raise exception 'This is a booking on your own page' using errcode = '42501';
  end if;

  mine := private.client_for_user(b.expert_id, uid);

  was := coalesce(current_setting('wisely.server_call', true), '');
  perform set_config('wisely.server_call', '1', true);
  begin
    update public.appointments set user_id = uid, client_id = mine where id = b.id;
  exception when unique_violation then
    -- A second trial with the same expert is not something an account can hold.
    raise exception 'This account already has a trial with this expert' using errcode = '42501';
  end;
  perform set_config('wisely.server_call', was, true);

  -- The record the guest left, if nothing is on it any more.
  delete from public.clients x
  where x.id = b.client_id and x.id <> mine and x.user_id is null and x.notes = ''
    and not exists (select 1 from public.appointments a where a.client_id = x.id);
  return b.id;
end;
$$;

-- After signing in: the bookings made as a guest under this account's address
-- become the account's. Only a confirmed address counts. Returns how many.
create function public.claim_client_records()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  mail text;
  r record;
  total integer := 0;
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  select private.clean_email(a.email) into mail
  from auth.users a
  where a.id = uid and a.email_confirmed_at is not null;
  if mail is null then
    return 0;
  end if;

  for r in
    select distinct a.client_id
    from public.appointments a
    where a.booked_email = mail and a.user_id is null
  loop
    total := total + private.adopt_client(r.client_id, uid, mail);
  end loop;
  return total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reviews: a booking with no account on it is nobody's to review.
-- ---------------------------------------------------------------------------

create or replace function public.review_submit(p_appointment_id uuid, p_rating integer, p_comment text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  a public.appointments%rowtype;
  body text := nullif(btrim(coalesce(p_comment, '')), '');
  saved public.reviews%rowtype;
begin
  if uid is null then
    raise exception 'Sign in to leave a review' using errcode = '42501';
  end if;

  select * into a from public.appointments x where x.id = p_appointment_id;
  if not found or a.user_id is distinct from uid then
    raise exception 'This is not your session' using errcode = '42501';
  end if;

  if not (
    a.status = 'completed'
    or (a.status = 'approved' and a.scheduled_at + make_interval(mins => a.duration_minutes) <= now())
  ) then
    raise exception 'A session can be reviewed once it has taken place' using errcode = '55000';
  end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'A rating is from 1 to 5' using errcode = '22023';
  end if;
  if length(body) > 2000 then
    raise exception 'A review is at most 2000 characters' using errcode = '22023';
  end if;

  insert into public.reviews (appointment_id, expert_id, user_id, rating, comment)
  values (a.id, a.expert_id, uid, p_rating, body)
  on conflict (appointment_id) do update
    set rating = excluded.rating, comment = excluded.comment
  returning * into saved;

  return jsonb_build_object('id', saved.id, 'rating', saved.rating, 'comment', saved.comment);
end;
$$;

-- ---------------------------------------------------------------------------
-- What exists today, carried over: a lesson type from the hourly rate, and a
-- trial from the trial price.
-- ---------------------------------------------------------------------------

insert into public.services (expert_id, slug, name, duration_minutes, price_cents)
select
  e.id,
  case when e.field = 'languages' then 'lesson' else 'session' end,
  case when e.field = 'languages' then 'Lesson' else 'Session' end,
  60,
  case
    when round(coalesce(e.hourly_rate, 0) * 100) >= private.min_paid_cents()
      then least(round(e.hourly_rate * 100)::integer, 100000)
    else 0
  end
from public.expert_profiles e;

insert into public.services (expert_id, slug, name, duration_minutes, price_cents, newcomers_only, position)
select
  e.id,
  'trial',
  case when e.field = 'languages' then 'Trial lesson' else 'Trial session' end,
  30,
  e.trial_price_cents,
  true,
  -1
from public.expert_profiles e
where e.trial_price_cents is not null;

-- ---------------------------------------------------------------------------
-- Row level security.
-- ---------------------------------------------------------------------------

alter table public.expert_private enable row level security;
alter table public.services enable row level security;
alter table public.availability_rules enable row level security;
alter table public.availability_overrides enable row level security;
alter table public.clients enable row level security;

create policy "Own private settings"
  on public.expert_private for all to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())))
  with check (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Lesson types on offer are public; the rest are the expert's own.
create policy "Read lesson types on offer and own"
  on public.services for select to anon, authenticated
  using (
    is_active
    or expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

create policy "Add own lesson types"
  on public.services for insert to authenticated
  with check (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Change own lesson types"
  on public.services for update to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())))
  with check (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Remove own lesson types"
  on public.services for delete to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Hours are read by their owner; everyone else gets open times from open_times().
create policy "Read own weekly hours"
  on public.availability_rules for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Read own special days"
  on public.availability_overrides for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- Clients are the expert's records. A client never reads them.
create policy "Read own clients"
  on public.clients for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Add own clients"
  on public.clients for insert to authenticated
  with check (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Change own clients"
  on public.clients for update to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())))
  with check (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Remove own clients"
  on public.clients for delete to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- Data API grants. Explicit, so they hold whatever the project defaults are.
-- ---------------------------------------------------------------------------

revoke all on table
  public.expert_private,
  public.services,
  public.availability_rules,
  public.availability_overrides,
  public.clients
from anon, authenticated;

grant update (handle, timezone, confirm_mode, min_notice_minutes, horizon_days, buffer_minutes, call_place, listed)
  on table public.expert_profiles to authenticated;

grant select on table public.expert_private to authenticated;
grant insert (expert_id, call_link, contact_note, pay_note) on table public.expert_private to authenticated;
grant update (call_link, contact_note, pay_note) on table public.expert_private to authenticated;

grant select on table public.services to anon, authenticated;
grant insert (expert_id, slug, name, description, duration_minutes, price_cents, pay_online, newcomers_only, is_active, position)
  on table public.services to authenticated;
grant update (slug, name, description, duration_minutes, price_cents, pay_online, newcomers_only, is_active, position)
  on table public.services to authenticated;
grant delete on table public.services to authenticated;

grant select on table public.availability_rules, public.availability_overrides to authenticated;

-- An expert never sets whose account a client is: that comes from the client.
grant select, delete on table public.clients to authenticated;
grant insert (expert_id, name, email, contact, notes) on table public.clients to authenticated;
grant update (name, email, contact, notes) on table public.clients to authenticated;

grant update (external_call_url, direct_paid_at) on table public.appointments to authenticated;

grant select, insert, update, delete on table
  public.expert_private,
  public.services,
  public.availability_rules,
  public.availability_overrides,
  public.clients
to service_role;

-- Checks run as whoever writes the row, so the functions they call are theirs to run.
grant execute on function private.valid_handle(text) to authenticated, service_role;
grant execute on function private.valid_timezone(text) to authenticated, service_role;
grant execute on function private.clean_email(text) to authenticated, service_role;

revoke execute on function private.new_handle(text) from public, anon, authenticated;
revoke execute on function private.fill_expert_handle() from public, anon, authenticated;
revoke execute on function private.limit_services() from public, anon, authenticated;
revoke execute on function private.tidy_client() from public, anon, authenticated;
revoke execute on function private.client_for_user(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.client_has_booked(uuid) from public, anon, authenticated;
revoke execute on function private.call_link_for(uuid) from public, anon, authenticated;
revoke execute on function private.booking_role(public.appointments, uuid, uuid) from public, anon, authenticated;
revoke execute on function private.booking_decide_as(public.appointments, text, text, text) from public, anon, authenticated;
revoke execute on function private.refund_cents(public.appointments, text) from public, anon, authenticated;
revoke execute on function private.booking_plan_as(boolean, public.appointments, text, text) from public, anon, authenticated;
revoke execute on function private.booking_apply_as(boolean, public.appointments, text, text, text) from public, anon, authenticated;
revoke execute on function private.booking_view(public.appointments) from public, anon, authenticated;
revoke execute on function private.adopt_client(uuid, uuid, text) from public, anon, authenticated;

revoke execute on function public.open_times(uuid, uuid, date, integer) from public;
revoke execute on function public.hours_save(text, jsonb) from public, anon;
revoke execute on function public.override_save(date, jsonb) from public, anon;
revoke execute on function public.booking_request(text, uuid, uuid, timestamptz, uuid, text, text, text, text) from public;
revoke execute on function public.booking_plan_guest(text, text, text) from public;
revoke execute on function public.booking_apply_guest(text, text, text, text) from public;
revoke execute on function public.booking_by_token(text, text) from public;
revoke execute on function public.booking_context(text, uuid) from public;
revoke execute on function public.booking_confirm_target(text, text) from public;
revoke execute on function public.bookings_to_confirm(text) from public;
revoke execute on function public.booking_claim(text) from public, anon;
revoke execute on function public.claim_client_records() from public, anon;

grant execute on function public.open_times(uuid, uuid, date, integer) to anon, authenticated;
grant execute on function public.hours_save(text, jsonb) to authenticated;
grant execute on function public.override_save(date, jsonb) to authenticated;
-- The server calls these with the public key and its secret, as it does the rest.
grant execute on function public.booking_request(text, uuid, uuid, timestamptz, uuid, text, text, text, text) to anon, authenticated;
grant execute on function public.booking_plan_guest(text, text, text) to anon, authenticated;
grant execute on function public.booking_apply_guest(text, text, text, text) to anon, authenticated;
grant execute on function public.booking_by_token(text, text) to anon, authenticated;
grant execute on function public.booking_context(text, uuid) to anon, authenticated;
grant execute on function public.booking_confirm_target(text, text) to anon, authenticated;
grant execute on function public.bookings_to_confirm(text) to anon, authenticated;
grant execute on function public.booking_claim(text) to authenticated;
grant execute on function public.claim_client_records() to authenticated;
