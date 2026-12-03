-- What an expert does, so the site can speak to each the right way: language
-- tutors (the first users), IT consultants and anyone else. Plus what a language
-- tutor's profile shows: the languages they teach, the languages they speak and
-- how well, and an introduction video. And the fee schedule, readable by anyone,
-- so the public pages show the same numbers the database charges.

-- ---- the expert's field ---------------------------------------------------------

alter table public.expert_profiles
  add column field text not null default 'languages'
    check (field in ('languages', 'it', 'other')),
  -- Languages taught, by English name ("English", "Spanish").
  add column teaches text[] not null default '{}',
  -- Languages spoken: [{"language": "English", "level": "native"}, ...].
  add column speaks jsonb not null default '[]',
  -- An introduction video, kept as the host and the video's id only: the page
  -- builds the embed address itself and never uses an address someone typed.
  add column video_host text check (video_host in ('youtube', 'vimeo')),
  add column video_id text;

create function private.valid_languages(p_names text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select cardinality(p_names) <= 8
    and not exists (
      select 1 from unnest(p_names) as n(name)
      where n.name is null or char_length(btrim(n.name)) not between 1 and 40
    )
    and cardinality(p_names) = (select count(distinct lower(btrim(n.name))) from unnest(p_names) as n(name));
$$;

create function private.valid_speaks(p_speaks jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_speaks) = 'array'
    and jsonb_array_length(p_speaks) <= 8
    and not exists (
      select 1 from jsonb_array_elements(p_speaks) as e(item)
      where jsonb_typeof(e.item) <> 'object'
        or (select count(*) from jsonb_object_keys(e.item)) <> 2
        or coalesce(jsonb_typeof(e.item -> 'language'), '') <> 'string'
        or coalesce(char_length(btrim(e.item ->> 'language')), 0) not between 1 and 40
        or coalesce(e.item ->> 'level', '') not in ('native', 'c2', 'c1', 'b2', 'b1', 'a2', 'a1')
    )
    and jsonb_array_length(p_speaks) = (
      select count(distinct lower(btrim(e.item ->> 'language'))) from jsonb_array_elements(p_speaks) as e(item)
    );
$$;

alter table public.expert_profiles
  add constraint expert_profiles_teaches_valid check (private.valid_languages(teaches)),
  add constraint expert_profiles_speaks_valid check (private.valid_speaks(speaks)),
  -- Both or neither, and an id of the host's own shape. (Written so no part can be null.)
  add constraint expert_profiles_video_valid check (
    (video_host is null) = (video_id is null)
    and (
      video_host is null
      or (video_host = 'youtube' and video_id ~ '^[A-Za-z0-9_-]{11}$')
      or (video_host = 'vimeo' and video_id ~ '^[0-9]{6,12}$')
    )
  );

-- The expert edits these on their own profile, like the rest of it.
grant update (field, teaches, speaks, video_host, video_id) on public.expert_profiles to authenticated;

create index expert_profiles_field_idx on public.expert_profiles (field);

-- ---- the fee schedule -------------------------------------------------------------

-- One place for the numbers private.expert_terms works with.
create function private.fee_schedule()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'base_bps', 1250,
    'floor_bps', 1000,
    'record_bps', 150,
    'record_sessions', 10,
    'rating_bps', 100,
    'rating_min', 4.8,
    'rating_reviews', 10
  );
$$;
revoke execute on function private.fee_schedule() from public, anon, authenticated;

create or replace function private.expert_terms(p_expert_id uuid, p_live boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  schedule constant jsonb := private.fee_schedule();
  base_bps constant integer := (schedule ->> 'base_bps')::integer;
  floor_bps constant integer := (schedule ->> 'floor_bps')::integer;
  record_bps constant integer := (schedule ->> 'record_bps')::integer;
  record_sessions constant integer := (schedule ->> 'record_sessions')::integer;
  rating_bps constant integer := (schedule ->> 'rating_bps')::integer;
  rating_min constant numeric := (schedule ->> 'rating_min')::numeric;
  rating_reviews constant integer := (schedule ->> 'rating_reviews')::integer;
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

-- What the public pages say about fees, read by anyone: the schedule, the
-- service fee, the least a paid session costs, and the range of payout costs
-- across the countries open on the live site.
create function public.fee_schedule()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.fee_schedule() || jsonb_build_object(
    'service_fee_cents', private.service_fee_cents(),
    'min_price_cents', private.min_paid_cents(),
    'payout_fee_min_cents', (select min(c.payout_fee_cents) from public.payout_countries c where c.live_enabled and c.rail = 'global'),
    'payout_fee_max_cents', (select max(c.payout_fee_cents) from public.payout_countries c where c.live_enabled and c.rail = 'global')
  );
$$;
revoke execute on function public.fee_schedule() from public;
grant execute on function public.fee_schedule() to anon, authenticated;
