/**
 * Paid sessions: what the client pays, what the expert receives, and where
 * experts can be paid. Safe to import in the browser.
 */

/** Wisely's fee on a session, in hundredths of a percent: 12.5%. Card fees are paid out of it. */
export const PLATFORM_FEE_BPS = 1250

/** The share of the session price the expert receives, for showing to people: 87.5. */
export const EXPERT_SHARE_PERCENT = (10_000 - PLATFORM_FEE_BPS) / 100

/** Whole-cent share of an amount for the expert. Works in integers, so no rounding drift. */
export function expertShare(amountCents: number): number {
  return Math.floor((amountCents * (10_000 - PLATFORM_FEE_BPS)) / 10_000)
}

/**
 * Where an expert can be paid. Wisely's Stripe account is in the UK; Stripe lets
 * it open payout accounts for people in the EU, the UK, Gibraltar, Switzerland,
 * Norway and Liechtenstein (checked against Stripe; Iceland is refused).
 */
export const PAYOUT_COUNTRIES: { code: string; name: string }[] = [
  { code: "AT", name: "Austria" },
  { code: "BE", name: "Belgium" },
  { code: "BG", name: "Bulgaria" },
  { code: "HR", name: "Croatia" },
  { code: "CY", name: "Cyprus" },
  { code: "CZ", name: "Czechia" },
  { code: "DK", name: "Denmark" },
  { code: "EE", name: "Estonia" },
  { code: "FI", name: "Finland" },
  { code: "FR", name: "France" },
  { code: "DE", name: "Germany" },
  { code: "GI", name: "Gibraltar" },
  { code: "GR", name: "Greece" },
  { code: "HU", name: "Hungary" },
  { code: "IE", name: "Ireland" },
  { code: "IT", name: "Italy" },
  { code: "LV", name: "Latvia" },
  { code: "LI", name: "Liechtenstein" },
  { code: "LT", name: "Lithuania" },
  { code: "LU", name: "Luxembourg" },
  { code: "MT", name: "Malta" },
  { code: "NL", name: "Netherlands" },
  { code: "NO", name: "Norway" },
  { code: "PL", name: "Poland" },
  { code: "PT", name: "Portugal" },
  { code: "RO", name: "Romania" },
  { code: "SK", name: "Slovakia" },
  { code: "SI", name: "Slovenia" },
  { code: "ES", name: "Spain" },
  { code: "SE", name: "Sweden" },
  { code: "CH", name: "Switzerland" },
  { code: "GB", name: "United Kingdom" },
]

export function isPayoutCountry(code: unknown): code is string {
  return typeof code === "string" && PAYOUT_COUNTRIES.some((country) => country.code === code)
}

/** How long before the start a client can still cancel a paid session for a full refund. */
export const FREE_CANCEL_HOURS = 24

/** "$90" or "$45.50" from a price in cents. */
export function formatCents(cents: number): string {
  const value = cents / 100
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`
}
