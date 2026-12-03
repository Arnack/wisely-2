import type Stripe from "stripe"
import type { SupabaseClient } from "@supabase/supabase-js"
import { stripeLivemode } from "@/lib/stripe"
import type { BookingServer, Person } from "@/lib/bookings-server"
import { countryName, type FeeTerms, type PayoutCountry, type PayoutRail } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"

/**
 * Server only: an expert's Stripe account for being paid.
 *
 * Where Stripe Connect reaches, the expert gets a connected account with the
 * Express Dashboard and is paid after each session. Elsewhere they are a plain
 * recipient with a bank account, paid from Speak Pick's own Stripe account (the
 * "global" rail, see lib/payouts-global.ts). Either way Stripe collects their
 * identity and bank details on its own pages; Speak Pick stores only the account
 * id and whether it can be paid.
 */

export interface PayoutAccount {
  stripe_account_id: string
  country: string
  rail: PayoutRail
  transfers_active: boolean
}

/** `db` must be the signed-in expert's own client: they can read only their own row. */
export async function payoutAccountFor(db: SupabaseClient, userId: string): Promise<PayoutAccount | null> {
  const { data, error } = await db
    .from("payout_accounts")
    .select("stripe_account_id, country, rail, transfers_active")
    .eq("user_id", userId)
    .eq("livemode", stripeLivemode())
    .maybeSingle()
  if (error) throw error
  return data
}

/** The countries an expert can be paid in on this deployment, by name. */
export async function payoutCountries(db: SupabaseClient): Promise<PayoutCountry[]> {
  let query = db.from("payout_countries").select("code, rail, fee_fixed_cents, payout_fee_cents")
  // Test mode offers every country; the live site only those switched on.
  if (stripeLivemode()) query = query.eq("live_enabled", true)
  const { data, error } = await query
  if (error) throw error
  return ((data ?? []) as PayoutCountry[]).sort((a, b) => countryName(a.code).localeCompare(countryName(b.code)))
}

/** The fee the expert's next booking carries, and what would lower it. Null for someone who is not an expert. */
export async function feeTerms(server: BookingServer, userId: string): Promise<FeeTerms | null> {
  const { data, error } = await server.db.rpc("payouts_terms", { p_secret: server.secret, p_user_id: userId })
  if (error) throw error
  return (data as FeeTerms | null) ?? null
}

/** The expert's Stripe account, created on first use. One per expert per Stripe mode. */
export async function ensurePayoutAccount(
  stripe: Stripe,
  server: BookingServer,
  db: SupabaseClient,
  user: Person,
  country: PayoutCountry,
): Promise<PayoutAccount> {
  const existing = await payoutAccountFor(db, user.id)
  if (existing) return existing

  const code = country.code.toLowerCase()
  const who = {
    ...(user.email ? { contact_email: user.email } : {}),
    display_name: user.name || `${BRAND.name} expert`,
  }

  const account = await stripe.v2.core.accounts.create(
    country.rail === "connect"
      ? {
          ...who,
          // Express Dashboard: the expert sees their payouts on Stripe; Stripe collects their details.
          dashboard: "express",
          defaults: {
            // Speak Pick collects its fee itself and answers for refunds and disputes.
            responsibilities: { fees_collector: "application", losses_collector: "application" },
          },
          // Fixed here: once payouts are requested the expert cannot change it on Stripe's side.
          identity: { country: code },
          // A recipient: money is transferred to them; they do not charge cards themselves.
          configuration: {
            recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
          },
        }
      : {
          ...who,
          identity: { country: code },
          // A recipient with a bank account only: no Stripe balance and no dashboard of their own.
          // From Speak Pick's UK account, UK banks are paid over Faster Payments, others by local transfer.
          configuration: {
            recipient: {
              capabilities: {
                bank_accounts: code === "gb" ? { fps: { requested: true } } : { local: { requested: true } },
              },
            },
          },
        },
    // A double click must not make two accounts.
    { idempotencyKey: `payout-account-${user.id}-${code}` },
  )

  // The database takes the rail from the country, and refuses one that is not offered here.
  const { error } = await server.db.rpc("payouts_link_account", {
    p_secret: server.secret,
    p_user_id: user.id,
    p_account_id: account.id,
    p_country: country.code,
  })
  if (error) throw error

  // Read it back: if two requests raced, the first link wins and both use it.
  const linked = await payoutAccountFor(db, user.id)
  if (!linked) throw new Error("The payout account could not be linked")
  return linked
}

/**
 * A one-time link to Stripe's pages where the expert enters, finishes or
 * changes their details. Stripe makes an "onboarding" link only until the
 * first visit; after that the same pages are reached through an "update" link.
 */
export async function onboardingUrl(stripe: Stripe, accountId: string, origin: string): Promise<string> {
  const pages = {
    // Ask for everything up front, so payouts are not paused later for missing details.
    collection_options: { fields: "eventually_due" as const },
    // Stripe sends the expert here when the link is stale; the route makes a fresh one.
    refresh_url: `${origin}/api/payouts/onboard`,
    return_url: `${origin}/expert/payouts?setup=returned`,
  }
  try {
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: { type: "account_onboarding", account_onboarding: pages },
    })
    return link.url
  } catch (error) {
    const refused = error as { statusCode?: number; message?: string }
    if (refused.statusCode !== 400 || !/onboarding/i.test(refused.message ?? "")) throw error
    return detailsUrl(stripe, accountId, origin)
  }
}

/** A one-time link to Stripe's pages for changing details already given, such as the bank account. */
export async function detailsUrl(stripe: Stripe, accountId: string, origin: string): Promise<string> {
  const link = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: "account_update",
      account_update: {
        collection_options: { fields: "eventually_due" },
        refresh_url: `${origin}/api/payouts/onboard`,
        return_url: `${origin}/expert/payouts?setup=returned`,
      },
    },
  })
  return link.url
}

/** A one-time link to the expert's Express Dashboard on Stripe. Connect accounts only, after onboarding. */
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

/** The bank account Stripe would pay a global-rail expert into, or null when there is none it can use. */
export async function payoutMethodFor(
  stripe: Stripe,
  accountId: string,
): Promise<{ id: string; currency: string | null } | null> {
  const methods = await stripe.v2.moneyManagement.payoutMethods.list({ limit: 20 }, { stripeContext: accountId })
  // The newest one Stripe can pay: that is the account the expert gave last.
  const usable = methods.data
    .filter((method) => !method.archived && method.type === "bank_account" && method.usage_status?.payments === "eligible")
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0]
  if (!usable) return null
  return { id: usable.id, currency: usable.bank_account?.supported_currencies?.[0]?.toLowerCase() ?? null }
}

export interface PayoutStatus {
  /** The expert can be paid now. */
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
    const capabilities = account.configuration?.recipient?.capabilities
    const transfers = capabilities?.stripe_balance?.stripe_transfers
    if (transfers) {
      // Connect: Stripe accepts transfers to the account.
      active = transfers.status === "active" && !account.closed
    } else {
      // Global rail: bank payouts are allowed, and there is a bank account to pay.
      const bank = capabilities?.bank_accounts?.local ?? capabilities?.bank_accounts?.fps
      active = bank?.status === "active" && !account.closed && (await payoutMethodFor(stripe, accountId)) !== null
    }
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
