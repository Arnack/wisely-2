-- Messages: three corrections to who reads what when bookings change hands.
--
-- 1. A booking can move to another client record: someone adds a guest
--    booking to their account, or signs up with the address they booked
--    under. What was said about the booking now moves with it (before, it
--    stayed on the record the booking had left, or went when that record was
--    tidied away).
-- 2. An account reads the messages about the bookings it owns with that
--    expert, not everything on its client record. A booking somebody else
--    made as a guest under the same email address can sit on that record too;
--    what is said about it belongs to whoever holds its link.
-- 3. When the expert writes without naming a booking and the client has an
--    account, the message goes with one of the account's own bookings, never
--    with a guest booking that merely shares the record.
--
-- Additive: one trigger, and three functions replaced in place.

create function private.messages_follow_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.client_id is not null and new.client_id is distinct from old.client_id then
    update public.messages m set client_id = new.client_id
    where m.appointment_id = new.id and m.client_id is distinct from new.client_id;
  end if;
  return null;
end;
$$;

create trigger messages_follow_booking
  after update of client_id on public.appointments
  for each row execute function private.messages_follow_booking();

revoke execute on function private.messages_follow_booking() from public, anon, authenticated;

create or replace function public.messages_for_client(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid)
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
      where m.expert_id = s.expert_id and m.sender = 'expert' and m.read_at is null
        and case when s.whole
          then m.appointment_id in (select b.id from public.appointments b where b.user_id = p_user_id and b.expert_id = s.expert_id)
          else m.appointment_id = s.appointment_id end
    ),
    'messages', (
      -- The latest two hundred, oldest first.
      select coalesce(jsonb_agg(private.message_json(q.m) order by (q.m).created_at, (q.m).id), '[]'::jsonb)
      from (
        select m from public.messages m
        where m.expert_id = s.expert_id
          and case when s.whole
            then m.appointment_id in (select b.id from public.appointments b where b.user_id = p_user_id and b.expert_id = s.expert_id)
            else m.appointment_id = s.appointment_id end
        order by m.created_at desc, m.id desc
        limit 200
      ) q
    )
  );
end;
$$;

create or replace function public.messages_seen_by_client(p_secret text, p_token text, p_appointment_id uuid, p_user_id uuid)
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
  where m.expert_id = s.expert_id and m.sender = 'expert' and m.read_at is null
    and case when s.whole
      then m.appointment_id in (select b.id from public.appointments b where b.user_id = p_user_id and b.expert_id = s.expert_id)
      else m.appointment_id = s.appointment_id end;
  get diagnostics seen = row_count;
  return seen;
end;
$$;

create or replace function public.message_send_expert(p_secret text, p_user_id uuid, p_client_id uuid, p_appointment_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mine uuid;
  account uuid;
  about uuid;
  text_in text := btrim(coalesce(p_body, ''));
  recent integer;
  made public.messages;
begin
  perform private.secret_livemode(p_secret);
  select e.id into mine from public.expert_profiles e where e.user_id = p_user_id;
  select c.user_id into account from public.clients c where c.id = p_client_id and c.expert_id = mine for update;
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
    -- Where the client will read it. Someone with an account reads under their own bookings, so it goes with
    -- one of those (the one they last wrote from, else the latest). Without an account: the booking they
    -- last wrote from, else the latest one made.
    select coalesce(
      (select m.appointment_id from public.messages m
       join public.appointments a on a.id = m.appointment_id
       where m.client_id = p_client_id and m.sender = 'client' and (account is null or a.user_id = account)
       order by m.created_at desc limit 1),
      (select a.id from public.appointments a
       where a.client_id = p_client_id and a.expert_id = mine and (account is null or a.user_id = account)
       order by a.created_at desc limit 1),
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
