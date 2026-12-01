-- Reviews.
--
-- A client rates a session that has taken place: one to five, with a few words
-- if they like. One review per session; they can change it later.
--
-- The rating on an expert's public profile is the average of their reviews.
-- The rating that lowers Wisely's fee is stricter, because it is worth money:
-- it counts only reviews of sessions that were paid for, and one per client.

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments (id) on delete cascade,
  expert_id uuid not null references public.expert_profiles (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or length(comment) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index reviews_expert_idx on public.reviews (expert_id, created_at desc);
create index reviews_user_idx on public.reviews (user_id);

create trigger reviews_touch_updated_at
  before update on public.reviews
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- The public rating follows the reviews.
-- ---------------------------------------------------------------------------

-- Development and production share this table, so a review of a session paid
-- with Stripe test money is kept off the public profile. Free sessions and
-- sessions paid for real both count.
create function private.refresh_expert_rating(p_expert uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.expert_profiles e
  set rating = coalesce(x.average, 0),
      total_reviews = x.reviews
  from (
    select round(avg(r.rating), 2) as average, count(*)::integer as reviews
    from public.reviews r
    join public.appointments a on a.id = r.appointment_id
    where r.expert_id = p_expert and a.payment_livemode is distinct from false
  ) x
  where e.id = p_expert
    and (e.rating is distinct from coalesce(x.average, 0) or e.total_reviews is distinct from x.reviews);
end;
$$;

create function private.sync_expert_rating()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    perform private.refresh_expert_rating(old.expert_id);
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or new.expert_id is distinct from old.expert_id or new.rating is distinct from old.rating) then
    perform private.refresh_expert_rating(new.expert_id);
  end if;
  return null;
end;
$$;

create trigger reviews_sync_rating
  after insert or update or delete on public.reviews
  for each row execute function private.sync_expert_rating();

revoke execute on function private.refresh_expert_rating(uuid) from public, anon, authenticated;
revoke execute on function private.sync_expert_rating() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the site calls, as the signed-in person.
-- ---------------------------------------------------------------------------

-- Leave a review of one's own session, or change the one already left.
-- The session must have taken place: completed, or confirmed and past its end.
create function public.review_submit(p_appointment_id uuid, p_rating integer, p_comment text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  a public.appointments%rowtype;
  body text := nullif(btrim(coalesce(p_comment, '')), '');
  saved public.reviews%rowtype;
begin
  if uid is null then
    raise exception 'Sign in to leave a review' using errcode = '42501';
  end if;

  select * into a from public.appointments x where x.id = p_appointment_id;
  if not found or a.user_id <> uid then
    raise exception 'This is not your session' using errcode = '42501';
  end if;

  if not (
    a.status = 'completed'
    or (a.status = 'approved' and a.scheduled_at + make_interval(mins => a.duration_minutes) <= now())
  ) then
    raise exception 'A session can be reviewed once it has taken place' using errcode = '55000';
  end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'A rating is from 1 to 5' using errcode = '22023';
  end if;
  if length(body) > 2000 then
    raise exception 'A review is at most 2000 characters' using errcode = '22023';
  end if;

  insert into public.reviews (appointment_id, expert_id, user_id, rating, comment)
  values (a.id, a.expert_id, uid, p_rating, body)
  on conflict (appointment_id) do update
    set rating = excluded.rating, comment = excluded.comment
  returning * into saved;

  return jsonb_build_object('id', saved.id, 'rating', saved.rating, 'comment', saved.comment);
end;
$$;

-- An expert's reviews for their profile page, newest first. Says nothing about
-- who wrote them. "paid" marks a review of a session that was paid for.
create function public.reviews_for_expert(p_expert_id uuid, p_limit integer default 20)
returns table (rating smallint, comment text, created_at timestamptz, paid boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.rating, r.comment, r.created_at, (a.payment_livemode is true and a.payment_status = 'captured')
  from public.reviews r
  join public.appointments a on a.id = r.appointment_id
  where r.expert_id = p_expert_id and a.payment_livemode is distinct from false
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke execute on function public.review_submit(uuid, integer, text) from public, anon;
revoke execute on function public.reviews_for_expert(uuid, integer) from public, anon;
grant execute on function public.review_submit(uuid, integer, text) to authenticated;
grant execute on function public.reviews_for_expert(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- The fee: the rating that lowers it now comes from reviews.
-- ---------------------------------------------------------------------------

-- The fee an expert's next booking carries in this Stripe mode, and why.
--
--   12.62%                     to start with
--   - 1.5 points               10 or more sessions paid out, and no payment disputed in the last year
--   - 1 point                  rated 4.8 or higher by 10 or more clients who paid for their session
--   never under 10.12%
--   + the fixed amount of the country the expert is paid in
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
  where a.expert_id = p_expert_id and a.payment_livemode = p_live and a.payout_status = 'paid';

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
    where r.expert_id = p_expert_id and a.payment_livemode = p_live and a.payment_status = 'captured'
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

-- ---------------------------------------------------------------------------
-- Row level security: a review is read by its writer and by the expert it is
-- about. Everyone else sees reviews through reviews_for_expert, without names.
-- Nobody writes to the table directly.
-- ---------------------------------------------------------------------------

alter table public.reviews enable row level security;

create policy "Read own and received reviews"
  on public.reviews for select to authenticated
  using (
    user_id = (select auth.uid())
    or expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
  );

revoke all on table public.reviews from anon, authenticated;
grant select on table public.reviews to authenticated;
grant select, insert, update, delete on table public.reviews to service_role;
