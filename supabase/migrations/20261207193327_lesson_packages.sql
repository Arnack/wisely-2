-- Lesson packages.
--
-- A student pays for several lessons of one type at once, usually for less
-- each, while booking the first of them. The rest are booked later from what
-- is left: through the package's own secret link, or from the account it
-- belongs to. Packages are paid by card only.
--
-- How the money goes:
--   * The first lesson carries the payment exactly as a single paid booking
--     does: the card is held for the whole package, and charged when that
--     lesson is confirmed (at once, or when the expert approves). Declined,
--     cancelled before that, or left unpaid, nothing is charged and the
--     package never starts. A trigger keeps the package in step with it.
--   * Once charged, every lesson of the package is a "captured" booking that
--     points at the package's one payment. A lesson the student cancels in time,
--     or the expert cancels or declines, goes back to the package ("credit"):
--     no money moves. A lesson cancelled late is kept and paid to the expert.
--   * The expert is paid lesson by lesson, after each one, exactly as for a
--     single lesson: their share of the lesson, out of what the whole payment
--     settled at.
--   * Unused lessons are refunded on request (the student or the expert), or
--     by themselves six months after the charge. The service fee stays.
--   * A dispute freezes every lesson not yet paid out, and the package.
--
-- Everything that exists keeps its arguments and answers; only bookings that
-- belong to a package behave differently.

-- ---------------------------------------------------------------------------
-- What a lesson type offers: up to three sizes, each a number of lessons and a
-- discount, in basis points.
-- ---------------------------------------------------------------------------

