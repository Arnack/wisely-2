-- An expert on Pro may keep their reviews and their rating off their public
-- pages.
--
-- The switch is a column a person sets on their own profile. It only takes
-- effect while they are on Pro: as with every other Pro feature, a plan that
-- lapses loses nothing and shows the reviews again. Clients can still leave a
-- review, and the expert still reads them all in their own account.

alter table public.expert_profiles
  add column reviews_hidden boolean not null default false;

comment on column public.expert_profiles.reviews_hidden is
  'The expert asked for reviews and rating to stay off their public pages. Honoured only while they are on Pro.';

grant update (reviews_hidden) on table public.expert_profiles to authenticated;

-- What visitors read. Nothing comes back for an expert on Pro who hides them.
create or replace function public.reviews_for_expert(p_expert_id uuid, p_limit integer default 20)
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
    and not exists (
      select 1 from public.expert_profiles e
      where e.id = p_expert_id and e.reviews_hidden and e.subscription_type = 'premium'
    )
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;
