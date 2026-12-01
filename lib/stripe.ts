import Stripe from "stripe"

/**
 * Server only. The key comes from STRIPE_SECRET_KEY; prefer a restricted key (rk_…).
 * Returns null when billing is not configured, so pages can say so instead of failing.
 */
let client: Stripe | undefined

export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) return null
  client ??= new Stripe(key)
  return client
}

/**
 * Whether this deployment talks to Stripe in live mode. Development and production
 * share one database, so each one only acts on events and rows of its own mode.
 */
export function stripeLivemode(): boolean {
  return /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? "")
}
