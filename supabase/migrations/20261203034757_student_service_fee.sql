-- Who pays for what, from the next booking on.
--
-- The tutor's fee is a percentage of the lesson price and nothing else
-- (12.5%, falling to 10%). The student pays a small service fee on top of the
-- price, shown before they book, which covers what a card payment costs.
--
-- A payout to a bank (the global rail) costs Stripe a fixed amount per payout.
-- It used to be spread over every session as the fixed part of the fee; it is
-- now taken once from each weekly payout, and a payout waits until that cost
-- is no more than a quarter of it.
--
-- More countries on the global rail. Like the others, they stay off on the live
-- site until switched on.
--
-- Bookings already made keep the fee they were made with.

-- What a student pays on top of the price of a paid session, in US cents.
create function private.service_fee_cents()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 62;
$$;

revoke execute on function private.service_fee_cents() from public, anon, authenticated;

alter table public.appointments
  -- What the client paid on top of price_cents. Null on bookings made before it existed: nothing.
  add column service_fee_cents integer check (service_fee_cents >= 0);

alter table public.payout_countries
  -- What one payout to a bank here costs, in US cents. Taken once from each payout on the global rail.
  add column payout_fee_cents integer not null default 0 check (payout_fee_cents >= 0);

alter table public.payout_batches
  -- The payout's cost, taken out of the expert's shares, in the payout's currency.
  add column fee_cents integer not null default 0 check (fee_cents >= 0);

-- No fixed part on the tutor's side any more.
update public.payout_countries set fee_fixed_cents = 0;

-- Stripe's price for a payout from a UK account (Global Payouts, local rails):
-- 0.50 in the local currency to the US, Canada and Australia, 2.50 GBP elsewhere.
update public.payout_countries
set payout_fee_cents = case code
  when 'US' then 50
  when 'CA' then 40
  when 'AU' then 35
  else 320
end
where rail = 'global';

-- Countries where Stripe accepts a recipient for a local bank payout (checked in a
-- sandbox on 2026-12-02). Off on the live site.
insert into public.payout_countries (code, rail, fee_fixed_cents, payout_fee_cents, live_enabled) values
  ('ID', 'global', 0, 320, false),
  ('PE', 'global', 0, 320, false),
  ('CR', 'global', 0, 320, false),
  ('MA', 'global', 0, 320, false),
  ('TN', 'global', 0, 320, false),
  ('DO', 'global', 0, 320, false),
  ('JM', 'global', 0, 320, false),
  ('TT', 'global', 0, 320, false);

-- The fee an expert's next booking carries in this Stripe mode, and why.
--
--   12.5%                      to start with
--   - 1.5 points               10 or more sessions paid out, and no payment disputed in the last year
--   - 1 point                  rated 4.8 or higher by 10 or more clients who paid for their session
--   never under 10%
--   + the fixed amount of the country the expert is paid in (none now)
--
-- Also: what the student pays on top, and what one payout to the expert's bank costs
-- (global rail only).
--
-- Only sessions that cost the minimum or more count towards either discount.
--
-- The rating here counts reviews of sessions paid for in this Stripe mode and not
-- refunded, the latest one from each client: ten reviews have to come from ten
-- people who each paid.
--
-- "active" says whether the expert can be paid right now, which is what makes a booking a paid one.
create or replace function private.expert_terms(p_expert_id uuid, p_live boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  base_bps constant integer := 1250;
  floor_bps constant integer := 1000;
  record_bps constant integer := 150;
  record_sessions constant integer := 10;
  rating_bps constant integer := 100;
  rating_min constant numeric := 4.8;
  rating_reviews constant integer := 10;
  expert public.expert_profiles%rowtype;
  acct record;
  paid_sessions integer;
  disputed boolean;
  paid_reviews integer;
  paid_rating numeric;
  has_record boolean;
  has_rating boolean;
begin
  select * into expert from public.expert_profiles e where e.id = p_expert_id;
  if not found then
    return null;
  end if;

  select count(*) into paid_sessions
  from public.appointments a
  where a.expert_id = p_expert_id
    and a.payment_livemode = p_live
    and a.payout_status = 'paid'
    and a.price_cents >= private.min_paid_cents();

  disputed := exists (
    select 1
    from public.appointments a
    where a.expert_id = p_expert_id
      and a.payment_livemode = p_live
      and a.disputed_at > now() - interval '365 days'
  );

  select count(*)::integer, coalesce(round(avg(q.rating), 2), 0) into paid_reviews, paid_rating
  from (
    select distinct on (r.user_id) r.rating
    from public.reviews r
    join public.appointments a on a.id = r.appointment_id
    where r.expert_id = p_expert_id
      and a.payment_livemode = p_live
      and a.payment_status = 'captured'
      and a.price_cents >= private.min_paid_cents()
    order by r.user_id, r.created_at desc
  ) q;

  has_record := paid_sessions >= record_sessions and not disputed;
  has_rating := paid_rating >= rating_min and paid_reviews >= rating_reviews;

  -- A country that is switched off on the live site counts as no payout account there.
  select p.rail, upper(p.country) as country, p.transfers_active, c.fee_fixed_cents, c.payout_fee_cents into acct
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
    'service_fee_cents', private.service_fee_cents(),
    'payout_fee_cents', case when acct.rail = 'global' then acct.payout_fee_cents end,
    'min_price_cents', private.min_paid_cents(),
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
      'rating', paid_rating,
      'reviews', paid_reviews,
      'min_rating', rating_min,
      'min_reviews', rating_reviews
    )
  );
