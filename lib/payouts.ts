/**
 * Paid sessions: what the client pays, what the expert receives, and where
 * experts can be paid. Safe to import in the browser.
 *
 * The numbers themselves (the percentage, what lowers it, the service fee the
 * client pays on top, what a bank payout costs in each country) live in the
 * database, which works out the fee when a booking is made. This file only
 * describes and formats them.
 */

/**
 * How an expert is paid. "connect": a Stripe account of their own, paid after
 * each session. "global": a payout to their bank from Speak Pick's Stripe account,
 * at most once a week.
 */
export type PayoutRail = "connect" | "global"

/** A country experts can be paid in, as the database lists it. */
export interface PayoutCountry {
  code: string
  rail: PayoutRail
  /** The fixed part of the expert's fee on each session, in US cents. None now. */
  fee_fixed_cents: number
  /** What one payout to a bank here costs, in US cents, taken once from each payout. Global rail only. */
  payout_fee_cents: number
}

/** The fee an expert's next booking carries, and what would lower it. From the database. */
export interface FeeTerms {
  base_bps: number
  bps: number
  /** Null until the expert has chosen the country they are paid in. */
  fixed_cents: number | null
  /** What the client pays on top of the price, in US cents. */
  service_fee_cents: number
  /** What one payout to the expert's bank costs, in US cents. Null outside the global rail. */
  payout_fee_cents: number | null
  /** The least a paid session can cost, in US cents. */
  min_price_cents: number
  rail: PayoutRail | null
  country: string | null
  active: boolean
  record: { bps: number; earned: boolean; sessions: number; needed: number; disputed: boolean }
  rating: { bps: number; earned: boolean; rating: number; reviews: number; min_rating: number; min_reviews: number }
}

/** How often an expert on the global rail is paid, at most. Kept in step with the database. */
export const GLOBAL_PAYOUT_EVERY_DAYS = 7

/** The least a paid session can cost, in US cents. The database enforces it; kept in step with it. */
export const MIN_PAID_SESSION_CENTS = 300

/**
 * What a client pays on top of the price of a paid session, in US cents, shown
 * before they book. The database charges it; kept in step with
 * private.service_fee_cents().
 */
export const SERVICE_FEE_CENTS = 62

/** A payout to a bank waits until its cost is no more than this share of it. Kept in step with the database. */
export const PAYOUT_FEE_MAX_SHARE = 0.25

/** How long before the start a client can still cancel a paid session for a full refund. */
export const FREE_CANCEL_HOURS = 24

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

/** "New Zealand" from "NZ". */
export function countryName(code: string): string {
  try {
    return regionNames.of(code.toUpperCase()) ?? code.toUpperCase()
  } catch {
    return code.toUpperCase()
  }
}

/** "12.5%" from 1250 hundredths of a percent. */
export function formatPercent(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`
}

/** A percentage of a price, rounded to the cent, as the database works out the fee. */
export function feeAt(cents: number, bps: number): number {
  return Math.round((cents * bps) / 10000)
}

/** "$90" or "$45.50" from a price in cents. */
export function formatCents(cents: number): string {
  const value = cents / 100
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`
}

/** "€36.07" from an amount in the smallest unit of a currency. */
export function formatCurrency(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`
  }
}

/**
 * The expert's part of what a session payment settled at: the same share of it
 * as their share of what the card was charged (the price plus the service fee),
 * rounded down to the cent. The settled amount is in the platform's currency,
 * which need not be the one the client paid in.
 */
export function expertPart(settledCents: number, expertCents: number, chargedCents: number): number {
  if (!(chargedCents > 0) || expertCents < 0 || expertCents > chargedCents) {
    throw new Error("A booking with no usable price or share cannot be paid out")
  }
  // BigInt keeps the product exact whatever the amounts.
  return Number((BigInt(settledCents) * BigInt(expertCents)) / BigInt(chargedCents))
}
