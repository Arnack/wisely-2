-- Messages between an expert and a client.
--
-- One conversation per expert and client, kept as plain rows. Each message
-- also says which booking it was written about, because of who can be sure of
-- whom:
--   the expert        reads and writes the whole conversation with a client;
--   a signed-in client reads and writes the whole conversation (the client
--                      record is theirs: it carries their account);
--   a booking's link   reads and writes only the messages of that one booking.
--                      A guest's client record is found by the email typed at
--                      booking, which nobody checked, so a link must not open
--                      what was said about other bookings.
--
-- Nobody reads or writes the table from the browser. The web server does it
-- through the functions below, with its secret, after working out who is
-- asking (the pattern homework uses).
--
-- Additive: one table, one private table and seven functions.

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- The booking it was written about. Kept when the booking goes: the expert still has the conversation.
  appointment_id uuid references public.appointments (id) on delete set null,
  sender text not null check (sender in ('expert', 'client')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- The clock's own time, not the transaction's: messages written in one go still keep their order.
  created_at timestamptz not null default clock_timestamp(),
  -- When the other side had it on their screen.
  read_at timestamptz
);

create index messages_thread_idx on public.messages (client_id, created_at);
create index messages_appointment_idx on public.messages (appointment_id, created_at);
create index messages_expert_unread_idx on public.messages (expert_id) where sender = 'client' and read_at is null;

alter table public.messages enable row level security;
revoke all on table public.messages from anon, authenticated;
grant select, insert, update, delete on table public.messages to service_role;

-- When each side of a conversation was last told by email that something is
-- waiting, so that a burst of messages is one email.
create table private.message_nudges (
  client_id uuid not null references public.clients (id) on delete cascade,
  side text not null check (side in ('expert', 'client')),
  sent_at timestamptz not null default now(),
  primary key (client_id, side)
);

-- Who a client's request is from, and what it may see.
--   by the link:    that booking, and only its messages (whole = false)
--   by the account: a booking this account made, and the whole conversation
-- No row when neither fits.
create function private.message_scope(p_token text, p_appointment_id uuid, p_user_id uuid)
returns table (appointment_id uuid, expert_id uuid, client_id uuid, whole boolean, status text, payment_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.expert_id, a.client_id, (p_token is null), a.status, a.payment_status
  from public.appointments a
  where a.client_id is not null
    and a.id = case
      when p_token is not null then (select t.appointment_id from private.booking_tokens t where t.token = p_token)
      when p_appointment_id is not null and p_user_id is not null then
        (select b.id from public.appointments b where b.id = p_appointment_id and b.user_id = p_user_id)
    end;
$$;

-- One message as the browser gets it.
create function private.message_json(m public.messages)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id, 'sender', m.sender, 'body', m.body, 'at', m.created_at,
    'read', m.read_at is not null, 'appointment', m.appointment_id
  );
$$;

-- For the web server: a client's side of the conversation. Null when the
-- booking is not the asker's. `can_send` says whether this booking may write
-- (not one whose payment was never finished, nor one that was declined).
create function public.messages_for_client(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
begin
  perform private.secret_livemode(p_secret);
  select * into s from private.message_scope(p_token, p_appointment_id, p_user_id);
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'can_send', s.status <> 'declined' and not (s.status = 'pending' and s.payment_status = 'awaiting'),
    'unread', (
      select count(*) from public.messages m
      where m.client_id = s.client_id and m.sender = 'expert' and m.read_at is null
        and (s.whole or m.appointment_id = s.appointment_id)
    ),
    'messages', (
      -- The latest two hundred, oldest first.
      select coalesce(jsonb_agg(private.message_json(q.m) order by (q.m).created_at, (q.m).id), '[]'::jsonb)
      from (
        select m from public.messages m
        where m.client_id = s.client_id and (s.whole or m.appointment_id = s.appointment_id)
        order by m.created_at desc, m.id desc
        limit 200
      ) q
    )
  );
end;
$$;