create function private.valid_packages(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  item jsonb;
  seen integer[] := '{}';
  n integer;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 3 then
    return false;
  end if;
  for item in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(item) <> 'object'
      or (select count(*) from jsonb_object_keys(item)) <> 2
      or jsonb_typeof(item -> 'lessons') <> 'number'
      or jsonb_typeof(item -> 'off_bps') <> 'number'
      or (item ->> 'lessons') !~ '^[0-9]+$'
      or (item ->> 'off_bps') !~ '^[0-9]+$'
    then
      return false;
    end if;
    n := (item ->> 'lessons')::integer;
    if n < 2 or n > 20 or (item ->> 'off_bps')::integer > 3000 or n = any (seen) then
      return false;
    end if;
    seen := seen || n;
  end loop;
  return true;
end;
$$;

-- The price of one lesson in a package: the lesson type's, less the discount, to the cent.
create function private.package_lesson_cents(p_price integer, p_off_bps integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select ((p_price::bigint * (10000 - p_off_bps) + 5000) / 10000)::integer;
$$;

-- A package costs at most this much, so that one dispute cannot cost more.
create function private.package_max_cents()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 200000;
$$;

alter table public.services
  add column packages jsonb not null default '[]'::jsonb,
  add constraint services_packages_valid check (private.valid_packages(packages));

-- An offer that cannot be bought is refused when it is saved. A lesson type
-- that stops being paid by card, or becomes a trial, simply stops offering any.
create function private.check_service_packages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  each_cents integer;
begin
  if not new.pay_online or new.price_cents = 0 or new.newcomers_only then
    new.packages := '[]'::jsonb;
    return new;
  end if;
  -- A malformed offer is the check constraint's to refuse.
  if not private.valid_packages(new.packages) then
    return new;
  end if;
  for item in select * from jsonb_array_elements(new.packages) loop
    each_cents := private.package_lesson_cents(new.price_cents, (item ->> 'off_bps')::integer);
    if each_cents < private.min_paid_cents() then
      raise exception 'A lesson in a package costs at least % cents', private.min_paid_cents() using errcode = '23514';
    end if;
    if each_cents::bigint * (item ->> 'lessons')::integer > private.package_max_cents() then
      raise exception 'A package costs at most % cents', private.package_max_cents() using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;

create trigger services_check_packages
  before insert or update of packages, price_cents, pay_online, newcomers_only on public.services
  for each row execute function private.check_service_packages();

grant insert (packages) on table public.services to authenticated;
grant update (packages) on table public.services to authenticated;

-- ---------------------------------------------------------------------------
-- Packages.
-- ---------------------------------------------------------------------------

create table public.packages (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  -- Whose lessons these are. An account reads them through its client record.
  client_id uuid not null references public.clients (id),
  service_id uuid references public.services (id) on delete set null,
  -- The lesson type's name and length when it was bought.
  title text not null,
  minutes integer not null check (minutes between 5 and 480),
  lessons integer not null check (lessons between 2 and 20),
  off_bps integer not null check (off_bps between 0 and 3000),
  lesson_cents integer not null check (lesson_cents > 0),
  service_fee_cents integer not null default 0 check (service_fee_cents >= 0),
  -- The platform's fee, set when it was bought; the expert's share of each lesson.
  fee_bps integer not null,
  fee_fixed_cents integer not null default 0,
  expert_cents integer not null check (expert_cents >= 0 and expert_cents <= lesson_cents),
  livemode boolean not null,
  -- awaiting: the first lesson is not confirmed yet; active: charged; released: never charged.
  status text not null default 'awaiting' check (status in ('awaiting', 'active', 'released')),
  first_appointment_id uuid unique,
  stripe_payment_intent_id text,
  charged_at timestamptz,
  expires_at timestamptz,
  refunded_lessons integer not null default 0 check (refunded_lessons >= 0),
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  -- A refund asked of Stripe and not yet written down here: these lessons cannot be booked meanwhile.
  refund_pending_lessons integer not null default 0 check (refund_pending_lessons >= 0),
  refund_pending_cents integer not null default 0 check (refund_pending_cents >= 0),
  refund_pending_at timestamptz,
  -- Refunds given up on: each new attempt gets a key of its own at Stripe.
  refund_attempts integer not null default 0 check (refund_attempts >= 0),
  refund_failed_at timestamptz,
  risk_event text,
  risk_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint packages_price_cap check (lessons::bigint * lesson_cents <= 200000),
  constraint packages_refunds_fit check (refunded_lessons + refund_pending_lessons <= lessons)
);

create index packages_client_idx on public.packages (client_id, created_at);
create index packages_expert_idx on public.packages (expert_id, created_at);
create unique index packages_payment_idx on public.packages (stripe_payment_intent_id) where stripe_payment_intent_id is not null;

create trigger packages_touch_updated_at
  before update on public.packages
  for each row execute function private.touch_updated_at();

alter table public.appointments
  add column package_id uuid references public.packages (id);

create index appointments_package_idx on public.appointments (package_id) where package_id is not null;

-- One payment, one booking, as before, except that the lessons of a package all
-- point at the package's one payment.
alter table public.appointments drop constraint appointments_stripe_payment_intent_id_key;
create unique index appointments_payment_intent_single_idx
  on public.appointments (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null and package_id is null;
create index appointments_payment_intent_idx
  on public.appointments (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null and package_id is not null;

alter table public.packages
  add constraint packages_first_appointment_fkey
  foreign key (first_appointment_id) references public.appointments (id) on delete set null;

-- The secret links packages are used by. Kept apart, as the booking links are.
create table private.package_tokens (
  package_id uuid primary key references public.packages (id) on delete cascade,
  token text not null unique
);

revoke all on table private.package_tokens from public, anon, authenticated;

-- Whether a lesson of a package uses one of its lessons: confirmed or taught;
-- asked for and still able to be confirmed (a request nobody answered before
-- its time goes back); or cancelled late (kept and paid).
create function private.lesson_counts(a public.appointments)
returns boolean
language sql
stable
set search_path = ''
as $$
  select a.status in ('approved', 'completed')
    or (a.status = 'pending' and a.scheduled_at > now())
    or (a.status = 'cancelled' and a.payout_status <> 'none');
$$;

-- The lessons a package has used.
create function private.package_used(p_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.appointments a
  where a.package_id = p_id and private.lesson_counts(a);
$$;

create function private.package_left(pk public.packages)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(pk.lessons - private.package_used(pk.id) - pk.refunded_lessons - pk.refund_pending_lessons, 0);
$$;

-- What the card was charged for a booking: its own price and fee, or, for a
-- lesson of a package, the whole package's. A lesson's share is worked out of it.
create function private.charged_cents(b public.appointments)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when b.package_id is null then b.price_cents + coalesce(b.service_fee_cents, 0)
    else (select pk.lessons * pk.lesson_cents + pk.service_fee_cents from public.packages pk where pk.id = b.package_id)
  end;
$$;

-- What has gone back from that charge already, or is on its way back: nothing,
-- for a single booking that is still to be paid out.
create function private.refunded_from_charge(b public.appointments)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when b.package_id is null then 0
    else coalesce((select pk.refunded_cents + pk.refund_pending_cents from public.packages pk where pk.id = b.package_id), 0)
  end;
$$;

-- The package follows its first lesson until it is charged, and its client's
-- bookings when they move to another record (a guest claimed into an account).
create function private.package_follow_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.package_id is null then
    return new;
  end if;

  if old.payment_status in ('awaiting', 'authorized') and new.payment_status = 'captured' then
    update public.packages
    set status = 'active',
        stripe_payment_intent_id = new.stripe_payment_intent_id,
        charged_at = now(),
        expires_at = now() + interval '6 months'
    where id = new.package_id and status = 'awaiting' and first_appointment_id = new.id;
  elsif old.payment_status in ('awaiting', 'authorized') and new.payment_status in ('released', 'none') then
    update public.packages
    set status = 'released'
    where id = new.package_id and status = 'awaiting' and first_appointment_id = new.id;
  end if;

  if new.client_id is distinct from old.client_id then
    update public.packages set client_id = new.client_id where id = new.package_id;
  end if;

  return new;
end;
$$;

create trigger appointments_package_follow
  after update of payment_status, client_id on public.appointments
  for each row execute function private.package_follow_booking();

-- ---------------------------------------------------------------------------
-- What a booking of a package may do. Same rules as before for everything
-- else; the only new step is "credit": the lesson goes back to its package.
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
      return case when now() <= b.scheduled_at - interval '24 hours' then 'credit' else 'keep' end;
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

-- b must be locked by the caller.
create or replace function private.booking_apply_as(p_live boolean, b public.appointments, p_role text, p_action text, p_step text)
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
        -- Back to the package: nothing is owed to the expert for it.
        when step = 'credit' then 'none'
        -- A lesson of a paid package, confirmed: owed to the expert once it has taken place.
        when p_action = 'approve' and b.package_id is not null and b.payment_status = 'captured' then 'due'
        else payout_status
      end,
      hold_expires_at = case when step in ('capture', 'release') then null else hold_expires_at end,
      refunded_cents = case when step = 'refund' then private.refund_cents(b, p_role) else refunded_cents end,
      cancelled_by = case when p_action = 'cancel' then p_role else cancelled_by end
  where id = b.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Paying experts: a lesson of a package is paid like any booking, its share
-- worked out of the whole package's payment. Same arguments and answers as
-- before, plus `refunded_cents` (what may already have gone back from the
-- charge) and `package` on each session.
-- ---------------------------------------------------------------------------

create or replace function public.bookings_due(p_secret text)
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
        'account', p.stripe_account_id,
        'price_cents', a.price_cents,
        'charged_cents', private.charged_cents(a),
        'refunded_cents', private.refunded_from_charge(a),
        'package', a.package_id is not null,
        'expert_cents', a.expert_cents
      ))
      from public.appointments a
      join public.expert_profiles e on e.id = a.expert_id
      join public.payout_accounts p on p.user_id = e.user_id and p.livemode = live and p.rail = 'connect'
      where a.payment_livemode = live
        and a.payment_status = 'captured'
        and a.payout_status = 'due'
        and a.status in ('approved', 'completed', 'cancelled')
        and a.risk_event is null
        and a.scheduled_at + make_interval(mins => a.duration_minutes) + interval '1 hour' < now()
    ), '[]'::jsonb),
    'global', coalesce((
      select jsonb_agg(g.item)
      from (
        select jsonb_build_object(
          'user_id', e.user_id,
          'account', p.stripe_account_id,
          'sessions', jsonb_agg(jsonb_build_object(
            'id', a.id,
            'payment_intent', a.stripe_payment_intent_id,
            'price_cents', a.price_cents,
            'charged_cents', private.charged_cents(a),
            'refunded_cents', private.refunded_from_charge(a),
            'package', a.package_id is not null,
            'expert_cents', a.expert_cents
          ) order by a.scheduled_at)
        ) as item
        from public.appointments a
        join public.expert_profiles e on e.id = a.expert_id
        join public.payout_accounts p
          on p.user_id = e.user_id and p.livemode = live and p.rail = 'global' and p.transfers_active
        where a.payment_livemode = live
          and a.payment_status = 'captured'
          and a.payout_status = 'due'
          and a.status in ('approved', 'completed', 'cancelled')
          and a.risk_event is null
          and a.scheduled_at + make_interval(mins => a.duration_minutes) + interval '1 hour' < now()
          and not exists (
            select 1
            from public.payout_batches x
            where x.user_id = e.user_id
              and x.livemode = live
              and (x.status in ('open', 'held') or x.created_at > now() - interval '7 days')
          )
        group by e.user_id, p.stripe_account_id
      ) g
    ), '[]'::jsonb),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id,
        'user_id', x.user_id,
        'account', x.stripe_account_id,
        'amount_cents', x.amount_cents,
        'currency', x.currency,
        'status', x.status,
        'intent', x.stripe_payout_intent_id,
        'failure', x.failure
      ) order by x.created_at)
      from public.payout_batches x
      where x.livemode = live
        and (x.status in ('open', 'sent') or (x.status = 'paid' and x.paid_at > now() - interval '14 days'))
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.payout_batch_reserve(p_secret text, p_user_id uuid, p_currency text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  account text;
  payout_fee integer;
  item record;
  b public.appointments%rowtype;
  charged integer;
  ids uuid[] := '{}';
  shares bigint[] := '{}';
  share bigint;
  gross bigint := 0;
  settled_sum bigint := 0;
  charged_sum bigint := 0;
  fee bigint;
  part bigint;
  taken bigint := 0;
  nets integer[] := '{}';
  i integer;
  batch_id uuid := gen_random_uuid();
begin
  if p_currency is null or p_currency !~ '^[A-Za-z]{3}$' then
    raise exception 'Unknown currency' using errcode = '22023';
  end if;

  -- Locks the expert's account row: two sweeps cannot reserve for one expert at the same time.
  select p.stripe_account_id, coalesce(c.payout_fee_cents, 0) into account, payout_fee
  from public.payout_accounts p
  left join public.payout_countries c on c.code = upper(p.country)
  where p.user_id = p_user_id and p.livemode = live and p.rail = 'global' and p.transfers_active
  for update of p;

  if not found then
    raise exception 'This expert cannot be paid this way right now' using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.payout_batches x
    where x.user_id = p_user_id
      and x.livemode = live
      and (x.status in ('open', 'held') or x.created_at > now() - interval '7 days')
  ) then
    raise exception 'This expert has a payout under way, or was paid within the week' using errcode = '55000';
  end if;

  for item in
    select x.id, x.settled_cents
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(id uuid, settled_cents integer)
  loop
    select a.* into b
    from public.appointments a
    join public.expert_profiles e on e.id = a.expert_id
    where a.id = item.id and e.user_id = p_user_id
    for update of a;

    if not found
      or b.id = any (ids)
      or b.payment_livemode is distinct from live
      or b.payment_status <> 'captured'
      or b.payout_status <> 'due'
      or b.status not in ('approved', 'completed', 'cancelled')
      or b.risk_event is not null
      or b.scheduled_at + make_interval(mins => b.duration_minutes) + interval '1 hour' >= now()
      or coalesce(b.price_cents, 0) <= 0
      or b.expert_cents is null
      or coalesce(item.settled_cents, 0) <= 0
    then
      raise exception 'A session in this payout has changed' using errcode = '40001';
    end if;

    -- The whole payment, which for a lesson of a package is the package's.
    charged := private.charged_cents(b);
    -- The expert's part of what the payment settled at, rounded down to the cent.
    share := item.settled_cents::bigint * b.expert_cents / charged;
    ids := ids || b.id;
    shares := shares || share;
    gross := gross + share;
    settled_sum := settled_sum + item.settled_cents;
    charged_sum := charged_sum + charged;
  end loop;

  if gross <= 0 or gross > 2147483647 then
    raise exception 'Nothing to pay' using errcode = '55000';
  end if;

  -- The payout's cost in p_currency, at the rate these payments settled at.
  fee := (payout_fee::bigint * settled_sum + charged_sum / 2) / charged_sum;

  -- Not worth sending yet.
  if fee * 4 > gross then
    return null;
  end if;

  -- Each session carries its part of the cost; the last one takes what rounding leaves.
  for i in 1 .. cardinality(ids) loop
    if i = cardinality(ids) then
      part := fee - taken;
    else
      part := fee * shares[i] / gross;
    end if;
    taken := taken + part;
    nets := nets || (shares[i] - part)::integer;
  end loop;

  insert into public.payout_batches (id, user_id, livemode, stripe_account_id, amount_cents, fee_cents, currency, sessions)
  values (batch_id, p_user_id, live, account, (gross - fee)::integer, fee::integer, lower(p_currency), cardinality(ids));

  update public.appointments a
  set payout_status = 'batched',
      payout_batch_id = batch_id,
      payout_cents = s.net,
      payout_currency = lower(p_currency)
  from unnest(ids, nets) as s(id, net)
  where a.id = s.id;

  return jsonb_build_object(
    'id', batch_id,
    'user_id', p_user_id,
    'account', account,
    'amount_cents', (gross - fee)::integer,
    'fee_cents', fee::integer,
    'currency', lower(p_currency),
    'status', 'open',
    'intent', null,
    'failure', null
  );
