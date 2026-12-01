-- Paid sessions.
--
-- A client's card is held when they ask for a booking, charged when the expert
-- approves, and the expert is paid their share after the session. The web server makes
-- and changes bookings through the functions below, with the server secret;
-- the rules about who may do what, and when money comes back, live here.
--
-- Bookings with an expert who has no payouts set up stay free and work as before.

-- ---------------------------------------------------------------------------
-- Payout accounts: an expert's Stripe connected account, one per Stripe mode.
-- ---------------------------------------------------------------------------

create table public.payout_accounts (
  user_id uuid not null references public.users (id) on delete cascade,
  livemode boolean not null,
  stripe_account_id text not null unique,
  country text not null,
  -- True while Stripe lets the account receive transfers.
  transfers_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, livemode)
);

-- Public: this expert takes paid bookings on the live site. Kept in step by a trigger.
alter table public.expert_profiles add column payouts_ready boolean not null default false;

-- ---------------------------------------------------------------------------
-- Money on a booking.
-- ---------------------------------------------------------------------------

alter table public.appointments
  -- The price agreed at booking time, so a later rate change cannot alter it.
  add column price_cents integer not null default 0 check (price_cents >= 0),
  add column currency text not null default 'usd',
  -- none: free booking. awaiting: checkout open, nothing held yet.
  -- authorized: card held. captured: charged. released: hold dropped. refunded: charged, then returned.
  add column payment_status text not null default 'none'
    check (payment_status in ('none', 'awaiting', 'authorized', 'captured', 'released', 'refunded')),
  -- Which Stripe mode the payment belongs to; development and production share this table.
  add column payment_livemode boolean,
  add column stripe_checkout_session_id text unique,
  add column stripe_payment_intent_id text unique,
  -- When an unanswered hold (or an unfinished checkout) is given up.
  add column hold_expires_at timestamptz,
  -- due: the expert is owed their share once the session has ended. paid: sent.
  add column payout_status text not null default 'none' check (payout_status in ('none', 'due', 'paid')),
  add column payout_cents integer,
  add column payout_currency text,
  add column stripe_transfer_id text unique,
  add column cancelled_by text check (cancelled_by in ('client', 'expert', 'system')),
  add column risk_event text,
  add column risk_event_at timestamptz;

create index appointments_open_holds_idx on public.appointments (hold_expires_at)
  where payment_status in ('awaiting', 'authorized');

create index appointments_payouts_due_idx on public.appointments (scheduled_at)
  where payout_status = 'due';

-- ---------------------------------------------------------------------------
-- Private helpers.
-- ---------------------------------------------------------------------------

-- Which mode a server secret belongs to: true for live, false for test. Raises if unknown.
create function private.secret_livemode(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_name text;
begin
  if p_secret is not null and length(p_secret) >= 32 then
    select s.name into found_name
    from private.server_secrets s
    where s.name in ('billing:test', 'billing:live')
      and s.sha256 = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  end if;

  if found_name is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  -- Tells the triggers below that this change comes from the server.
  perform set_config('wisely.server_call', '1', true);
  return found_name = 'billing:live';
end;
$$;

create function private.is_server_call()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('wisely.server_call', true), '') = '1';
$$;

create function private.sync_payouts_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := coalesce(new.user_id, old.user_id);
  ready boolean;
begin
  select coalesce(bool_or(p.transfers_active), false) into ready
  from public.payout_accounts p
  where p.user_id = uid and p.livemode;

  update public.expert_profiles e
  set payouts_ready = ready
  where e.user_id = uid and e.payouts_ready is distinct from ready;

  return null;
end;
$$;

