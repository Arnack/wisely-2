import type Stripe from "stripe"
import type { SupabaseClient } from "@supabase/supabase-js"
import { stripeLivemode } from "@/lib/stripe"
import type { BookingServer, Person } from "@/lib/bookings-server"

/**
 * Server only: an expert's Stripe account for being paid.
 *
 * Each expert gets a Stripe connected account (Accounts v2) with the Express
 * Dashboard. Stripe collects their identity and bank details on its own pages;
 * Wisely stores only the account id and whether it can receive money.
 */

export interface PayoutAccount {
  stripe_account_id: string
  country: string
  transfers_active: boolean
}

/** `db` must be the signed-in expert's own client: they can read only their own row. */
export async function payoutAccountFor(db: SupabaseClient, userId: string): Promise<PayoutAccount | null> {
  const { data, error } = await db
    .from("payout_accounts")
    .select("stripe_account_id, country, transfers_active")
    .eq("user_id", userId)
    .eq("livemode", stripeLivemode())
    .maybeSingle()
  if (error) throw error
  return data
}

/** The expert's connected account, created on first use. One per expert per Stripe mode. */
export async function ensurePayoutAccount(
  stripe: Stripe,
  server: BookingServer,
  db: SupabaseClient,
  user: Person,
  country: string,
): Promise<PayoutAccount> {
  const existing = await payoutAccountFor(db, user.id)
  if (existing) return existing

  const account = await stripe.v2.core.accounts.create(
    {
      ...(user.email ? { contact_email: user.email } : {}),
      display_name: user.name || "Wisely expert",
      // Express Dashboard: the expert sees their payouts on Stripe; Stripe collects their details.
      dashboard: "express",
      defaults: {
        // Wisely collects its fee itself and answers for refunds and disputes.
        responsibilities: { fees_collector: "application", losses_collector: "application" },
      },
      // Fixed here: once payouts are requested the expert cannot change it on Stripe's side.
      identity: { country: country.toLowerCase() },
      // A recipient: money is transferred to them; they do not charge cards themselves.
      configuration: {
        recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
      },
    },
    // A double click must not make two accounts.
    { idempotencyKey: `payout-account-${user.id}-${country.toLowerCase()}` },
  )

  const { error } = await server.db.rpc("payouts_link_account", {
    p_secret: server.secret,
    p_user_id: user.id,
    p_account_id: account.id,
    p_country: country,
  })
  if (error) throw error

  // Read it back: if two requests raced, the first link wins and both use it.
  const linked = await payoutAccountFor(db, user.id)
  if (!linked) throw new Error("The payout account could not be linked")
  return linked
}

/** A one-time link to Stripe's pages where the expert enters, or finishes entering, their details. */
export async function onboardingUrl(stripe: Stripe, accountId: string, origin: string): Promise<string> {
  const link = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: {
        // Ask for everything up front, so payouts are not paused later for missing details.
        collection_options: { fields: "eventually_due" },
        // Stripe sends the expert here when the link is stale; the route makes a fresh one.
        refresh_url: `${origin}/api/payouts/onboard`,
        return_url: `${origin}/expert/payouts?setup=returned`,
      },
    },
  })
  return link.url
}

/** A one-time link to the expert's Express Dashboard on Stripe. Works only after onboarding. */
export async function dashboardUrl(stripe: Stripe, accountId: string, origin: string): Promise<string> {
  const link = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: "account_dashboard",
      account_dashboard: { refresh_url: `${origin}/api/payouts/dashboard` },
    },
  })
  return link.url
}

export interface PayoutStatus {
  /** Stripe will accept transfers to this account. */
  active: boolean
  /** Stripe is waiting for details from the expert. */
  needsDetails: boolean
}

/**
 * Read the account's state from Stripe and record whether it can be paid.
 * Called when Stripe says something about the account changed, and when the
 * expert opens their payouts page. Unknown accounts are recorded nowhere.
 */
export async function refreshPayoutStatus(
  stripe: Stripe,
  server: BookingServer,
  accountId: string,
): Promise<PayoutStatus> {
  let active = false
  let needsDetails = true

  try {
    const account = await stripe.v2.core.accounts.retrieve(accountId, {
      include: ["configuration.recipient", "requirements"],
    })
    const transfers = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers
    active = transfers?.status === "active" && !account.closed
    const deadline = account.requirements?.summary?.minimum_deadline?.status
    needsDetails = deadline === "currently_due" || deadline === "past_due" || !active
  } catch (error) {
    // A closed or deleted account can no longer be read: treat it as unable to be paid.
    const status = (error as { statusCode?: number }).statusCode
    if (status !== 404 && status !== 403) throw error
  }

  const { error } = await server.db.rpc("payouts_set_active", {
    p_secret: server.secret,
    p_account_id: accountId,
    p_active: active,
  })
  if (error) throw error

  return { active, needsDetails }
}