end;
$$;

-- A refund of a package's payment that this site made itself is not a risk:
-- its lessons already taught are still paid. A dispute or a fraud warning
-- freezes every lesson not yet paid, and the package. True when the payment
-- belongs to a booking.
create or replace function public.booking_record_risk(p_secret text, p_payment_intent_id text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.appointments
  set risk_event = case when risk_event = 'charge.dispute.created' then risk_event else p_kind end,
      risk_event_at = case when risk_event = 'charge.dispute.created' then risk_event_at else now() end,
      disputed_at = case when p_kind = 'charge.dispute.created' then coalesce(disputed_at, now()) else disputed_at end
  where stripe_payment_intent_id = p_payment_intent_id
    and payment_livemode = live
    and (package_id is null or p_kind <> 'charge.refunded');

  update public.packages
  set risk_event = case when risk_event = 'charge.dispute.created' then risk_event else p_kind end,
      risk_event_at = case when risk_event = 'charge.dispute.created' then risk_event_at else now() end
  where stripe_payment_intent_id = p_payment_intent_id
    and livemode = live
    and p_kind <> 'charge.refunded';

  return exists (
    select 1 from public.appointments a
    where a.stripe_payment_intent_id = p_payment_intent_id and a.payment_livemode = live
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- What a package looks like, to whoever holds it.
-- ---------------------------------------------------------------------------

create function private.package_view(pk public.packages, p_with_tokens boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', pk.id,
    'token', case when p_with_tokens then (select t.token from private.package_tokens t where t.package_id = pk.id) end,
    'status', pk.status,
    'livemode', pk.livemode,
    'title', pk.title,
    'minutes', pk.minutes,
    'lessons', pk.lessons,
    'used', private.package_used(pk.id),
    'left', case when pk.status = 'active' then private.package_left(pk) else 0 end,
    'refunded_lessons', pk.refunded_lessons,
    'refunded_cents', pk.refunded_cents,
    'refunding', pk.refund_pending_lessons > 0,
    'off_bps', pk.off_bps,
    'lesson_cents', pk.lesson_cents,
    'price_cents', pk.lessons * pk.lesson_cents,
    'service_fee_cents', pk.service_fee_cents,
    'charged_at', pk.charged_at,
    'expires_at', pk.expires_at,
    'frozen', pk.risk_event is not null and pk.risk_event <> 'charge.refunded',
    'expert', (
      select jsonb_build_object(
        'id', e.id, 'user_id', e.user_id, 'handle', e.handle, 'name', u.full_name, 'avatar_url', u.avatar_url,
        'timezone', e.timezone, 'field', e.field, 'confirm_mode', e.confirm_mode
      )
      from public.expert_profiles e
      join public.users u on u.id = e.user_id
      where e.id = pk.expert_id
    ),
    'service', (
      select jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name, 'active', s.is_active, 'minutes', s.duration_minutes)
      from public.services s
      where s.id = pk.service_id
    ),
    'client', (
      select jsonb_build_object('id', c.id, 'name', c.name, 'user_id', c.user_id)
      from public.clients c
      where c.id = pk.client_id
    ),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'token', case when p_with_tokens then (select t.token from private.booking_tokens t where t.appointment_id = a.id) end,
        'scheduled_at', a.scheduled_at,
        'ends_at', a.ends_at,
        'status', a.status,
        'counted', private.lesson_counts(a)
      ) order by a.scheduled_at)
      from public.appointments a
      where a.package_id = pk.id
    ), '[]'::jsonb)
  );