-- For the web server: a client writes. Says the message back.
--   42501  not their booking
--   55000  this booking cannot write (unpaid, or declined)
--   22023  empty, or longer than 2,000 characters
--   LIM01  too many in a short while
create function public.message_send_client(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  text_in text := btrim(coalesce(p_body, ''));
  recent integer;
  made public.messages;
begin
  perform private.secret_livemode(p_secret);
  select * into s from private.message_scope(p_token, p_appointment_id, p_user_id);
  if not found then
    raise exception 'not your booking' using errcode = '42501';
  end if;
  if s.status = 'declined' or (s.status = 'pending' and s.payment_status = 'awaiting') then
    raise exception 'Messages open once the booking is made.' using errcode = '55000';
  end if;
  if char_length(text_in) not between 1 and 2000 then
    raise exception 'A message is 1 to 2,000 characters.' using errcode = '22023';
  end if;

  -- One at a time for a conversation, so two requests at once cannot both slip under the cap.
  perform 1 from public.clients c where c.id = s.client_id for update;
  select count(*) into recent from public.messages m
  where m.client_id = s.client_id and m.sender = 'client' and m.created_at > now() - interval '10 minutes';
  if recent >= 20 then
    raise exception 'That is a lot of messages at once. Try again in a few minutes.' using errcode = 'LIM01';
  end if;

  insert into public.messages (expert_id, client_id, appointment_id, sender, body)
  values (s.expert_id, s.client_id, s.appointment_id, 'client', text_in)
  returning * into made;
  return private.message_json(made);
end;
$$;

-- For the web server: the client has the expert's messages on their screen.
create function public.messages_seen_by_client(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  seen integer;
begin
  perform private.secret_livemode(p_secret);
  select * into s from private.message_scope(p_token, p_appointment_id, p_user_id);
  if not found then
    return 0;
  end if;
  update public.messages m set read_at = now()
  where m.client_id = s.client_id and m.sender = 'expert' and m.read_at is null
    and (s.whole or m.appointment_id = s.appointment_id);
  get diagnostics seen = row_count;
  return seen;
end;
$$;

-- For the web server: the expert's side. `p_client_id` null: how many are
-- unread, in all and by client (for the badges). Otherwise the conversation
-- with that client, with the client's bookings that a message can be about.
-- Null when the client is not theirs.
create function public.messages_for_expert(p_secret text, p_user_id uuid, p_client_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mine uuid;
begin
  perform private.secret_livemode(p_secret);
  select e.id into mine from public.expert_profiles e where e.user_id = p_user_id;
  if mine is null then
    return null;
  end if;

  if p_client_id is null then
    return jsonb_build_object(
      'unread', (select count(*) from public.messages m where m.expert_id = mine and m.sender = 'client' and m.read_at is null),
      'by_client', (
        select coalesce(jsonb_object_agg(u.client_id, u.n), '{}'::jsonb)
        from (
          select m.client_id, count(*) as n from public.messages m
          where m.expert_id = mine and m.sender = 'client' and m.read_at is null
          group by m.client_id
        ) u
      )
    );
  end if;

  if not exists (select 1 from public.clients c where c.id = p_client_id and c.expert_id = mine) then
    return null;
  end if;

  return jsonb_build_object(
    -- Someone with no booking yet has nowhere to read a message.
    'can_send', exists (select 1 from public.appointments a where a.client_id = p_client_id and a.expert_id = mine),
    'unread', (select count(*) from public.messages m where m.client_id = p_client_id and m.sender = 'client' and m.read_at is null),
    'messages', (
      select coalesce(jsonb_agg(private.message_json(q.m) order by (q.m).created_at, (q.m).id), '[]'::jsonb)
      from (
        select m from public.messages m where m.client_id = p_client_id
        order by m.created_at desc, m.id desc
        limit 200
      ) q
    )
  );
end;
$$;

-- For the web server: the expert writes to a client. `p_appointment_id` is
-- the booking it is about; without one it goes with the client's latest
-- booking, which is where a guest will read it. Says the message back.
--   42501  not their client, or not that client's booking
--   55000  the client has no booking yet
--   22023  empty, or longer than 2,000 characters
--   LIM01  too many in a short while
create function public.message_send_expert(p_secret text, p_user_id uuid, p_client_id uuid, p_appointment_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mine uuid;
  about uuid;
  text_in text := btrim(coalesce(p_body, ''));
  recent integer;
  made public.messages;
begin
  perform private.secret_livemode(p_secret);
  select e.id into mine from public.expert_profiles e where e.user_id = p_user_id;
  perform 1 from public.clients c where c.id = p_client_id and c.expert_id = mine for update;
  if mine is null or not found then
    raise exception 'not your client' using errcode = '42501';
  end if;

  if p_appointment_id is not null then
    select a.id into about from public.appointments a
    where a.id = p_appointment_id and a.client_id = p_client_id and a.expert_id = mine;
    if about is null then
      raise exception 'not that client''s booking' using errcode = '42501';
    end if;
  else
    -- The one the client wrote from last, else the latest booking made.
    select coalesce(
      (select m.appointment_id from public.messages m
       where m.client_id = p_client_id and m.sender = 'client' and m.appointment_id is not null
       order by m.created_at desc limit 1),
      (select a.id from public.appointments a
       where a.client_id = p_client_id and a.expert_id = mine
       order by a.created_at desc limit 1)
    ) into about;
    if about is null then
      raise exception 'They have no booking with you yet, so there is nowhere for them to read it.' using errcode = '55000';
    end if;
  end if;

  if char_length(text_in) not between 1 and 2000 then
    raise exception 'A message is 1 to 2,000 characters.' using errcode = '22023';
  end if;
  select count(*) into recent from public.messages m
  where m.expert_id = mine and m.sender = 'expert' and m.created_at > now() - interval '10 minutes';
  if recent >= 60 then
    raise exception 'That is a lot of messages at once. Try again in a few minutes.' using errcode = 'LIM01';
  end if;

  insert into public.messages (expert_id, client_id, appointment_id, sender, body)
  values (mine, p_client_id, about, 'expert', text_in)
  returning * into made;
  return private.message_json(made);
end;
$$;

-- For the web server: the expert has a client's messages on their screen.
create function public.messages_seen_by_expert(p_secret text, p_user_id uuid, p_client_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen integer;
begin
  perform private.secret_livemode(p_secret);
  update public.messages m set read_at = now()
  where m.client_id = p_client_id and m.sender = 'client' and m.read_at is null
    and m.expert_id = (select e.id from public.expert_profiles e where e.user_id = p_user_id);
  get diagnostics seen = row_count;
  return seen;
end;
$$;

-- For the web server, when it can send email: whether the other side should
-- be told about this message now. At most one email per side of a
-- conversation in half an hour, and none for a message already read. When one
-- is due it is noted as sent and what the email needs comes back (never the
-- message itself); otherwise null.
create function public.message_nudge_claim(p_secret text, p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
  to_side text;
  claimed boolean;
begin
  perform private.secret_livemode(p_secret);
  select * into m from public.messages x where x.id = p_message_id;
  if not found or m.read_at is not null then
    return null;
  end if;
  to_side := case m.sender when 'expert' then 'client' else 'expert' end;

  insert into private.message_nudges as n (client_id, side, sent_at)
  values (m.client_id, to_side, now())
  on conflict (client_id, side) do update set sent_at = excluded.sent_at
    where n.sent_at < now() - interval '30 minutes'
  returning true into claimed;
  if claimed is not true then
    return null;
  end if;

  return (
    select jsonb_build_object(
      'to', to_side,
      'client_id', c.id,
      'client_name', c.name,
      'client_email', c.email,
      'expert_name', u.full_name,
      'expert_email', u.email,
      'expert_field', e.field,
      'appointment_id', m.appointment_id,
      'token', (select t.token from private.booking_tokens t where t.appointment_id = m.appointment_id)
    )
    from public.clients c
    join public.expert_profiles e on e.id = c.expert_id
    join public.users u on u.id = e.user_id
    where c.id = m.client_id
  );
end;
$$;

revoke execute on function private.message_scope(text, uuid, uuid) from public, anon, authenticated;
revoke execute on function private.message_json(public.messages) from public, anon, authenticated;
revoke all on table private.message_nudges from public, anon, authenticated;

-- For the web server, which calls with the site's ordinary key and proves itself with the secret.
revoke execute on function public.messages_for_client(text, text, uuid, uuid) from public;
grant execute on function public.messages_for_client(text, text, uuid, uuid) to anon, authenticated;
revoke execute on function public.message_send_client(text, text, uuid, uuid, text) from public;
grant execute on function public.message_send_client(text, text, uuid, uuid, text) to anon, authenticated;
revoke execute on function public.messages_seen_by_client(text, text, uuid, uuid) from public;
grant execute on function public.messages_seen_by_client(text, text, uuid, uuid) to anon, authenticated;
revoke execute on function public.messages_for_expert(text, uuid, uuid) from public;
grant execute on function public.messages_for_expert(text, uuid, uuid) to anon, authenticated;
revoke execute on function public.message_send_expert(text, uuid, uuid, uuid, text) from public;
grant execute on function public.message_send_expert(text, uuid, uuid, uuid, text) to anon, authenticated;
revoke execute on function public.messages_seen_by_expert(text, uuid, uuid) from public;
grant execute on function public.messages_seen_by_expert(text, uuid, uuid) to anon, authenticated;
revoke execute on function public.message_nudge_claim(text, uuid) from public;
grant execute on function public.message_nudge_claim(text, uuid) to anon, authenticated;
