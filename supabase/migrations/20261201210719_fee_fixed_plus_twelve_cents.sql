-- The fee: the percentage goes back to 12.5% (never under 10%), and the fixed
-- part of every country goes up by 12 cents instead.
--
-- Bookings already made keep the fee they were made with.

update public.payout_countries
set fee_fixed_cents = case
  when rail = 'connect' then 62
  when code in ('AU', 'CA') then 87
  when code = 'US' then 112
  else 362
end;

-- The fee an expert's next booking carries in this Stripe mode, and why.
--
--   12.5%                      to start with
--   - 1.5 points               10 or more sessions paid out, and no payment disputed in the last year
--   - 1 point                  rated 4.8 or higher by 10 or more clients who paid for their session
--   never under 10%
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
