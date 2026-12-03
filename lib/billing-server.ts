import type Stripe from "stripe"
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js"
import { PLANS, type Plan } from "@/lib/billing"
import { getStripe, stripeLivemode } from "@/lib/stripe"

/**
 * Server only: the pieces shared by the billing routes and the Stripe webhook.
 *
 * The server never holds the database's service role key. It records billing
 * state through three database functions (billing_link_customer,
 * billing_sync_subscription, billing_record_risk) that only run when given
 * BILLING_SERVER_SECRET, and each secret is tied to one Stripe mode.
 */

/** Billing works only with all three in place. */
export function billingConfigured(): boolean {
  return Boolean(getStripe() && process.env.STRIPE_WEBHOOK_SECRET && process.env.BILLING_SERVER_SECRET)
}

/** A database client with no signed-in user, for the webhook. On its own it can read and write nothing. */
export function createServerDbClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function secret(): string {
  const value = process.env.BILLING_SERVER_SECRET
  if (!value) throw new Error("BILLING_SERVER_SECRET is not set")
  return value
}

export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === "string" ? value : value.id
}

export async function findPrice(stripe: Stripe, plan: Plan): Promise<Stripe.Price | null> {
  const prices = await stripe.prices.list({ lookup_keys: [PLANS[plan].lookupKey], active: true, limit: 1 })
  return prices.data[0] ?? null
}

function planForPrice(price: Stripe.Price): Plan | null {
  const entry = (Object.keys(PLANS) as Plan[]).find((plan) => PLANS[plan].lookupKey === price.lookup_key)
  return entry ?? null
}

export interface BillingCustomer {
  stripe_customer_id: string
  stripe_account_id: string | null
}

/** `db` must be the signed-in person's own client: they can read only their own row. */
export async function customerForUser(db: SupabaseClient, userId: string): Promise<BillingCustomer | null> {
  const { data, error } = await db
    .from("billing_customers")
    .select("stripe_customer_id, stripe_account_id")
    .eq("user_id", userId)
    .eq("livemode", stripeLivemode())
    .maybeSingle()
  if (error) throw error
  return data
}

/**
 * The person's Stripe customer, created on first use. Making it here, before
 * checkout, means one customer per person, so every later event has an owner.
 */
export async function ensureCustomer(
  stripe: Stripe,
  db: SupabaseClient,
  user: { id: string; email?: string | null; name?: string | null },
): Promise<BillingCustomer> {
  const existing = await customerForUser(db, user.id)
  if (existing) return existing

  const created = await stripe.customers.create({
    ...(user.email ? { email: user.email } : {}),
    ...(user.name ? { name: user.name } : {}),
  })

  const { error } = await db.rpc("billing_link_customer", {
    p_secret: secret(),
    p_livemode: stripeLivemode(),
    p_user_id: user.id,
    p_customer_id: created.id,
    p_account_id: created.customer_account ?? null,
  })
  if (error) throw error

  // Read it back: if two requests raced, the first link wins and both use it.
  const linked = await customerForUser(db, user.id)
  if (!linked) throw new Error("The billing customer could not be linked")
  return linked
}

/** How to name this customer in a Stripe call: by v2 Account when there is one, else by Customer. */
export function customerParam(customer: BillingCustomer): { customer: string } | { customer_account: string } {
  return customer.stripe_account_id
    ? { customer_account: customer.stripe_account_id }
    : { customer: customer.stripe_customer_id }
}

/**
 * Copy the current state of a subscription from Stripe into our table.
 * It always reads from Stripe rather than trusting the event, so events that
 * arrive late or out of order still leave the right state behind.
 * Returns false when the subscription is not one of ours: another product on
 * the same Stripe account, or a customer we never created.
 */
export async function syncSubscription(stripe: Stripe, db: SupabaseClient, subscriptionId: string): Promise<boolean> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId)
  const customerId = idOf(subscription.customer)
  const item = subscription.items.data[0]
  const plan = item ? planForPrice(item.price) : null
  if (!customerId || !item || !plan) return false

  const { data, error } = await db.rpc("billing_sync_subscription", {
    p_secret: secret(),
    p_livemode: subscription.livemode,
    p_subscription_id: subscription.id,
    p_customer_id: customerId,
    p_plan: plan,
    p_status: subscription.status,
    p_cancel_at_period_end: subscription.cancel_at_period_end || subscription.cancel_at !== null,
    p_current_period_end: new Date(item.current_period_end * 1000).toISOString(),
    p_price_id: item.price.id,
  })
  if (error) throw error
  return data === true
}

/**
 * The subscriptions a payment belongs to, found through Stripe's own records
 * (payment → invoice → subscription), not through metadata.
 */
export async function subscriptionsForPaymentIntent(stripe: Stripe, paymentIntentId: string): Promise<string[]> {
  const found = new Set<string>()
  const payments = stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    status: "paid",
    limit: 100,
  })

  for await (const payment of payments) {
    const invoiceId = idOf(payment.invoice)
    if (!invoiceId) continue
    const invoice = await stripe.invoices.retrieve(invoiceId)
    if (invoice.parent?.type !== "subscription_details") continue
    const subscriptionId = idOf(invoice.parent.subscription_details?.subscription)
    if (subscriptionId) found.add(subscriptionId)
  }

  return [...found]
}

/** Note a dispute, refund or fraud warning on the subscription it concerns. */
export async function recordRiskEvent(db: SupabaseClient, subscriptionId: string, kind: string) {
  const { error } = await db.rpc("billing_record_risk", {
    p_secret: secret(),
    p_livemode: stripeLivemode(),
    p_subscription_id: subscriptionId,
    p_kind: kind,
  })
  if (error) throw error
}

/**
 * The customer portal configuration made for Speak Pick by scripts/stripe-setup.mjs.
 * Null means "use the account's default".
 */
let portalConfiguration: string | null | undefined

export async function wiselyPortalConfiguration(stripe: Stripe): Promise<string | null> {
  if (portalConfiguration !== undefined) return portalConfiguration
  let found: string | null = null
  for await (const configuration of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (configuration.metadata?.app === "wisely") {
      found = configuration.id
      break
    }
  }
  portalConfiguration = found
  return found
}