$$;

-- By the package's secret link. Null when the link is nobody's.
create function public.package_by_token(p_secret text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  pk public.packages%rowtype;
begin
  select p.* into pk
  from public.packages p
  join private.package_tokens t on t.package_id = p.id
  where t.token = p_token and p.livemode = live;
  if not found then
    return null;
  end if;
  return private.package_view(pk, true);
end;
$$;

-- An account's own packages, links included: the ones it is using or has used.
create function public.packages_for_user(p_secret text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return coalesce((
    select jsonb_agg(private.package_view(pk, true) order by pk.created_at desc)
    from public.packages pk
    join public.clients c on c.id = pk.client_id
    where c.user_id = p_user_id and pk.status = 'active' and pk.livemode = live
  ), '[]'::jsonb);
end;
$$;

-- An expert's view of one client's packages: no links, which are the client's.
create function public.packages_of_client(p_client_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.clients c
    join public.expert_profiles e on e.id = c.expert_id
    where c.id = p_client_id and e.user_id = (select auth.uid())
  ) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(private.package_view(pk, false) order by pk.created_at desc)
    from public.packages pk
    where pk.client_id = p_client_id and pk.status = 'active'
  ), '[]'::jsonb);
end;
$$;

-- The lesson's place in its package, for a booking's own page and card.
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

