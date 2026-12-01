-- Session fees that depend on the expert and their country, and payouts to
-- experts outside Stripe Connect's reach.
--
-- Wisely's fee on a session is a percentage plus a fixed amount. The fixed amount
-- depends on the country the expert is paid in (what it costs to pay there); the
-- percentage falls for an expert with a clean record, and for one with a high
-- rating. Both are worked out here when a booking is made and written on the
-- booking, so a later change never alters a booking already made.
--
-- Experts in countries Stripe Connect does not reach from the UK are paid from the
-- platform's Stripe financial account instead (the "global" rail): at most once a
-- week, one payout per expert for all their sessions that are due. The payout is
-- written here before any money moves, and a session can be in one payout only.

-- ---------------------------------------------------------------------------
-- Where experts can be paid.
-- ---------------------------------------------------------------------------

create table public.payout_countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  -- connect: a Stripe connected account, paid per session.
  -- global: a bank payout from the platform's financial account, paid weekly.
  rail text not null check (rail in ('connect', 'global')),
  -- The fixed part of the fee on each session with an expert paid here, in US cents.
  fee_fixed_cents integer not null check (fee_fixed_cents >= 0),
  -- Whether experts here can be paid on the live site. Test mode offers every country.
  live_enabled boolean not null default false
);

insert into public.payout_countries (code, rail, fee_fixed_cents, live_enabled)
select c, 'connect', 50, true
from unnest(array[
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GI', 'GR', 'HU', 'IE', 'IT',
  'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'GB'
]) as c;

-- The global rail stays off on the live site until it is switched on per country.
insert into public.payout_countries (code, rail, fee_fixed_cents, live_enabled) values
  ('AU', 'global', 75, false),
  ('CA', 'global', 75, false),
  ('US', 'global', 100, false),
  ('NZ', 'global', 350, false),
  ('SG', 'global', 350, false),
  ('IN', 'global', 350, false),
  ('IL', 'global', 350, false),
  ('MX', 'global', 350, false);

alter table public.payout_accounts
  add column rail text not null default 'connect' check (rail in ('connect', 'global'));

-- ---------------------------------------------------------------------------
-- The fee and the expert's share, on the booking.
-- ---------------------------------------------------------------------------

alter table public.appointments
  -- The percentage part of the fee, in hundredths of a percent, as it stood at booking time.
  add column fee_bps integer check (fee_bps between 0 and 10000),
  -- The fixed part of the fee, in cents of the booking's currency.
  add column fee_fixed_cents integer check (fee_fixed_cents >= 0),
  -- What the expert receives out of price_cents. Their payout is this share of what the charge settled at.
  add column expert_cents integer check (expert_cents >= 0),
  -- Set once when the client's bank disputes the payment, and never cleared.
  add column disputed_at timestamptz,
  add column payout_batch_id uuid;

-- Bookings made before this change: 12.5%, no fixed part.
update public.appointments
set fee_bps = 1250,
    fee_fixed_cents = 0,
    expert_cents = (price_cents::bigint * 8750 / 10000)::integer
where price_cents > 0;

update public.appointments
set disputed_at = coalesce(risk_event_at, now())
where risk_event = 'charge.dispute.created';

-- batched: reserved into a payout to the expert's bank that is on its way.
alter table public.appointments
  drop constraint appointments_payout_status_check,
  add constraint appointments_payout_status_check
    check (payout_status in ('none', 'due', 'batched', 'paid'));

-- ---------------------------------------------------------------------------
-- A payout to an expert's bank on the global rail: several sessions, one payment.
-- ---------------------------------------------------------------------------

create table public.payout_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  livemode boolean not null,
  stripe_account_id text not null,
  -- In the currency the session payments settled in, which is what the platform holds.
  amount_cents integer not null check (amount_cents > 0),
  currency text not null,
  sessions integer not null check (sessions > 0),
  -- open: reserved, not sent yet (or sent and came back). sent: Stripe has taken it.
  -- paid: it left the platform's account. held: a person has to look at it.
  status text not null default 'open' check (status in ('open', 'sent', 'paid', 'held')),
  -- The one Stripe payout this batch is ever paid through. Set once.
  stripe_payout_intent_id text unique,
  -- Why it is not on its way, in a word, for the expert's page and for us.
  failure text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  paid_at timestamptz
);

create index payout_batches_user_idx on public.payout_batches (user_id, livemode, created_at desc);
create index payout_batches_unsettled_idx on public.payout_batches (livemode, status) where status <> 'paid';

alter table public.appointments
  add constraint appointments_payout_batch_id_fkey
    foreign key (payout_batch_id) references public.payout_batches (id) on delete set null;

