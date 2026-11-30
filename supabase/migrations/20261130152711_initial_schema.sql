-- Wisely: initial schema.
-- Tables, triggers, row level security and Data API grants for the booking app.
-- Only signed-in users reach these tables; the anon role gets nothing.

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per auth user. Created by a trigger on auth.users, never by the client.
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  role text not null default 'user' check (role in ('user', 'expert')),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.expert_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users (id) on delete cascade,
  title text not null default 'Expert',
  description text default '',
  expertise_areas text[] not null default '{}',
  hourly_rate numeric(10, 2) check (hourly_rate >= 0),
  subscription_type text not null default 'free' check (subscription_type in ('free', 'premium')),
  is_available boolean not null default true,
  rating numeric(3, 2) not null default 0 check (rating between 0 and 5),
  total_reviews integer not null default 0 check (total_reviews >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.availability_slots (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  start_time timestamptz not null,
  end_time timestamptz not null,
  is_booked boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);

create index availability_slots_expert_start_idx on public.availability_slots (expert_id, start_time);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- Null once the expert removes the slot; the booking itself stays.
  availability_slot_id uuid references public.availability_slots (id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'completed', 'cancelled')),
  scheduled_at timestamptz not null,
  duration_minutes integer not null default 60 check (duration_minutes between 1 and 1440),
  meeting_url text,
  meeting_room_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index appointments_user_scheduled_idx on public.appointments (user_id, scheduled_at);
create index appointments_expert_scheduled_idx on public.appointments (expert_id, scheduled_at);
create index appointments_slot_idx on public.appointments (availability_slot_id);

-- A slot holds at most one live booking.
create unique index appointments_live_slot_key on public.appointments (availability_slot_id)
  where status in ('pending', 'approved');

create table public.call_logs (
  id uuid primary key default gen_random_uuid(),
  room_name text not null,
  participant_identity text not null,
  participant_name text not null,
  user_id uuid not null references public.users (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index call_logs_user_id_idx on public.call_logs (user_id);

-- ---------------------------------------------------------------------------
-- Trigger functions. They live in "private", which the Data API does not expose.
-- ---------------------------------------------------------------------------

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Sign-up sends full_name and role as user metadata; this turns them into rows.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  chosen_role text := case when meta ->> 'role' = 'expert' then 'expert' else 'user' end;
begin
  insert into public.users (id, email, full_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    left(btrim(coalesce(meta ->> 'full_name', '')), 120),
    chosen_role
  );

  if chosen_role = 'expert' then
    insert into public.expert_profiles (user_id) values (new.id);
  end if;

  return new;
end;
$$;

create function private.sync_user_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.users set email = coalesce(new.email, '') where id = new.id;
  return new;
end;
$$;

-- On booking: the slot must belong to the expert and be free. The time and the
-- length come from the slot, not from the client, and the slot is marked booked.
create function private.prepare_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  slot public.availability_slots%rowtype;
begin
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

  if new.status = 'approved' then
    new.meeting_room_name := 'appointment-' || new.id;
    new.meeting_url := '/call/' || new.meeting_room_name || '?appointmentId=' || new.id;
  end if;

  return new;
end;
$$;

-- On status change: who may move a booking where, the call link on approval,
-- and the slot reopening when a booking is declined or cancelled.
create function private.guard_appointment_update()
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
  -- uid is null for the service role and for SQL run by the project owner.
  if uid is not null and new.status is distinct from old.status then
    by_customer := old.user_id = uid;
    by_expert := exists (
      select 1 from public.expert_profiles e where e.id = old.expert_id and e.user_id = uid
    );

    if not (
      (by_expert and old.status = 'pending' and new.status in ('approved', 'declined'))
      or (by_customer and old.status = 'pending' and new.status = 'cancelled')
      or ((by_expert or by_customer) and old.status = 'approved' and new.status in ('completed', 'cancelled'))
    ) then
      raise exception 'A booking cannot go from % to % here', old.status, new.status
        using errcode = '42501';
    end if;
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    new.meeting_room_name := 'appointment-' || new.id;
    new.meeting_url := '/call/' || new.meeting_room_name || '?appointmentId=' || new.id;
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

revoke all on schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.sync_user_email();

create trigger users_touch_updated_at
  before update on public.users
  for each row execute function private.touch_updated_at();

create trigger expert_profiles_touch_updated_at
  before update on public.expert_profiles
  for each row execute function private.touch_updated_at();

create trigger appointments_prepare
  before insert on public.appointments
  for each row execute function private.prepare_appointment();

create trigger appointments_guard_update
  before update on public.appointments
  for each row execute function private.guard_appointment_update();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.users enable row level security;
alter table public.expert_profiles enable row level security;
alter table public.availability_slots enable row level security;
alter table public.appointments enable row level security;
alter table public.call_logs enable row level security;

-- users: yourself, every expert (the directory), and the people who booked you.
create policy "Read own row, experts and own clients"
  on public.users for select to authenticated
  using (
    id = (select auth.uid())
    or role = 'expert'
    or exists (
      select 1
      from public.appointments a
      join public.expert_profiles e on e.id = a.expert_id
      where a.user_id = users.id
        and e.user_id = (select auth.uid())
    )
  );

create policy "Update own row"
  on public.users for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- expert_profiles: a directory for signed-in users; only the owner edits.
create policy "Read expert profiles"
  on public.expert_profiles for select to authenticated
  using (true);

create policy "Update own expert profile"
  on public.expert_profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- availability_slots: everyone signed in sees them; only the expert manages them.
create policy "Read slots"
  on public.availability_slots for select to authenticated
  using (true);

create policy "Experts add own slots"
  on public.availability_slots for insert to authenticated
  with check (
    expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

create policy "Experts remove own slots"
  on public.availability_slots for delete to authenticated
  using (
    expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

-- appointments: the customer and the booked expert, nobody else.
create policy "Read own bookings"
  on public.appointments for select to authenticated
  using (
    user_id = (select auth.uid())
    or expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

create policy "Request a booking"
  on public.appointments for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and availability_slot_id is not null
  );

create policy "Change the status of own bookings"
  on public.appointments for update to authenticated
  using (
    user_id = (select auth.uid())
    or expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  )
  with check (
    user_id = (select auth.uid())
    or expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

-- call_logs: your own rows.
create policy "Read own call logs"
  on public.call_logs for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Add own call logs"
  on public.call_logs for insert to authenticated
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Data API grants. Explicit, so they hold whatever the project defaults are.
-- Column lists keep role, rating, plan, times and call links out of client hands.
-- ---------------------------------------------------------------------------

revoke all on table
  public.users,
  public.expert_profiles,
  public.availability_slots,
  public.appointments,
  public.call_logs
from anon, authenticated;

grant select on table public.users to authenticated;
grant update (full_name, avatar_url, updated_at) on table public.users to authenticated;

grant select on table public.expert_profiles to authenticated;
grant update (title, description, expertise_areas, hourly_rate, is_available, updated_at)
  on table public.expert_profiles to authenticated;

grant select, insert, delete on table public.availability_slots to authenticated;

grant select on table public.appointments to authenticated;
grant insert (user_id, expert_id, availability_slot_id, title, description, scheduled_at, duration_minutes, status)
  on table public.appointments to authenticated;
grant update (status, updated_at) on table public.appointments to authenticated;

grant select, insert on table public.call_logs to authenticated;

grant select, insert, update, delete on table
  public.users,
  public.expert_profiles,
  public.availability_slots,
  public.appointments,
  public.call_logs
to service_role;
