-- Billing: how the server writes without the service role key.
--
-- The Stripe webhook has no signed-in user, so it cannot pass row level security,
-- and giving the web server the service role key would hand it the whole database.
-- Instead it calls the three functions below with a server secret. Each secret is
-- tied to one Stripe mode, so a development machine cannot write live rows.
-- Only the SHA-256 of a secret is stored, and never in a migration.

create table private.server_secrets (
  -- 'billing:test' or 'billing:live'
  name text primary key,
  sha256 text not null,
  created_at timestamptz not null default now()
);

create function private.require_billing_secret(p_secret text, p_livemode boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or length(p_secret) < 32 or not exists (
    select 1
    from private.server_secrets s
    where s.name = case when p_livemode then 'billing:live' else 'billing:test' end
      and s.sha256 = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')
  ) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function private.require_billing_secret(text, boolean) from public, anon, authenticated;

-- Remember which Stripe customer a user is. The server creates the customer before
-- the first checkout, so each user has one per mode. An existing link is never
-- re-pointed, and a customer already linked to someone else is refused.
create function public.billing_link_customer(
  p_secret text,
  p_livemode boolean,
  p_user_id uuid,
  p_customer_id text,
  p_account_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_billing_secret(p_secret, p_livemode);

  insert into public.billing_customers (user_id, livemode, stripe_customer_id, stripe_account_id)
  values (p_user_id, p_livemode, p_customer_id, p_account_id)
  on conflict (user_id, livemode) do nothing;
end;
$$;

-- Mirror a subscription. Returns false when its customer is not one of ours.
create function public.billing_sync_subscription(
  p_secret text,
  p_livemode boolean,
  p_subscription_id text,
  p_customer_id text,
  p_plan text,
  p_status text,
  p_cancel_at_period_end boolean,
  p_current_period_end timestamptz,
  p_price_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  perform private.require_billing_secret(p_secret, p_livemode);

  select c.user_id into owner
  from public.billing_customers c
  where c.stripe_customer_id = p_customer_id and c.livemode = p_livemode;

  if owner is null then
    return false;
  end if;

  insert into public.subscriptions (
    stripe_subscription_id, user_id, livemode, plan, status,
    cancel_at_period_end, current_period_end, stripe_price_id
  )
  values (
    p_subscription_id, owner, p_livemode, p_plan, p_status,
    p_cancel_at_period_end, p_current_period_end, p_price_id
  )
  on conflict (stripe_subscription_id) do update
    set plan = excluded.plan,
        status = excluded.status,
        cancel_at_period_end = excluded.cancel_at_period_end,
        current_period_end = excluded.current_period_end,
        stripe_price_id = excluded.stripe_price_id
    -- A subscription never changes owner or mode.
    where public.subscriptions.user_id = excluded.user_id
      and public.subscriptions.livemode = excluded.livemode;

  return true;
end;
$$;

-- Note a dispute, refund or fraud warning on a subscription.
create function public.billing_record_risk(
  p_secret text,
  p_livemode boolean,
  p_subscription_id text,
  p_kind text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_billing_secret(p_secret, p_livemode);

  update public.subscriptions
  set risk_event = p_kind, risk_event_at = now()
  where stripe_subscription_id = p_subscription_id and livemode = p_livemode;
end;
$$;

-- The server calls these with the public API key plus the secret, so anon may execute them.
revoke execute on function public.billing_link_customer(text, boolean, uuid, text, text) from public;
revoke execute on function public.billing_sync_subscription(text, boolean, text, text, text, text, boolean, timestamptz, text) from public;
revoke execute on function public.billing_record_risk(text, boolean, text, text) from public;

grant execute on function public.billing_link_customer(text, boolean, uuid, text, text) to anon, authenticated;
grant execute on function public.billing_sync_subscription(text, boolean, text, text, text, text, boolean, timestamptz, text) to anon, authenticated;
grant execute on function public.billing_record_risk(text, boolean, text, text) to anon, authenticated;

-- The signed-in person may read which Stripe customer they are (the billing routes run as them).
create policy "Read own billing customer"
  on public.billing_customers for select to authenticated
  using (user_id = (select auth.uid()));

grant select on table public.billing_customers to authenticated;
