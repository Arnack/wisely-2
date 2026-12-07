import Stripe from "stripe"
import { BookingError, call, type BookingServer } from "@/lib/booking-db"
import type { PackageSummary } from "@/lib/packages"

/**
 * Server only: lesson packages after they are bought. Buying one is booking
 * its first lesson (`requestBooking` with `lessons`); the hold and the charge
 * are that lesson's. Here: reading a package, booking the next lesson from it,
 * and refunding what is left.
 *
 * The database decides (supabase/migrations, "lesson_packages"); this file
 * does the Stripe side of a refund.
 */

export interface PackageView {
  id: string
  /** The secret part of the package's own link. Only for the person it belongs to. */
  token: string | null
  status: "awaiting" | "active" | "released"
  livemode: boolean
  title: string
  minutes: number
  lessons: number
  used: number
  left: number
  refunded_lessons: number
  refunded_cents: number
  /** A refund is under way: nothing can be booked from it meanwhile. */
  refunding: boolean
  off_bps: number
  lesson_cents: number
  price_cents: number
  service_fee_cents: number
  charged_at: string | null
  expires_at: string | null
  /** A dispute or a fraud warning: on hold. */
  frozen: boolean
  expert: {
    id: string
    user_id: string
    handle: string
    name: string
    avatar_url: string | null
    timezone: string
    field: string
    confirm_mode: "instant" | "approval"
  }
  service: { id: string; slug: string; name: string; active: boolean; minutes: number } | null
  client: { id: string; name: string; user_id: string | null }
  bookings: {
    id: string
    token: string | null
    scheduled_at: string
    ends_at: string
    status: "pending" | "approved" | "declined" | "completed" | "cancelled"
    /** Whether it uses one of the package's lessons. */
    counted: boolean
  }[]
}

/** A package by its secret link. Null when the link is nobody's. */
export function packageByToken(server: BookingServer, token: string): Promise<PackageView | null> {
  return call<PackageView | null>(server, "package_by_token", { p_token: token })
}

/** An account's packages that have been paid for, with their links. */
export async function packagesForUser(server: BookingServer, userId: string): Promise<PackageView[]> {
  return (await call<PackageView[] | null>(server, "packages_for_user", { p_user_id: userId })) ?? []
}

export interface FromPackage {
  id: string
  token: string
  status: "approved" | "pending"
  left: number
}

/**
 * Book the next lesson from a package: by its secret link, or as the account
 * it belongs to. Nothing is charged. Confirmed at once, or a request for the
 * expert, as the expert has set.
 */
export async function bookFromPackage(
  server: BookingServer,
  who: { token: string } | { packageId: string; userId: string },
  start: string,
  note: string | null,
): Promise<FromPackage> {
  const made = await call<FromPackage>(server, "package_book", {
    p_token: "token" in who ? who.token : null,
    p_package_id: "packageId" in who ? who.packageId : null,
    p_user_id: "userId" in who ? who.userId : null,
    p_start: start,
    p_note: note,
  })
  return made
}

/**
 * Whether a lesson of a package uses one of its lessons (false: it went back to
 * the package). Null when it is not a package's, or cannot be told.
 */
export async function lessonCounted(
  server: BookingServer,
  view: { id: string; package: { token: string | null } | null },
): Promise<boolean | null> {
  if (!view.package?.token) return null
  const pack = await packageByToken(server, view.package.token).catch(() => null)
  return pack?.bookings.find((booking) => booking.id === view.id)?.counted ?? null
}

interface RefundStart {
  id: string
  role: "client" | "expert" | "system"
  payment_intent: string
  lessons: number
  cents: number
  key: string
}

export interface PackageRefund {
  lessons: number
  cents: number
}

/** Stripe said no for good (a bad request or a card refusal), not "try again later". */
function refused(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError ||
    error instanceof Stripe.errors.StripeCardError ||
    error instanceof Stripe.errors.StripePermissionError
  )
}