end;
$$;

-- Make a booking request. The price is worked out here from the expert's rate and
-- the slot's length, and so are the fee, the expert's share and the service fee
-- the client pays on top. It is a paid booking when the price is above zero and
-- the expert can be paid in this mode; then the slot is held while the client pays.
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
  service integer := 0;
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
    if price < private.min_paid_cents() then
      raise exception 'A paid session costs at least $%', to_char(private.min_paid_cents() / 100.0, 'FM999990.00')
        using errcode = '23514';
    end if;
    -- The percentage, rounded to the cent, plus the fixed part; never more than half the price.
    fee := least(
      ((price::bigint * (terms ->> 'bps')::integer + 5000) / 10000)::integer + coalesce((terms ->> 'fixed_cents')::integer, 0),
      price / 2
    );
    service := private.service_fee_cents();
  end if;

  insert into public.appointments (
    user_id, expert_id, availability_slot_id, title, description, scheduled_at, duration_minutes, status,
    price_cents, payment_status, payment_livemode, hold_expires_at,
    fee_bps, fee_fixed_cents, expert_cents, service_fee_cents
  )
  values (
    p_user_id, p_expert_id, p_slot_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
    slot.start_time, minutes, 'pending',
    case when paid then price else 0 end,
    case when paid then 'awaiting' else 'none' end,
    case when paid then live end,
    case when paid then now() + interval '45 minutes' end,
    case when paid then (terms ->> 'bps')::integer end,
    case when paid then coalesce((terms ->> 'fixed_cents')::integer, 0) end,
    case when paid then price - fee end,
    case when paid then service end
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'paid', paid,
    'price_cents', case when paid then price else 0 end,
    'service_fee_cents', service,
    'charged_cents', case when paid then price + service else 0 end,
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
-- charged_cents is what the card was charged: the price plus the service fee. The
-- expert's part of a settled payment is expert_cents out of charged_cents.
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
        'charged_cents', a.price_cents + coalesce(a.service_fee_cents, 0),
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
            'charged_cents', a.price_cents + coalesce(a.service_fee_cents, 0),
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

-- Reserve an expert's due sessions into one payout. p_items is a list of
-- {id, settled_cents}: the session, and what its payment settled at in p_currency
-- (the server reads that from Stripe). The expert's part of each is worked out
-- here: expert_cents out of what the card was charged.
--
-- The payout's own cost (the country's payout fee, turned into p_currency at the
-- rate these payments settled at) is taken out of the shares, spread over the
-- sessions in proportion. While that cost would be more than a quarter of the
-- payout, nothing is reserved and this returns null: the sessions wait and add up.
--
-- Otherwise either every session listed is reserved, or none is and this raises.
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

    charged := b.price_cents + coalesce(b.service_fee_cents, 0);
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