-- What a participant may do to a booking right now, and what must happen to the money.
-- Returns the payment step: none, capture, release, refund or keep. Raises when not allowed.
--
-- p_done is null when the server asks what would happen. Once the server has done the
-- money step at Stripe it passes that step back, and the clock is not consulted again:
-- a deadline that passed in between cannot contradict what Stripe has already done.
create function private.booking_decide(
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
declare
  is_client boolean := b.user_id = p_actor;
  is_expert boolean := p_expert_user = p_actor;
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

revoke execute on function private.secret_livemode(text) from public, anon, authenticated;
revoke execute on function private.is_server_call() from public, anon, authenticated;
revoke execute on function private.sync_payouts_ready() from public, anon, authenticated;
revoke execute on function private.booking_decide(public.appointments, uuid, uuid, text, text) from public, anon, authenticated;

create trigger payout_accounts_sync_ready
  after insert or update or delete on public.payout_accounts
  for each row execute function private.sync_payouts_ready();

create trigger payout_accounts_touch_updated_at
  before update on public.payout_accounts
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- The two booking triggers learn about money.
-- ---------------------------------------------------------------------------

-- A browser may still insert a free booking directly, but not one with an expert
-- who takes payment: that has to go through the server, which takes the card.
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

  if new.status = 'approved' then
    new.meeting_room_name := 'appointment-' || new.id;
    new.meeting_url := '/call/' || new.meeting_room_name || '?appointmentId=' || new.id;
  end if;

  return new;
end;
$$;

-- A browser may still change the status of a free booking, by the old rules.
-- A booking with money on it changes only through the server.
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
    if old.payment_status <> 'none' then
      raise exception 'A paid booking is changed through the site' using errcode = '42501';
    end if;

    if new.status is distinct from old.status then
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

-- ---------------------------------------------------------------------------
-- What the server calls. Every function checks the server secret first.
-- ---------------------------------------------------------------------------

-- Remember an expert's connected account. An existing link is never re-pointed.
create function public.payouts_link_account(p_secret text, p_user_id uuid, p_account_id text, p_country text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  insert into public.payout_accounts (user_id, livemode, stripe_account_id, country)
  values (p_user_id, live, p_account_id, lower(p_country))
  on conflict (user_id, livemode) do nothing;
end;
$$;

-- Record whether Stripe currently lets the account receive transfers.
create function public.payouts_set_active(p_secret text, p_account_id text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.payout_accounts
  set transfers_active = p_active
  where stripe_account_id = p_account_id and livemode = live and transfers_active is distinct from p_active;
end;
$$;

-- Whether a booking with this expert is paid for in this Stripe mode, so the booking
-- page can say so before the client sends a request.
create function public.payouts_expert_ready(p_secret text, p_expert_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return exists (
    select 1
    from public.expert_profiles e
    join public.payout_accounts p on p.user_id = e.user_id and p.livemode = live and p.transfers_active
    where e.id = p_expert_id and coalesce(e.hourly_rate, 0) > 0
  );
end;
$$;

-- Make a booking request. The price is worked out here from the expert's rate and
-- the slot's length. It is a paid booking when the price is above zero and the
-- expert can be paid in this mode; then the slot is held while the client pays.
create function public.booking_create(
  p_secret text,
  p_user_id uuid,
  p_expert_id uuid,
  p_slot_id uuid,
  p_title text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  expert public.expert_profiles%rowtype;
  slot public.availability_slots%rowtype;
  account text;
  minutes integer;
  price integer;
  paid boolean;
  new_id uuid;
begin
  select * into expert from public.expert_profiles e where e.id = p_expert_id;
  if not found then
    raise exception 'No such expert' using errcode = '23514';
  end if;
  if expert.user_id = p_user_id then
    raise exception 'You cannot book yourself' using errcode = '23514';
  end if;

  select * into slot from public.availability_slots s where s.id = p_slot_id;
  if not found or slot.expert_id <> p_expert_id then
    raise exception 'That time does not belong to this expert' using errcode = '23514';
  end if;
  if slot.start_time <= now() then
    raise exception 'That time has passed' using errcode = '23514';
  end if;

  minutes := greatest(1, (extract(epoch from (slot.end_time - slot.start_time)) / 60)::integer);
  price := round(coalesce(expert.hourly_rate, 0) * 100 * minutes / 60.0)::integer;

  select p.stripe_account_id into account
  from public.payout_accounts p
  where p.user_id = expert.user_id and p.livemode = live and p.transfers_active;

  paid := price > 0 and account is not null;

  insert into public.appointments (
    user_id, expert_id, availability_slot_id, title, description, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode, hold_expires_at
  )
  values (
    p_user_id, p_expert_id, p_slot_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
    slot.start_time, minutes, 'pending',
    case when paid then price else 0 end,
    case when paid then 'awaiting' else 'none' end,
    case when paid then live end,
    case when paid then now() + interval '45 minutes' end
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'paid', paid,
    'price_cents', case when paid then price else 0 end,
    'currency', 'usd',
    'minutes', minutes,
    'scheduled_at', slot.start_time
  );
end;
$$;

-- Tie the Stripe Checkout session to the booking it pays for.
create function public.booking_attach_checkout(p_secret text, p_id uuid, p_session_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.appointments
  set stripe_checkout_session_id = p_session_id
  where id = p_id and payment_status = 'awaiting' and payment_livemode = live;

  if not found then
    raise exception 'No booking is waiting for this payment' using errcode = '55000';
  end if;
end;
$$;

-- The client finished checkout: the card is held. From now the expert sees the request.
-- They have five days to answer, or until the session starts, or until an hour before
-- the bank drops the hold (p_capture_before, from Stripe), whichever comes first.
--
-- Returns what the server must do with the payment:
--   held     the booking has this payment (recorded now, or by an earlier call)
--   gone     the booking was given up in the meantime: release the hold
--   unknown  no booking of ours has this checkout: leave the payment alone
create function public.booking_payment_authorized(
  p_secret text,
  p_session_id text,
  p_payment_intent_id text,
  p_capture_before timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  known text;
begin
  update public.appointments
  set payment_status = 'authorized',
      stripe_payment_intent_id = p_payment_intent_id,
      hold_expires_at = least(now() + interval '5 days', scheduled_at, p_capture_before - interval '1 hour')
  where stripe_checkout_session_id = p_session_id
    and payment_livemode = live
    and payment_status = 'awaiting'
    and status = 'pending';

  if found then
    return 'held';
  end if;

  select coalesce(a.stripe_payment_intent_id, '') into known
  from public.appointments a
  where a.stripe_checkout_session_id = p_session_id and a.payment_livemode = live;

  if not found then
    return 'unknown';
  end if;
  return case when known = p_payment_intent_id then 'held' else 'gone' end;
end;
$$;

-- Give up a booking whose checkout was never finished, or whose hold went unanswered.
-- Returns the payment intent to release, if a card was held.
create function public.booking_give_up(p_secret text, p_id uuid, p_session_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  intent text;
begin
  update public.appointments
  set status = 'cancelled', payment_status = 'released', cancelled_by = 'system', hold_expires_at = null
  where (id = p_id or (p_session_id is not null and stripe_checkout_session_id = p_session_id))
    and payment_livemode = live
    and payment_status in ('awaiting', 'authorized')
    and status = 'pending'
  returning stripe_payment_intent_id into intent;

  return intent;
end;
$$;

-- Read a booking for the server: its state, and what the action asked for would do to the money.
create function public.booking_plan(p_secret text, p_id uuid, p_actor_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
  expert_user uuid;
  step text;
begin
  select * into b from public.appointments a where a.id = p_id;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  select e.user_id into expert_user from public.expert_profiles e where e.id = b.expert_id;

  if b.payment_status <> 'none' and b.payment_livemode is distinct from live then
    raise exception 'This booking was paid in the other Stripe mode' using errcode = '55000';
  end if;

  step := private.booking_decide(b, expert_user, p_actor_id, p_action, null);

  return jsonb_build_object(
    'step', step,
    'payment_intent', b.stripe_payment_intent_id,
    'checkout_session', b.stripe_checkout_session_id,
    'payment_status', b.payment_status,
    'price_cents', b.price_cents
  );
end;
$$;

-- Carry out an action once the server has done the money step that booking_plan named.
create function public.booking_apply(p_secret text, p_id uuid, p_actor_id uuid, p_action text, p_step text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  b public.appointments%rowtype;
  expert_user uuid;
  step text;
begin
  select * into b from public.appointments a where a.id = p_id for update;
  if not found then
    raise exception 'No such booking' using errcode = '42501';
  end if;
  select e.user_id into expert_user from public.expert_profiles e where e.id = b.expert_id;

  if b.payment_status <> 'none' and b.payment_livemode is distinct from live then
    raise exception 'This booking was paid in the other Stripe mode' using errcode = '55000';
  end if;

  step := private.booking_decide(b, expert_user, p_actor_id, p_action, p_step);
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
      cancelled_by = case
        when p_action = 'cancel' then case when expert_user = p_actor_id then 'expert' else 'client' end
        else cancelled_by
      end
  where id = p_id;
end;
$$;

-- What the periodic sweep has to do in this mode: holds to give up, and experts to pay.
-- An expert is paid an hour after the scheduled end, whoever did or did not press "complete".
create function public.bookings_due(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return jsonb_build_object(
    'lapsed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'checkout_session', a.stripe_checkout_session_id,
        'payment_intent', a.stripe_payment_intent_id
      ))
      from public.appointments a
      where a.payment_livemode = live
        and a.payment_status in ('awaiting', 'authorized')
        and a.status = 'pending'
        and a.hold_expires_at < now()
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'payment_intent', a.stripe_payment_intent_id,
        'account', p.stripe_account_id
      ))
      from public.appointments a
      join public.expert_profiles e on e.id = a.expert_id
      join public.payout_accounts p on p.user_id = e.user_id and p.livemode = live
      where a.payment_livemode = live
        and a.payment_status = 'captured'
        and a.payout_status = 'due'
        and a.status in ('approved', 'completed', 'cancelled')
        and a.risk_event is null
        and a.scheduled_at + make_interval(mins => a.duration_minutes) + interval '1 hour' < now()
    ), '[]'::jsonb)
  );
end;
$$;

create function public.booking_mark_paid_out(p_secret text, p_id uuid, p_transfer_id text, p_cents integer, p_currency text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.appointments
  set payout_status = 'paid', stripe_transfer_id = p_transfer_id, payout_cents = p_cents, payout_currency = lower(p_currency)
  where id = p_id and payment_livemode = live and payout_status = 'due' and payment_status = 'captured';
end;
$$;

-- Note a dispute, refund or fraud warning on the booking a payment belongs to.
-- Returns false when the payment is not a booking's.
create function public.booking_record_risk(p_secret text, p_payment_intent_id text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.appointments
  set risk_event = p_kind, risk_event_at = now()
  where stripe_payment_intent_id = p_payment_intent_id and payment_livemode = live;

  return found;
end;
$$;

revoke execute on function public.payouts_link_account(text, uuid, text, text) from public;
revoke execute on function public.payouts_set_active(text, text, boolean) from public;
revoke execute on function public.payouts_expert_ready(text, uuid) from public;
revoke execute on function public.booking_create(text, uuid, uuid, uuid, text, text) from public;
revoke execute on function public.booking_attach_checkout(text, uuid, text) from public;
revoke execute on function public.booking_payment_authorized(text, text, text, timestamptz) from public;
revoke execute on function public.booking_give_up(text, uuid, text) from public;
revoke execute on function public.booking_plan(text, uuid, uuid, text) from public;
revoke execute on function public.booking_apply(text, uuid, uuid, text, text) from public;
revoke execute on function public.bookings_due(text) from public;
revoke execute on function public.booking_mark_paid_out(text, uuid, text, integer, text) from public;
revoke execute on function public.booking_record_risk(text, text, text) from public;

grant execute on function public.payouts_link_account(text, uuid, text, text) to anon, authenticated;
grant execute on function public.payouts_set_active(text, text, boolean) to anon, authenticated;
grant execute on function public.payouts_expert_ready(text, uuid) to anon, authenticated;
grant execute on function public.booking_create(text, uuid, uuid, uuid, text, text) to anon, authenticated;
grant execute on function public.booking_attach_checkout(text, uuid, text) to anon, authenticated;
grant execute on function public.booking_payment_authorized(text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.booking_give_up(text, uuid, text) to anon, authenticated;
grant execute on function public.booking_plan(text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.booking_apply(text, uuid, uuid, text, text) to anon, authenticated;
grant execute on function public.bookings_due(text) to anon, authenticated;
grant execute on function public.booking_mark_paid_out(text, uuid, text, integer, text) to anon, authenticated;
grant execute on function public.booking_record_risk(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security.
-- ---------------------------------------------------------------------------

alter table public.payout_accounts enable row level security;

create policy "Read own payout account"
  on public.payout_accounts for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.payout_accounts from anon, authenticated;
grant select on table public.payout_accounts to authenticated;
grant select, insert, update, delete on table public.payout_accounts to service_role;

-- An expert does not see a request until the client's card is actually held.
drop policy "Read own bookings" on public.appointments;

create policy "Read own bookings"
  on public.appointments for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      payment_status <> 'awaiting'
      and expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
    )
  );
