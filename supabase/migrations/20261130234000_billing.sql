-- Billing: Stripe subscriptions for Expert Pro and Client Pro.
-- Only the server (service role) writes here, from the Stripe webhook.
-- Every row records whether it came from live or test mode, because development
-- and production share this database: only live subscriptions grant a plan.

-- Client Pro, live mode only. Kept in step by the trigger below.
alter table public.users add column is_pro boolean not null default false;

-- Which Stripe customer a user is, per mode.
create table public.billing_customers (
  user_id uuid not null references public.users (id) on delete cascade,
  livemode boolean not null,
  stripe_customer_id text not null unique,
  -- Set when the Stripe account represents customers as v2 Accounts.
  stripe_account_id text,
  created_at timestamptz not null default now(),
  primary key (user_id, livemode)
);

-- A mirror of each Stripe subscription, refreshed on every webhook event.
create table public.subscriptions (
  stripe_subscription_id text primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  livemode boolean not null,
  plan text not null check (plan in ('expert_pro', 'client_pro')),
  -- Stripe's own status: active, trialing, past_due, canceled, unpaid, incomplete...
  status text not null,
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  stripe_price_id text not null,
  -- The latest dispute, refund or fraud warning on a payment for it, if any.
  risk_event text,
  risk_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subscriptions_user_idx on public.subscriptions (user_id);

-- A subscription counts while Stripe is still collecting: past_due is the retry window.
create function private.sync_plan_flags()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := coalesce(new.user_id, old.user_id);
  client_pro boolean;
  expert_pro boolean;
begin
  select
    coalesce(bool_or(s.plan = 'client_pro'), false),
    coalesce(bool_or(s.plan = 'expert_pro'), false)
  into client_pro, expert_pro
  from public.subscriptions s
  where s.user_id = uid
    and s.livemode
    and s.status in ('active', 'trialing', 'past_due');

  update public.users u
  set is_pro = client_pro
  where u.id = uid and u.is_pro is distinct from client_pro;

  update public.expert_profiles e
  set subscription_type = case when expert_pro then 'premium' else 'free' end
  where e.user_id = uid
    and e.subscription_type is distinct from (case when expert_pro then 'premium' else 'free' end);

  return null;
end;
$$;

revoke execute on function private.sync_plan_flags() from public, anon, authenticated;

create trigger subscriptions_sync_plan_flags
  after insert or update or delete on public.subscriptions
  for each row execute function private.sync_plan_flags();

create trigger subscriptions_touch_updated_at
  before update on public.subscriptions
  for each row execute function private.touch_updated_at();

alter table public.billing_customers enable row level security;
alter table public.subscriptions enable row level security;

-- People can read their own subscriptions. Nobody but the server reads billing_customers.
create policy "Read own subscriptions"
  on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.billing_customers, public.subscriptions from anon, authenticated;

grant select on table public.subscriptions to authenticated;

grant select, insert, update, delete on table public.billing_customers, public.subscriptions to service_role;
