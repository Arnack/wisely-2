-- Notes from a session, written by the expert for the person they met: what
-- was covered, new words, homework. One record for each booking.
--
-- The expert writes it during or after the session. The client sees nothing
-- until the expert sends it. Neither "the call ended" nor "the booking is
-- done" sends anything: either side can end a call, a guest included, and a
-- session held on Zoom never passes through the room at all. So a half-written
-- note is never shown, and sending is always the expert's own act.
--
-- Writing goes through one function, which takes the owner from the booking
-- and never from what the browser says. The table itself can only be read.
--
-- Additive: one table and three functions. Nothing that exists changes.

create table public.session_notes (
  appointment_id uuid primary key references public.appointments (id) on delete cascade,
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  notes text not null default '' check (char_length(notes) <= 4000),
  -- One to a line, "word: what it means".
  words text not null default '' check (char_length(words) <= 2000),
  -- One task to a line.
  homework text not null default '' check (char_length(homework) <= 2000),
  -- When the expert sent it to the client. Null: a draft only the expert sees.
  shared_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index session_notes_expert_idx on public.session_notes (expert_id);

alter table public.session_notes enable row level security;

-- The one rule for "may the client see this", used by the policy below and by
-- the guest's link, so the two cannot come to disagree.
create function private.session_notes_sent(p_shared_at timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_shared_at is not null;
$$;

create policy "Read the notes of own sessions"
  on public.session_notes for select to authenticated
  using (expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid())));

create policy "Read notes sent to me"
  on public.session_notes for select to authenticated
  using (
    private.session_notes_sent(shared_at)
    and appointment_id in (select a.id from public.appointments a where a.user_id = (select auth.uid()))
  );

-- Saves the expert's notes on one of their own sessions, and sends them when asked.
-- Once sent they stay sent, and later changes show to the client at once.
create function public.session_notes_save(
  p_appointment_id uuid,
  p_notes text,
  p_words text,
  p_homework text,
  p_send boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  b record;
  n public.session_notes%rowtype;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select a.id, a.expert_id, a.status into b
  from public.appointments a
  join public.expert_profiles e on e.id = a.expert_id
  where a.id = p_appointment_id and e.user_id = me;
  if not found then
    raise exception 'not your session' using errcode = '42501';
  end if;
  if b.status not in ('approved', 'completed') then
    raise exception 'notes are for a confirmed session' using errcode = '22023';
  end if;

  insert into public.session_notes (appointment_id, expert_id, notes, words, homework)
  values (b.id, b.expert_id, coalesce(p_notes, ''), coalesce(p_words, ''), coalesce(p_homework, ''))
  on conflict (appointment_id) do update
    set notes = excluded.notes, words = excluded.words, homework = excluded.homework, updated_at = now()
  returning * into n;

  if p_send and n.shared_at is null then
    if btrim(n.notes) = '' and btrim(n.words) = '' and btrim(n.homework) = '' then
      raise exception 'nothing to send' using errcode = '22023';
    end if;
    update public.session_notes set shared_at = now() where appointment_id = n.appointment_id returning * into n;
  end if;

  return jsonb_build_object(
    'notes', n.notes, 'words', n.words, 'homework', n.homework, 'shared_at', n.shared_at, 'updated_at', n.updated_at
  );
end;
$$;

-- For the booking's own page, reached by its secret link: the notes, once sent.
create function public.session_notes_for_guest(p_secret text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  n public.session_notes%rowtype;
begin
  select s.* into n
  from public.session_notes s
  join private.booking_tokens t on t.appointment_id = s.appointment_id
  where t.token = p_token;
  if not found or not private.session_notes_sent(n.shared_at) then
    return null;
  end if;
  return jsonb_build_object('notes', n.notes, 'words', n.words, 'homework', n.homework, 'shared_at', n.shared_at);
end;
$$;

-- Data API grants. The table is read only; writing is the function's.
revoke all on public.session_notes from anon, authenticated;
grant select on public.session_notes to authenticated;
grant all on public.session_notes to service_role;

grant execute on function private.session_notes_sent(timestamptz) to authenticated, service_role;

revoke execute on function public.session_notes_save(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.session_notes_save(uuid, text, text, text, boolean) to authenticated;

revoke execute on function public.session_notes_for_guest(text, text) from public;
grant execute on function public.session_notes_for_guest(text, text) to anon, authenticated;