/**
 * Refund a package's unused lessons, at the package's price each. The service
 * fee stays. Whoever holds the link, the account it belongs to, its expert, or
 * the sweep once it has run out.
 *
 * The lessons are put aside first, so none can be booked while the refund is
 * made. If Stripe refuses, they are given back; if Stripe cannot be reached,
 * they stay aside and the sweep finishes the same refund later (one key, so
 * Stripe never makes it twice).
 */
export async function refundPackage(
  stripe: Stripe,
  server: BookingServer,
  who: { token: string } | { packageId: string; actorId: string } | { packageId: string; expired: true },
): Promise<PackageRefund> {
  const start = await call<RefundStart>(server, "package_refund_begin", {
    p_token: "token" in who ? who.token : null,
    p_package_id: "packageId" in who ? who.packageId : null,
    p_actor_id: "actorId" in who ? who.actorId : null,
    p_expired: "expired" in who,
  })

  let refund: Stripe.Refund
  try {
    refund = await stripe.refunds.create(
      {
        payment_intent: start.payment_intent,
        amount: start.cents,
        reason: "requested_by_customer",
        metadata: { package_id: start.id, lessons: String(start.lessons), asked_by: start.role },
      },
      { idempotencyKey: start.key },
    )
  } catch (error) {
    if (refused(error)) {
      console.error("[packages] Stripe refused the refund", start.id, error)
      await call(server, "package_refund_finish", { p_package_id: start.id, p_done: false })
      throw new BookingError("failed")
    }
    // Not an answer: the lessons stay aside, and the sweep tries again with the same key.
    throw error
  }

  if (refund.status === "failed" || refund.status === "canceled") {
    await call(server, "package_refund_finish", { p_package_id: start.id, p_done: false })
    throw new BookingError("failed")
  }
  // Succeeded, or on its way (pending): the money is no longer the platform's to keep.
  await call(server, "package_refund_finish", { p_package_id: start.id, p_done: true })
  return { lessons: start.lessons, cents: start.cents }
}

/** A refund Stripe gave up on after making it (a closed card). Noted for a person. False when it is not a package's. */
export async function recordPackageRefundFailed(server: BookingServer, paymentIntentId: string): Promise<boolean> {
  return (await call<boolean>(server, "package_refund_failed", { p_payment_intent_id: paymentIntentId })) === true
}

/**
 * The sweep's part for packages: refund what is left of packages that ran out,
 * and finish refunds left half done. Returns how many were refunded and how
 * many failed.
 */
export async function sweepPackages(stripe: Stripe, server: BookingServer): Promise<{ refunded: number; failed: number }> {
  const due = await call<{ expired: string[]; unfinished: string[] }>(server, "packages_due")
  const result = { refunded: 0, failed: 0 }
  for (const id of [...new Set([...due.unfinished, ...due.expired])]) {
    try {
      await refundPackage(stripe, server, { packageId: id, expired: true })
      result.refunded += 1
    } catch (error) {
      console.error("[packages] could not refund", id, error)
      result.failed += 1
    }
  }
  return result
}

/** What a page is given of a package. `withToken`: only for the person it belongs to. */
export function packageSummary(view: PackageView, withToken: boolean): PackageSummary {
  return {
    id: view.id,
    token: withToken ? view.token : null,
    status: view.status,
    title: view.title,
    expertName: view.expert.name,
    expertHandle: view.expert.handle,
    expertField: view.expert.field,
    clientName: view.client.name,
    minutes: view.minutes,
    lessons: view.lessons,
    used: view.used,
    left: view.left,
    refundedLessons: view.refunded_lessons,
    refundedCents: view.refunded_cents,
    lessonCents: view.lesson_cents,
    priceCents: view.price_cents,
    serviceFeeCents: view.service_fee_cents,
    offBps: view.off_bps,
    expiresAt: view.expires_at,
    frozen: view.frozen,
    refunding: view.refunding,
  }
}