create index appointments_payout_batch_idx on public.appointments (payout_batch_id)
  where payout_batch_id is not null;

create index appointments_expert_paid_idx on public.appointments (expert_id)
  where payout_status = 'paid';

create trigger payout_batches_touch_updated_at
  before update on public.payout_batches
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Private helpers.
-- ---------------------------------------------------------------------------

-- The public "takes paid bookings on the live site" flag, from the expert's live
-- payout account and whether its country is switched on.
create function private.resync_payouts_ready(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ready boolean;
begin
  select exists (
    select 1
    from public.payout_accounts p
    join public.payout_countries c on c.code = upper(p.country)
    where p.user_id = p_user and p.livemode and p.transfers_active and c.live_enabled
  ) into ready;

  update public.expert_profiles e
  set payouts_ready = ready
  where e.user_id = p_user and e.payouts_ready is distinct from ready;
end;
$$;

create or replace function private.sync_payouts_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.resync_payouts_ready(coalesce(new.user_id, old.user_id));
  return null;
end;
$$;

-- Switching a country on or off changes who takes paid bookings there.
create function private.sync_country_payouts_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select distinct p.user_id
    from public.payout_accounts p
    where p.livemode and upper(p.country) in (coalesce(new.code, ''), coalesce(old.code, ''))
  loop
    perform private.resync_payouts_ready(r.user_id);
  end loop;
  return null;
end;
$$;

create trigger payout_countries_sync_ready
  after insert or update or delete on public.payout_countries
  for each row execute function private.sync_country_payouts_ready();

-- The fee an expert's next booking carries in this Stripe mode, and why.
--
--   12.62%                     to start with
--   - 1.5 points               10 or more sessions paid out, and no payment disputed in the last year
--   - 1 point                  rated 4.8 or higher by 10 or more reviews
--   never under 10.12%
--   + the fixed amount of the country the expert is paid in
--
-- "active" says whether the expert can be paid right now, which is what makes a booking a paid one.
create function private.expert_terms(p_expert_id uuid, p_live boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  base_bps constant integer := 1262;
  floor_bps constant integer := 1012;
  record_bps constant integer := 150;
  record_sessions constant integer := 10;
  rating_bps constant integer := 100;
  rating_min constant numeric := 4.8;
  rating_reviews constant integer := 10;
  expert public.expert_profiles%rowtype;
  acct record;
  paid_sessions integer;
  disputed boolean;
  has_record boolean;
  has_rating boolean;
begin
  select * into expert from public.expert_profiles e where e.id = p_expert_id;
  if not found then
    return null;
  end if;

  select count(*) into paid_sessions
  from public.appointments a
  where a.expert_id = p_expert_id and a.payment_livemode = p_live and a.payout_status = 'paid';

  disputed := exists (
    select 1
    from public.appointments a
    where a.expert_id = p_expert_id
      and a.payment_livemode = p_live
      and a.disputed_at > now() - interval '365 days'
  );

  has_record := paid_sessions >= record_sessions and not disputed;
  has_rating := coalesce(expert.rating, 0) >= rating_min and coalesce(expert.total_reviews, 0) >= rating_reviews;

  -- A country that is switched off on the live site counts as no payout account there.
  select p.rail, upper(p.country) as country, p.transfers_active, c.fee_fixed_cents into acct
  from public.payout_accounts p
  join public.payout_countries c on c.code = upper(p.country)
  where p.user_id = expert.user_id and p.livemode = p_live and (c.live_enabled or not p_live);

  return jsonb_build_object(
    'base_bps', base_bps,
    'bps', greatest(
      floor_bps,
      base_bps - case when has_record then record_bps else 0 end - case when has_rating then rating_bps else 0 end
    ),
    'fixed_cents', acct.fee_fixed_cents,
    'rail', acct.rail,
    'country', acct.country,
    'active', coalesce(acct.transfers_active, false),
    'record', jsonb_build_object(
      'bps', record_bps,
      'earned', has_record,
      'sessions', paid_sessions,
      'needed', record_sessions,
      'disputed', disputed
    ),
    'rating', jsonb_build_object(
      'bps', rating_bps,
      'earned', has_rating,
      'rating', coalesce(expert.rating, 0),
      'reviews', coalesce(expert.total_reviews, 0),
      'min_rating', rating_min,
      'min_reviews', rating_reviews
    )
  );
end;
$$;

revoke execute on function private.resync_payouts_ready(uuid) from public, anon, authenticated;
revoke execute on function private.sync_country_payouts_ready() from public, anon, authenticated;
revoke execute on function private.expert_terms(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the server calls: the functions that change.
-- ---------------------------------------------------------------------------

-- Remember an expert's Stripe account. The country decides the rail; an existing
-- link is never re-pointed. Refuses a country that cannot be paid in this mode.
create or replace function public.payouts_link_account(p_secret text, p_user_id uuid, p_account_id text, p_country text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  country_rail text;
begin
  select c.rail into country_rail
  from public.payout_countries c
  where c.code = upper(p_country) and (c.live_enabled or not live);

  if not found then
    raise exception 'Payouts are not available in this country' using errcode = '23514';
  end if;

  insert into public.payout_accounts (user_id, livemode, stripe_account_id, country, rail)
  values (p_user_id, live, p_account_id, lower(p_country), country_rail)
  on conflict (user_id, livemode) do nothing;
end;
$$;

create or replace function public.payouts_expert_ready(p_secret text, p_expert_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  return exists (
    select 1 from public.expert_profiles e where e.id = p_expert_id and coalesce(e.hourly_rate, 0) > 0
  ) and coalesce((private.expert_terms(p_expert_id, live) ->> 'active')::boolean, false);
end;
$$;

-- The fee an expert pays now, with what would lower it, for their payouts page.
create function public.payouts_terms(p_secret text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  expert_id uuid;
begin
  select e.id into expert_id from public.expert_profiles e where e.user_id = p_user_id;
  if not found then
    return null;
  end if;
  return private.expert_terms(expert_id, live);
end;
$$;

-- Make a booking request. The price is worked out here from the expert's rate and
-- the slot's length, and so are the fee and the expert's share. It is a paid
-- booking when the price is above zero and the expert can be paid in this mode;
-- then the slot is held while the client pays.
create or replace function public.booking_create(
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
  terms jsonb;
  minutes integer;
  price integer;
  paid boolean;
  fee integer := 0;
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

  terms := private.expert_terms(p_expert_id, live);
  paid := price > 0 and coalesce((terms ->> 'active')::boolean, false);

  if paid then
    if price < 100 then
      raise exception 'This session costs too little to be paid for by card' using errcode = '23514';
    end if;
    -- The percentage, rounded to the cent, plus the fixed part; never more than half the price.
    fee := least(
      ((price::bigint * (terms ->> 'bps')::integer + 5000) / 10000)::integer + (terms ->> 'fixed_cents')::integer,
      price / 2
    );
  end if;

  insert into public.appointments (
    user_id, expert_id, availability_slot_id, title, description, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode, hold_expires_at,
    fee_bps, fee_fixed_cents, expert_cents
  )
  values (
    p_user_id, p_expert_id, p_slot_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
    slot.start_time, minutes, 'pending',
    case when paid then price else 0 end,
    case when paid then 'awaiting' else 'none' end,
    case when paid then live end,
    case when paid then now() + interval '45 minutes' end,
    case when paid then (terms ->> 'bps')::integer end,
    case when paid then (terms ->> 'fixed_cents')::integer end,
    case when paid then price - fee end
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'paid', paid,
    'price_cents', case when paid then price else 0 end,
    'expert_cents', case when paid then price - fee else 0 end,
    'currency', 'usd',
    'minutes', minutes,
    'scheduled_at', slot.start_time
  );
end;
$$;

-- What the periodic sweep has to do in this mode:
--   lapsed    holds to give up
--   payouts   sessions to pay through Stripe Connect, each on its own
--   global    experts on the global rail with sessions to pay, and no payout this week
--   batches   payouts to bank accounts that are not finished, or finished lately
-- An expert is owed an hour after the scheduled end, whoever did or did not press "complete".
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

-- Note a dispute, refund or fraud warning on the booking a payment belongs to.
-- A dispute is also remembered for good: a later refund does not write over it.
-- Returns false when the payment is not a booking's.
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
  where stripe_payment_intent_id = p_payment_intent_id and payment_livemode = live;

  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- What the server calls: payouts on the global rail.
-- ---------------------------------------------------------------------------

-- Reserve an expert's due sessions into one payout. p_items is a list of
-- {id, settled_cents}: the session, and what its payment settled at in p_currency
-- (the server reads that from Stripe). The expert's part of each is worked out
-- here. Either every session listed is reserved, or none is and this raises.
create function public.payout_batch_reserve(p_secret text, p_user_id uuid, p_currency text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  account text;
  item record;
  b public.appointments%rowtype;
  ids uuid[] := '{}';
  shares integer[] := '{}';
  share bigint;
  total bigint := 0;
  batch_id uuid := gen_random_uuid();
begin
  if p_currency is null or p_currency !~ '^[A-Za-z]{3}$' then
    raise exception 'Unknown currency' using errcode = '22023';
  end if;

  -- Locks the expert's account row: two sweeps cannot reserve for one expert at the same time.
  select p.stripe_account_id into account
  from public.payout_accounts p
  where p.user_id = p_user_id and p.livemode = live and p.rail = 'global' and p.transfers_active
  for update;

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

    -- The expert's part of what the payment settled at, rounded down to the cent.
    share := item.settled_cents::bigint * b.expert_cents / b.price_cents;
    ids := ids || b.id;
    shares := shares || share::integer;
    total := total + share;
  end loop;

  if total <= 0 or total > 2147483647 then
    raise exception 'Nothing to pay' using errcode = '55000';
  end if;

  insert into public.payout_batches (id, user_id, livemode, stripe_account_id, amount_cents, currency, sessions)
  values (batch_id, p_user_id, live, account, total::integer, lower(p_currency), cardinality(ids));

  update public.appointments a
  set payout_status = 'batched',
      payout_batch_id = batch_id,
      payout_cents = s.share,
      payout_currency = lower(p_currency)
  from unnest(ids, shares) as s(id, share)
  where a.id = s.id;

  return jsonb_build_object(
    'id', batch_id,
    'user_id', p_user_id,
    'account', account,
    'amount_cents', total::integer,
    'currency', lower(p_currency),
    'status', 'open',
    'intent', null,
    'failure', null
  );
end;
$$;

-- Write down the Stripe payout a batch is paid through, and why it is not moving, if it is not.
-- The payout id is kept from the first call only; the id on record comes back, and it is
-- the only one the server may confirm. p_failure replaces the note (null clears it).
create function public.payout_batch_note(p_secret text, p_id uuid, p_intent_id text, p_failure text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
  stored text;
begin
  update public.payout_batches
  set stripe_payout_intent_id = coalesce(stripe_payout_intent_id, p_intent_id),
      failure = p_failure
  where id = p_id and livemode = live
  returning stripe_payout_intent_id into stored;

  if not found then
    raise exception 'No such payout' using errcode = '42501';
  end if;
  return stored;
end;
$$;

-- Record where Stripe says a batch's payout stands.
--   sent  Stripe has taken it.
--   paid  it left the platform's account: its sessions are paid.
--   open  it failed or came back: its sessions are owed again, through this same batch.
--   held  it needs a person.
create function public.payout_batch_settle(p_secret text, p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  live boolean := private.secret_livemode(p_secret);
begin
  if p_status not in ('open', 'sent', 'paid', 'held') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;

  update public.payout_batches
  set status = p_status,
      sent_at = case when p_status in ('sent', 'paid') then coalesce(sent_at, now()) else sent_at end,
      paid_at = case
        when p_status = 'paid' then coalesce(paid_at, now())
        when p_status = 'open' then null
        else paid_at
      end,
      failure = case when p_status in ('sent', 'paid') then null else failure end
  where id = p_id
    and livemode = live
    -- Nothing counts as sent without the Stripe payout it was sent through.
    and (p_status not in ('sent', 'paid') or stripe_payout_intent_id is not null);

  if not found then
    raise exception 'No such payout, or it has no Stripe payout yet' using errcode = '55000';
  end if;

  if p_status = 'paid' then
    update public.appointments set payout_status = 'paid'
    where payout_batch_id = p_id and payout_status = 'batched';
  elsif p_status = 'open' then
    update public.appointments set payout_status = 'batched'
    where payout_batch_id = p_id and payout_status = 'paid';
  end if;
end;
$$;

revoke execute on function public.payouts_terms(text, uuid) from public;
revoke execute on function public.payout_batch_reserve(text, uuid, text, jsonb) from public;
revoke execute on function public.payout_batch_note(text, uuid, text, text) from public;
revoke execute on function public.payout_batch_settle(text, uuid, text) from public;

grant execute on function public.payouts_terms(text, uuid) to anon, authenticated;
grant execute on function public.payout_batch_reserve(text, uuid, text, jsonb) to anon, authenticated;
grant execute on function public.payout_batch_note(text, uuid, text, text) to anon, authenticated;
grant execute on function public.payout_batch_settle(text, uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security.
-- ---------------------------------------------------------------------------

alter table public.payout_countries enable row level security;

create policy "Anyone reads payout countries"
  on public.payout_countries for select to anon, authenticated
  using (true);

revoke all on table public.payout_countries from anon, authenticated;
grant select on table public.payout_countries to anon, authenticated;
grant select, insert, update, delete on table public.payout_countries to service_role;

alter table public.payout_batches enable row level security;

create policy "Read own payouts"
  on public.payout_batches for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.payout_batches from anon, authenticated;
grant select on table public.payout_batches to authenticated;
grant select, insert, update, delete on table public.payout_batches to service_role;