-- ---------------------------------------------------------------------------
-- Buying a package while booking its first lesson.
-- ---------------------------------------------------------------------------

-- Everything booking_request checks and does, for the first lesson, and then
-- the package around it. p_lessons is one of the sizes the lesson type offers.
-- The checkout that follows holds the whole package's price plus the service fee.
create function public.package_request(
  p_secret text,
  p_expert_id uuid,
  p_service_id uuid,
  p_start timestamptz,
  p_user_id uuid,
  p_name text,
  p_email text,
  p_contact text,
  p_note text,
  p_lessons integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  svc public.services%rowtype;
  offer jsonb;
  r jsonb;
  b public.appointments%rowtype;
  each_cents integer;
  fee integer;
  share integer;
  pk_id uuid;
  pk_token text;
begin
  select * into svc from public.services s where s.id = p_service_id and s.expert_id = p_expert_id and s.is_active;
  if not found then
    raise exception 'That is not offered any more' using errcode = '23514';
  end if;
  select x into offer
  from jsonb_array_elements(svc.packages) as x
  where (x ->> 'lessons')::integer = p_lessons;
  if offer is null or svc.newcomers_only then
    raise exception 'That package is not offered' using errcode = '23514';
  end if;

  r := public.booking_request(p_secret, p_expert_id, p_service_id, p_start, p_user_id, p_name, p_email, p_contact, p_note);
  if not coalesce((r ->> 'paid')::boolean, false) then
    raise exception 'Packages are paid by card, and this expert cannot take card payments now' using errcode = '23514';
  end if;

  select * into b from public.appointments a where a.id = (r ->> 'id')::uuid for update;

  each_cents := private.package_lesson_cents(svc.price_cents, (offer ->> 'off_bps')::integer);
  if each_cents < private.min_paid_cents() or each_cents::bigint * p_lessons > private.package_max_cents() then
    raise exception 'That package is not offered' using errcode = '23514';
  end if;

  -- The platform's fee on each lesson, as on a single lesson at this price.
  fee := least(((each_cents::bigint * b.fee_bps + 5000) / 10000)::integer + coalesce(b.fee_fixed_cents, 0), each_cents / 2);
  share := each_cents - fee;

  insert into public.packages (
    expert_id, client_id, service_id, title, minutes, lessons, off_bps, lesson_cents, service_fee_cents,
    fee_bps, fee_fixed_cents, expert_cents, livemode, first_appointment_id
  )
  values (
    p_expert_id, b.client_id, svc.id, svc.name, svc.duration_minutes, p_lessons, (offer ->> 'off_bps')::integer, each_cents,
    coalesce(b.service_fee_cents, 0), b.fee_bps, coalesce(b.fee_fixed_cents, 0), share, b.payment_livemode, b.id
  )
  returning id into pk_id;

  pk_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into private.package_tokens (package_id, token) values (pk_id, pk_token);

  -- The first lesson is one lesson of the package: its price and share are a lesson's.
  update public.appointments
  set package_id = pk_id, price_cents = each_cents, service_fee_cents = 0, expert_cents = share
  where id = b.id;

  return r || jsonb_build_object(
    'package_id', pk_id,
    'package_token', pk_token,
    'lessons', p_lessons,
    'off_bps', (offer ->> 'off_bps')::integer,
    'lesson_cents', each_cents,
    'price_cents', each_cents * p_lessons,
    'service_fee_cents', coalesce(b.service_fee_cents, 0),
    'charged_cents', each_cents * p_lessons + coalesce(b.service_fee_cents, 0),
    'expert_cents', share
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Booking a lesson from a package.
-- ---------------------------------------------------------------------------

-- By the package's secret link (p_token), or as the account it belongs to
-- (p_package_id and p_user_id). An email address typed somewhere never spends a
-- package. The lesson is confirmed at once, or waits for the expert, as the
-- expert has set; nothing is charged.
create function public.package_book(
  p_secret text,
  p_token text,
  p_package_id uuid,
  p_user_id uuid,
  p_start timestamptz,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  pk public.packages%rowtype;
  expert public.expert_profiles%rowtype;
  svc public.services%rowtype;
  client public.clients%rowtype;
  auto boolean;
  new_status text;
  new_id uuid;
  new_token text;
begin
  if p_token is not null then
    select p.* into pk
    from public.packages p
    where p.id = (select t.package_id from private.package_tokens t where t.token = p_token);
  elsif p_package_id is not null and p_user_id is not null then
    select p.* into pk
    from public.packages p
    join public.clients c on c.id = p.client_id
    where p.id = p_package_id and c.user_id = p_user_id;
  end if;
  if pk.id is null then
    raise exception 'No such package' using errcode = '42501';
  end if;

  -- One booking at a time per expert, as when booking any lesson.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || pk.expert_id::text, 0));
  select * into pk from public.packages p where p.id = pk.id for update;

  if pk.livemode is distinct from live then
    raise exception 'This package was paid in the other Stripe mode' using errcode = '55000';
  end if;
  if pk.status <> 'active' then
    raise exception 'This package is not paid for' using errcode = '55000';
  end if;
  if pk.risk_event is not null and pk.risk_event <> 'charge.refunded' then
    raise exception 'This package is on hold' using errcode = '55000';
  end if;
  if private.package_left(pk) <= 0 then
    raise exception 'No lessons are left in this package' using errcode = '55000';
  end if;

  select * into expert from public.expert_profiles e where e.id = pk.expert_id;
  select * into svc from public.services s where s.id = pk.service_id and s.is_active;
  if not found then
    raise exception 'This lesson is not offered any more' using errcode = '23514';
  end if;
  -- A lesson that has changed length is not the one paid for: what is left can be refunded.
  if svc.duration_minutes <> pk.minutes then
    raise exception 'This lesson has changed since the package was bought' using errcode = '23514';
  end if;

  if p_start is null or p_start >= pk.expires_at or not exists (
    select 1
    from public.open_times(pk.expert_id, svc.id, (p_start at time zone expert.timezone)::date, 1) as t
    where t.starts_at = p_start
  ) then
    raise exception 'That time is no longer open' using errcode = '23505';
  end if;

  select * into client from public.clients c where c.id = pk.client_id;

  if (
    select count(*) from public.appointments a
    where a.client_id = client.id and a.status in ('pending', 'approved') and a.scheduled_at > now()
      and not a.added_by_expert
  ) >= 10 then
    raise exception 'You already have ten upcoming bookings here' using errcode = '54000';
  end if;

  auto := expert.confirm_mode = 'instant';
  new_status := case when auto then 'approved' else 'pending' end;

  insert into public.appointments (
    user_id, expert_id, client_id, service_id, title, description, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode, stripe_payment_intent_id,
    fee_bps, fee_fixed_cents, expert_cents, service_fee_cents, payout_status,
    is_trial, auto_confirm, booked_email, package_id
  )
  values (
    client.user_id, pk.expert_id, client.id, svc.id, svc.name, nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
    p_start, svc.duration_minutes, new_status,
    pk.lesson_cents, 'captured', pk.livemode, pk.stripe_payment_intent_id,
    pk.fee_bps, pk.fee_fixed_cents, pk.expert_cents, 0, case when auto then 'due' else 'none' end,
    false, auto, client.email, pk.id
  )
  returning id into new_id;

  new_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into private.booking_tokens (appointment_id, token) values (new_id, new_token);

  return jsonb_build_object(
    'id', new_id,
    'token', new_token,
    'status', new_status,
    'package_id', pk.id,
    'left', private.package_left(pk),
    'scheduled_at', p_start,
    'minutes', svc.duration_minutes
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Refunding what is left.
-- ---------------------------------------------------------------------------

-- Step one: put the unused lessons aside and say what to refund at Stripe.
-- Who asks: whoever holds the link (p_token), the account it belongs to or its
-- expert (p_package_id with p_actor_id), or the sweep (p_expired: once it has
-- run out, or to finish a refund left half done). A refund already under way
-- is handed back as it is, so asking again after a failure finishes the same
-- refund instead of making a second.
create function public.package_refund_begin(
  p_secret text,
  p_token text,
  p_package_id uuid,
  p_actor_id uuid,
  p_expired boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  pk public.packages%rowtype;
  id_found uuid;
  role text;
  n integer;
begin
  if p_token is not null then
    select t.package_id into id_found from private.package_tokens t where t.token = p_token;
    role := 'client';
  elsif p_package_id is not null and coalesce(p_expired, false) then
    id_found := p_package_id;
    role := 'system';
  elsif p_package_id is not null and p_actor_id is not null then
    select p.id,
           case when e.user_id = p_actor_id then 'expert' when c.user_id = p_actor_id then 'client' end
    into id_found, role
    from public.packages p
    join public.expert_profiles e on e.id = p.expert_id
    join public.clients c on c.id = p.client_id
    where p.id = p_package_id and (e.user_id = p_actor_id or c.user_id = p_actor_id);
  end if;
  if id_found is null or role is null then
    raise exception 'No such package' using errcode = '42501';
  end if;

  -- The same lock as booking: no lesson can be booked from it meanwhile.
  select p.expert_id into pk.expert_id from public.packages p where p.id = id_found;
  perform pg_advisory_xact_lock(hashtextextended('booking:' || pk.expert_id::text, 0));
  select * into pk from public.packages p where p.id = id_found for update;

  if pk.livemode is distinct from live then
    raise exception 'This package was paid in the other Stripe mode' using errcode = '55000';
  end if;
  if pk.status <> 'active' or pk.stripe_payment_intent_id is null then
    raise exception 'This package is not paid for' using errcode = '55000';
  end if;
  if pk.refund_pending_lessons = 0 then
    if role = 'system' and pk.expires_at > now() then
      raise exception 'This package has not run out yet' using errcode = '55000';
    end if;
    if pk.risk_event is not null and pk.risk_event <> 'charge.refunded' then
      raise exception 'This package is on hold' using errcode = '55000';
    end if;
    n := private.package_left(pk);
    if n <= 0 then
      raise exception 'No lessons are left to refund' using errcode = '55000';
    end if;
    update public.packages
    set refund_pending_lessons = n, refund_pending_cents = n * pk.lesson_cents, refund_pending_at = now(), refund_failed_at = null
    where id = pk.id
    returning * into pk;
  end if;

  return jsonb_build_object(
    'id', pk.id,
    'role', role,
    'payment_intent', pk.stripe_payment_intent_id,
    'lessons', pk.refund_pending_lessons,
    'cents', pk.refund_pending_cents,
    -- One key per refund: the lessons refunded before it, and the attempts given up, tell them apart.
    'key', 'package-refund-' || pk.id || '-' || pk.refunded_lessons || '-' || pk.refund_attempts
  );
end;
$$;

-- Step two, once Stripe has answered: done, or given up (the lessons can be
-- booked again). Server only.
create function public.package_refund_finish(p_secret text, p_package_id uuid, p_done boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  pk public.packages%rowtype;
begin
  select * into pk from public.packages p where p.id = p_package_id and p.livemode = live for update;
  if not found then
    raise exception 'No such package' using errcode = '42501';
  end if;
  if pk.refund_pending_lessons = 0 then
    return private.package_view(pk, false);
  end if;

  if p_done then
    update public.packages
    set refunded_lessons = refunded_lessons + refund_pending_lessons,
        refunded_cents = refunded_cents + refund_pending_cents,
        refund_pending_lessons = 0, refund_pending_cents = 0, refund_pending_at = null
    where id = pk.id
    returning * into pk;
  else
    update public.packages
    set refund_pending_lessons = 0, refund_pending_cents = 0, refund_pending_at = null, refund_failed_at = now(),
        refund_attempts = refund_attempts + 1
    where id = pk.id
    returning * into pk;
  end if;
  return private.package_view(pk, false);
end;
$$;

-- A refund Stripe gave up on after it was made (a closed card): the money came
-- back to the platform. Noted for a person; the lessons stay refunded.
create function public.package_refund_failed(p_secret text, p_payment_intent_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  update public.packages
  set refund_failed_at = now()
  where stripe_payment_intent_id = p_payment_intent_id and livemode = live;
  return found;
end;
$$;

-- For the sweep: packages run out with lessons left, and refunds that were
-- begun and never finished (the server stopped in between).
create function public.packages_due(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return jsonb_build_object(
    'expired', coalesce((
      select jsonb_agg(pk.id order by pk.expires_at)
      from public.packages pk
      where pk.livemode = live
        and pk.status = 'active'
        and pk.expires_at < now()
        and pk.refund_pending_lessons = 0
        and (pk.risk_event is null or pk.risk_event = 'charge.refunded')
        and private.package_left(pk) > 0
    ), '[]'::jsonb),
    'unfinished', coalesce((
      select jsonb_agg(pk.id order by pk.refund_pending_at)
      from public.packages pk
      where pk.livemode = live
        and pk.refund_pending_lessons > 0
        and pk.refund_pending_at < now() - interval '10 minutes'
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may read and call what.
-- ---------------------------------------------------------------------------

alter table public.packages enable row level security;

-- Whether a client record is the asking account's own. Clients never read the
-- records themselves (they are the expert's), so this looks for them.
create function private.is_own_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.clients c where c.id = p_client_id and c.user_id = (select auth.uid())
  );
$$;

-- The expert, once there is money on it; the account whose lessons they are, unless it never started.
create policy "Read own packages"
  on public.packages for select to authenticated
  using (
    (
      status = 'active'
      and expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
    )
    or (status <> 'released' and private.is_own_client(client_id))
  );

revoke all on table public.packages from anon, authenticated;
grant select on table public.packages to authenticated;
grant select, insert, update, delete on table public.packages to service_role;

revoke execute on function private.valid_packages(jsonb) from public, anon, authenticated;
revoke execute on function private.package_lesson_cents(integer, integer) from public, anon, authenticated;
revoke execute on function private.package_max_cents() from public, anon, authenticated;
revoke execute on function private.check_service_packages() from public, anon, authenticated;
revoke execute on function private.lesson_counts(public.appointments) from public, anon, authenticated;
revoke execute on function private.package_used(uuid) from public, anon, authenticated;
revoke execute on function private.package_left(public.packages) from public, anon, authenticated;
revoke execute on function private.charged_cents(public.appointments) from public, anon, authenticated;
revoke execute on function private.refunded_from_charge(public.appointments) from public, anon, authenticated;
revoke execute on function private.package_follow_booking() from public, anon, authenticated;
revoke execute on function private.package_view(public.packages, boolean) from public, anon, authenticated;

-- The check constraint on a lesson type, and the read policy above, run as whoever asks.
grant execute on function private.valid_packages(jsonb) to authenticated;
revoke execute on function private.is_own_client(uuid) from public, anon;
grant execute on function private.is_own_client(uuid) to authenticated;

revoke execute on function public.package_by_token(text, text) from public;
revoke execute on function public.packages_for_user(text, uuid) from public;
revoke execute on function public.packages_of_client(uuid) from public, anon;
revoke execute on function public.package_request(text, uuid, uuid, timestamptz, uuid, text, text, text, text, integer) from public;
revoke execute on function public.package_book(text, text, uuid, uuid, timestamptz, text) from public;
revoke execute on function public.package_refund_begin(text, text, uuid, uuid, boolean) from public;
revoke execute on function public.package_refund_finish(text, uuid, boolean) from public;
revoke execute on function public.package_refund_failed(text, text) from public;
revoke execute on function public.packages_due(text) from public;

-- Guarded by the server secret, like the other booking functions.
grant execute on function public.package_by_token(text, text) to anon, authenticated;
grant execute on function public.packages_for_user(text, uuid) to anon, authenticated;
grant execute on function public.package_request(text, uuid, uuid, timestamptz, uuid, text, text, text, text, integer) to anon, authenticated;
grant execute on function public.package_book(text, text, uuid, uuid, timestamptz, text) to anon, authenticated;
grant execute on function public.package_refund_begin(text, text, uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.package_refund_finish(text, uuid, boolean) to anon, authenticated;
grant execute on function public.package_refund_failed(text, text) to anon, authenticated;
grant execute on function public.packages_due(text) to anon, authenticated;
grant execute on function public.packages_of_client(uuid) to authenticated;
