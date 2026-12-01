-- A paid session costs at least $3.
--
-- Under that, card fees eat most of the price, and very cheap sessions would be
-- an easy way to earn the fee discounts. A paid booking under the minimum is
-- refused, and a session under it does not count towards the clean-record or
-- the rating discount.

create function private.min_paid_cents()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 300;
$$;

revoke execute on function private.min_paid_cents() from public, anon, authenticated;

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
    if price < private.min_paid_cents() then
      raise exception 'A paid session costs at least $%', to_char(private.min_paid_cents() / 100.0, 'FM999990.00')
        using errcode = '23514';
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

-- The fee an expert's next booking carries in this Stripe mode, and why.
--
--   12.62%                     to start with
--   - 1.5 points               10 or more sessions paid out, and no payment disputed in the last year
--   - 1 point                  rated 4.8 or higher by 10 or more clients who paid for their session
--   never under 10.12%
--   + the fixed amount of the country the expert is paid in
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
