/**
 * Lesson packages: the rules and the price arithmetic, as the database has
 * them (supabase/migrations, "lesson_packages"). Safe to import in the browser.
 *
 * A lesson type paid by card can offer up to three sizes, each a number of
 * lessons and a discount. The student pays for the package while booking its
 * first lesson; the rest are booked later from what is left. Unused lessons
 * can be refunded at any time, and are refunded by themselves six months
 * after the charge.
 */

export interface PackageOffer {
  lessons: number
  /** The discount, in hundredths of a percent: 1000 is 10%. */
  off_bps: number
}

export const MAX_OFFERS = 3
export const MIN_LESSONS = 2
export const MAX_LESSONS = 20
export const MAX_OFF_BPS = 3000
/** A package costs at most this much, so one dispute cannot cost more. */
export const PACKAGE_MAX_CENTS = 200_000
/** The least a lesson can cost, in a package as alone. */
export const MIN_LESSON_CENTS = 300
/** Unused lessons are refunded by themselves this many months after the charge. */
export const PACKAGE_MONTHS = 6

/** One lesson's price in a package: the lesson type's, less the discount, to the cent (as the database rounds it). */
export function packageLessonCents(priceCents: number, offBps: number): number {
  return Math.floor((priceCents * (10000 - offBps) + 5000) / 10000)
}

/** What the student pays for the lessons, without the service fee. */
export function packagePriceCents(priceCents: number, offer: PackageOffer): number {
  return packageLessonCents(priceCents, offer.off_bps) * offer.lessons
}

export type OfferProblem = "lessons" | "discount" | "repeated" | "too-cheap" | "too-dear"

/** Why one size cannot be offered at this price, or null when it can. */
export function offerProblem(priceCents: number, offer: PackageOffer, others: readonly PackageOffer[] = []): OfferProblem | null {
  if (!Number.isInteger(offer.lessons) || offer.lessons < MIN_LESSONS || offer.lessons > MAX_LESSONS) return "lessons"
  if (!Number.isInteger(offer.off_bps) || offer.off_bps < 0 || offer.off_bps > MAX_OFF_BPS) return "discount"
  if (others.some((other) => other.lessons === offer.lessons)) return "repeated"
  if (packageLessonCents(priceCents, offer.off_bps) < MIN_LESSON_CENTS) return "too-cheap"
  if (packagePriceCents(priceCents, offer) > PACKAGE_MAX_CENTS) return "too-dear"
  return null
}

/** Whether a lesson type can offer packages at all: paid by card, not free, not a trial. */
export function canOfferPackages(service: { pay_online: boolean; price_cents: number; newcomers_only: boolean }): boolean {
  return service.pay_online && service.price_cents > 0 && !service.newcomers_only
}

/** The sizes a lesson type offers, as stored; anything malformed is left out. Sorted by size. */
export function readOffers(value: unknown): PackageOffer[] {
  if (!Array.isArray(value)) return []
  const offers: PackageOffer[] = []
  for (const item of value) {
    if (!item || typeof item !== "object") continue
    const { lessons, off_bps } = item as Record<string, unknown>
    if (typeof lessons !== "number" || typeof off_bps !== "number") continue
    if (!Number.isInteger(lessons) || !Number.isInteger(off_bps)) continue
    if (offers.some((offer) => offer.lessons === lessons)) continue
    offers.push({ lessons, off_bps })
  }
  return offers.slice(0, MAX_OFFERS).sort((a, b) => a.lessons - b.lessons)
}

/** The discount as a person reads it: 1000 → "10", 1250 → "12.5". */
export function offPercent(offBps: number): string {
  return String(offBps / 100)
}

/**
 * Why a payment must not be paid on, or null. A single session's payment is
 * not paid on once anything went back from it; a package's, once more went
 * back than this site refunded for unused lessons.
 */
export function paymentRisk(
  charge: { disputed: boolean; amount_refunded: number },
  row: { package?: boolean; refunded_cents?: number },
): string | null {
  if (charge.disputed) return "charge.dispute.created"
  if (row.package) return charge.amount_refunded > (row.refunded_cents ?? 0) ? "package.refund.unexpected" : null
  return charge.amount_refunded > 0 ? "charge.refunded" : null
}

/** A package as a page shows it (from `PackageView` on the server). The link only for the person it belongs to. */
export interface PackageSummary {
  id: string
  token: string | null
  status: "awaiting" | "active" | "released"
  title: string
  expertName: string
  expertHandle: string
  expertField: string
  clientName: string
  minutes: number
  lessons: number
  used: number
  left: number
  refundedLessons: number
  refundedCents: number
  lessonCents: number
  priceCents: number
  serviceFeeCents: number
  offBps: number
  expiresAt: string | null
  frozen: boolean
  refunding: boolean
}
