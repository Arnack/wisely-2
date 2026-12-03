-- A trial lesson: a tutor (or any expert) may offer a new student's first
-- booking with them at a price of their own, free or at least the minimum for a
-- paid session. "New" means the student has no request, confirmed or past
-- booking with them; one that was declined or cancelled does not count.
--
-- The price of the whole first booking is the trial price, whatever its length.
-- A free trial takes the unpaid path: no card hold and no service fee.

alter table public.expert_profiles
  add column trial_price_cents integer
    check (trial_price_cents is null or trial_price_cents = 0 or trial_price_cents between private.min_paid_cents() and 100000);

grant update (trial_price_cents) on public.expert_profiles to authenticated;
-- The check above runs as the expert who saves their profile. It returns a constant.
grant execute on function private.min_paid_cents() to authenticated, service_role;

alter table public.appointments
  add column is_trial boolean not null default false;

-- One live trial per student and expert, even when two requests race.
create unique index appointments_one_trial_idx
  on public.appointments (user_id, expert_id)
  where is_trial and status in ('pending', 'approved', 'completed');

-- The student has booked this expert before (a request, a confirmed or a past booking).
create function private.has_booked(p_user_id uuid, p_expert_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appointments a
    where a.user_id = p_user_id
      and a.expert_id = p_expert_id
      and a.status in ('pending', 'approved', 'completed')
  );
$$;
revoke execute on function private.has_booked(uuid, uuid) from public, anon, authenticated;

-- What the signed-in visitor would pay for a first booking with this expert, in
-- cents: the trial price, or null when there is no trial for them. A visitor
-- who is not signed in is shown the offer as a newcomer would see it.
create function public.trial_offer(p_expert_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select e.trial_price_cents
  from public.expert_profiles e
  where e.id = p_expert_id
    and e.trial_price_cents is not null
    and (auth.uid() is null or (auth.uid() <> e.user_id and not private.has_booked(auth.uid(), e.id)));
$$;
revoke execute on function public.trial_offer(uuid) from public;
grant execute on function public.trial_offer(uuid) to anon, authenticated;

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
  trial boolean;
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

  -- A newcomer's first booking is at the trial price, when there is one.
  trial := expert.trial_price_cents is not null and not private.has_booked(p_user_id, p_expert_id);
  if trial then
    price := expert.trial_price_cents;
  end if;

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
    fee_bps, fee_fixed_cents, expert_cents, service_fee_cents, is_trial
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
    case when paid then service end,
    trial
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'paid', paid,
    'trial', trial,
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
