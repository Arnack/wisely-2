import type Stripe from "stripe"
import { readNotes, type SessionNotes } from "@/lib/session-notes"
import type { SupabaseClient } from "@supabase/supabase-js"
import { customerParam, ensureCustomer } from "@/lib/billing-server"
import { BookingError, bookingServer, call, type BookingServer, type BookingView } from "@/lib/booking-db"
import { notifyBooking } from "@/lib/email"
import { getStripe } from "@/lib/stripe"
import { FREE_CANCEL_HOURS, expertPart } from "@/lib/payouts"
import { sweepGlobalPayouts, type GlobalDue, type PayoutBatch } from "@/lib/payouts-global"
import { firstName } from "@/lib/format"
import { fieldArgs } from "@/lib/expert-field"
import { BRAND } from "@/lib/brand"
import { getTranslations } from "next-intl/server"
import { checkoutLocale, type AppLocale } from "@/lib/i18n"
import { PACKAGE_MONTHS, offPercent, paymentRisk } from "@/lib/packages"
import { sweepPackages } from "@/lib/packages-server"

/**
 * Server only: making bookings and moving the money that belongs to them.
 *
 * The database decides who may do what and what must happen to the money
 * (see supabase/migrations, "paid sessions"). This file does the Stripe side:
 * it asks the database for the step, carries it out at Stripe, then tells the
 * database it is done. Every Stripe step first looks at the payment's current
 * state, so doing the same thing twice changes nothing.
 */

export { BookingError, bookingServer, type BookingErrorReason, type BookingServer, type BookingView } from "@/lib/booking-db"

export type BookingAction = "approve" | "decline" | "cancel" | "complete"
export const BOOKING_ACTIONS: readonly BookingAction[] = ["approve", "decline", "cancel", "complete"]

/** The status a booking ends up in after each action. */
export const STATUS_AFTER: Record<BookingAction, string> = {
  approve: "approved",
  decline: "declined",
  cancel: "cancelled",
  complete: "completed",
}

export interface BookingRequest {
  expertId: string
  serviceId: string
  /** The start, as an instant (ISO). It must be one of the lesson type's open times. */
  start: string
  /** A guest's name and address. An account's own are used instead when someone is signed in. */
  name: string | null
  email: string | null
  /** A phone number or messenger name, if they left one. */
  contact: string | null
  note: string | null
  /** Buy a package of this many lessons, the picked time being the first. One of the sizes the lesson type offers. */
  lessons?: number | null
}

export interface Person {
  id: string
  email?: string | null
  name?: string | null
}

interface RequestedBooking {
  id: string
  /** The secret part of the booking's own link. */
  token: string
  status: "approved" | "pending"
  paid: boolean
  trial: boolean
  /** The expert confirms at once: the card is charged as soon as it is held. */
  auto_confirm: boolean
  price_cents: number
  /** What the client pays on top of the price. */
  service_fee_cents: number
  minutes: number
}

/** A package bought while booking its first lesson: the booking, and the package around it. */
interface RequestedPackage extends RequestedBooking {
  package_id: string
  /** The secret part of the package's own link. */
  package_token: string
  lessons: number
  off_bps: number
  lesson_cents: number
  /** All its lessons together, without the service fee. */
  price_cents: number
}

export interface BookingMade {
  id: string
  token: string
  status: "approved" | "pending"
  /** The Stripe page to pay on, when the lesson is paid by card. */
  checkoutUrl: string | null
  /** The secret part of the package's own link, when a package was bought. */
  packageToken?: string
}

/**
 * Put after the Stripe account's own prefix on a card statement. Ten
 * characters or fewer always fit, whatever the prefix (Stripe keeps ten for it).
 */
export const STATEMENT_SUFFIX = "SPEAKPICK"

/** How long a client has to finish paying before the time is offered to others. Stripe's minimum is 30 minutes. */
const CHECKOUT_MINUTES = 31

/**
 * Book a lesson type at one of its open times, as a signed-in person or as a
 * guest. When it is paid by card, this also opens a Stripe Checkout that holds
 * the price; the booking is confirmed (or reaches the expert as a request)
 * once the hold is in place.
 *
 * `user` and `userDb` are the signed-in person and their own database client,
 * or null for a guest.
 */
export async function requestBooking(
  server: BookingServer,
  user: Person | null,
  userDb: SupabaseClient | null,
  input: BookingRequest,
  origin: string,
  /** The language the booking is made in: Stripe's page and our lines on it are shown in it. */
  locale: AppLocale,
): Promise<BookingMade> {
  const args = {
    p_expert_id: input.expertId,
    p_service_id: input.serviceId,
    p_start: input.start,
    p_user_id: user?.id ?? null,
    p_name: input.name,
    p_email: input.email,
    p_contact: input.contact,
    p_note: input.note,
  }
  // A package is made with its first lesson, in one step; nothing is left behind if it is refused.
  const pack = input.lessons ? await call<RequestedPackage>(server, "package_request", { ...args, p_lessons: input.lessons }) : null
  const made: RequestedBooking = pack ?? (await call<RequestedBooking>(server, "booking_request", args))
  const booking = { id: made.id, token: made.token, status: made.status, ...(pack ? { packageToken: pack.package_token } : {}) }
  if (!made.paid) return { ...booking, checkoutUrl: null }

  const stripe = getStripe()
  let sessionId: string | null = null
  try {
    if (!stripe) throw new BookingError("payment-unavailable")

    const { data: expert } = await server.db
      .from("expert_profiles")
      .select("field, users!inner(full_name)")
      .eq("id", input.expertId)
      .single()
    const expertUser = expert?.users as { full_name?: string } | { full_name?: string }[] | undefined
    const field = fieldArgs((expert as { field?: string } | null)?.field)
    const [t, common] = await Promise.all([
      getTranslations({ locale, namespace: "pay" }),
      getTranslations({ locale, namespace: "common" }),
    ])
    const fullName = Array.isArray(expertUser) ? expertUser[0]?.full_name : expertUser?.full_name
    const expertName = fullName || common("pro.your", field)
    const lessonName = made.trial
      ? t("lesson.trialName", { meeting: field.meeting, name: expertName })
      : t("lesson.name", { meeting: field.meeting, name: expertName })

    // An account pays as its own Stripe customer; a guest just gives the card.
    const payer =
      user && userDb
        ? customerParam(await ensureCustomer(stripe, userDb, user))
        : input.email
          ? { customer_email: input.email.trim().toLowerCase() }
          : {}

    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          pack
            ? {
                // "Lesson with Anna × 5", at the package's price each.
                quantity: pack.lessons,
                price_data: {
                  currency: "usd",
                  unit_amount: pack.lesson_cents,
                  product_data: {
                    name: lessonName,
                    description: t("package.description", {
                      meeting: field.meeting,
                      lessons: pack.lessons,
                      off: offPercent(pack.off_bps),
                      discounted: pack.off_bps > 0 ? "yes" : "no",
                      minutes: made.minutes,
                      months: PACKAGE_MONTHS,
                    }),
                  },
                },
              }
            : {
                quantity: 1,
                price_data: {
                  currency: "usd",
                  unit_amount: made.price_cents,
                  product_data: {
                    name: lessonName,
                    description: t("lesson.description", { meeting: field.meeting, minutes: made.minutes, brand: BRAND.name }),
                  },
                },
              },
          ...(made.service_fee_cents > 0
            ? [
                {
                  quantity: 1,
                  price_data: {
                    currency: "usd",
                    unit_amount: made.service_fee_cents,
                    product_data: {
                      name: t("serviceFee.name"),
                      description: t("serviceFee.description"),
                    },
                  },
                },
              ]
            : []),
        ],
        payment_intent_data: {
          // Hold the amount now. It is charged when the booking is confirmed:
          // at once, or when the expert approves the request.
          capture_method: "manual",
          // Ties the later transfer to the expert to this payment.
          transfer_group: `booking_${made.id}`,
          description: pack ? `${BRAND.name} package ${pack.package_id}` : `${BRAND.name} session ${made.id}`,
          metadata: pack ? { booking_id: made.id, package_id: pack.package_id } : { booking_id: made.id },
          // The card statement reads "<the account's prefix>* SPEAKPICK", so the charge is recognised.
          statement_descriptor_suffix: STATEMENT_SUFFIX,
        },
        locale: checkoutLocale(locale),
        ...payer,
        // For tracing in the Stripe Dashboard. The booking is found by the session id we store.
        client_reference_id: made.id,
        metadata: pack ? { booking_id: made.id, package_id: pack.package_id } : { booking_id: made.id },
        submit_type: "book",
        custom_text: {
          submit: {
            message: pack
              ? made.auto_confirm
                ? t("submit.packageCharged", { meeting: field.meeting, months: PACKAGE_MONTHS })
                : t("submit.packageHeld", { meeting: field.meeting, name: firstName(fullName) || common("pro.the", field) })
              : made.auto_confirm
                ? t("submit.charged", { hours: FREE_CANCEL_HOURS })
                : t("submit.held", { name: firstName(fullName) || common("pro.the", field) }),
          },
        },
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
        success_url: `${origin}/b/${made.token}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/b/${made.token}?left=1`,
        integration_identifier: "wisely_session_hold_pdxwqnrb",
      },
      { idempotencyKey: `booking-checkout-${made.id}` },
    )
    sessionId = session.id
    if (!session.url) throw new Error("Stripe returned no checkout URL")

    await call(server, "booking_attach_checkout", { p_id: made.id, p_session_id: session.id })
    return { ...booking, checkoutUrl: session.url }
  } catch (error) {
    // Nothing is held yet. Close the checkout and free the time, whatever went wrong.
    console.error("[bookings] could not open checkout for", made.id, error)
    await Promise.allSettled([
      sessionId && stripe ? stripe.checkout.sessions.expire(sessionId) : Promise.resolve(),
      call(server, "booking_give_up", { p_id: made.id, p_session_id: null }),
    ])
    throw error instanceof BookingError ? error : new BookingError("payment-unavailable")
  }
}

/** Drop a hold on a card, unless it is already gone. Returns the payment's status afterwards. */
async function releaseHold(stripe: Stripe, paymentIntentId: string): Promise<Stripe.PaymentIntent.Status> {
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId)
  // Cancelled already, or charged: either way there is no hold left to drop.
  if (intent.status === "canceled" || intent.status === "succeeded") return intent.status
  return (await stripe.paymentIntents.cancel(paymentIntentId)).status
}

/**
 * Close a checkout nobody should finish any more. If the client paid a moment
 * ago, the hold that payment placed is dropped instead.
 */
async function closeCheckout(stripe: Stripe, sessionId: string): Promise<void> {
  const session = await stripe.checkout.sessions.retrieve(sessionId)
  if (session.status === "open") {
    await stripe.checkout.sessions.expire(sessionId)
  } else if (session.status === "complete" && session.payment_intent) {
    const id = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent.id
    await releaseHold(stripe, id)
  }
}

export type HoldOutcome = "held" | "gone" | "unknown" | "not-paid"

interface ConfirmTarget {
  id: string
  auto_confirm: boolean
  status: string
  payment_status: string
  expert_user_id: string
}

function confirmTarget(server: BookingServer, sessionId: string): Promise<ConfirmTarget | null> {
  return call<ConfirmTarget | null>(server, "booking_confirm_target", { p_session_id: sessionId })
}

/**
 * A checkout finished: the card is held. An expert who confirms at once has
 * the card charged and the booking confirmed here; otherwise the request goes
 * to the expert. Called by the Stripe webhook and when the client lands back
 * on the site; both may run, in either order, and the second changes nothing.
 *
 * "held" means the booking has this payment, held or already charged.
 * "unknown" means the checkout belongs to something else on this Stripe
 * account, and is left alone.
 */
export async function confirmHold(stripe: Stripe, server: BookingServer, sessionId: string): Promise<HoldOutcome> {
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] })
  if (session.mode !== "payment" || session.status !== "complete") return "not-paid"

  const intent = session.payment_intent
  if (!intent || typeof intent === "string") return "not-paid"
  if (intent.status === "succeeded") {
    // Charged already: an earlier call confirmed the booking.
    const target = await confirmTarget(server, session.id)
    return target?.payment_status === "captured" ? "held" : "not-paid"
  }
  // With a hold, a finished checkout leaves the payment waiting to be captured.
  if (intent.status !== "requires_capture") return "not-paid"

  const charge = intent.latest_charge
  const captureBefore =
    charge && typeof charge !== "string" ? (charge.payment_method_details?.card?.capture_before ?? null) : null

  const outcome = await call<"held" | "gone" | "unknown">(server, "booking_payment_authorized", {
    p_session_id: session.id,
    p_payment_intent_id: intent.id,
    p_capture_before: captureBefore ? new Date(captureBefore * 1000).toISOString() : null,
  })

  // The booking was given up while the client was paying: give the hold back.
  if (outcome === "gone") await releaseHold(stripe, intent.id)
  if (outcome === "held") await afterHold(server, session.id)
  return outcome
}

/** The card is held: confirm at once if the expert asked for that, and tell both people where things stand. */
async function afterHold(server: BookingServer, sessionId: string): Promise<void> {
  try {
    let target = await confirmTarget(server, sessionId)
    if (!target) return
    if (target.auto_confirm && target.status === "pending" && target.payment_status === "authorized") {
      try {
        await actOnBooking(server, target.expert_user_id, target.id, "approve")
      } catch (error) {
        // Another call got there first, or Stripe refused. The sweep tries again while the hold lasts.
        if (!(error instanceof BookingError && error.reason === "forbidden")) {
          console.error("[bookings] could not confirm at once", target.id, error)
        }
      }
      target = (await confirmTarget(server, sessionId)) ?? target
    }
    if (target.status === "approved") await notifyBooking(server, target.id, "confirmed")
    else if (target.status === "pending" && !target.auto_confirm) await notifyBooking(server, target.id, "requested")
  } catch (error) {
    console.error("[bookings] after the hold", sessionId, error)
  }
}

/** A checkout expired unpaid: free its slot. Does nothing for checkouts that are not bookings. */
export async function abandonCheckout(server: BookingServer, sessionId: string): Promise<void> {
  await call(server, "booking_give_up", { p_id: null, p_session_id: sessionId })
}

interface Plan {
  id: string
  /** credit: a lesson of a package goes back to it; no money moves. */
  step: "none" | "capture" | "release" | "refund" | "keep" | "credit"
  payment_intent: string | null
  checkout_session: string | null
  payment_status: string
  price_cents: number
  /** What a refund gives back: the price, and the service fee too when the expert is the one cancelling. */
  refund_cents: number | null
}

/** Do at Stripe what the database said an action needs. Looks first, so doing it twice changes nothing. */
async function moneyStep(server: BookingServer, plan: Plan): Promise<void> {
  if (plan.step !== "capture" && plan.step !== "release" && plan.step !== "refund") return
  const stripe = getStripe()
  if (!stripe) throw new BookingError("payment-unavailable")

  if (plan.step === "capture") {
    if (!plan.payment_intent) throw new BookingError("failed")
    const intent = await stripe.paymentIntents.retrieve(plan.payment_intent)
    if (intent.status !== "succeeded") {
      if (intent.status !== "requires_capture") {
        // The bank or Stripe dropped the hold; the request cannot be confirmed any more.
        await call(server, "booking_give_up", { p_id: plan.id, p_session_id: null })
        throw new BookingError("hold-lost")
      }
      await stripe.paymentIntents.capture(intent.id, {}, { idempotencyKey: `booking-capture-${plan.id}` })
    }
  } else if (plan.step === "release") {
    if (plan.payment_intent) {
      const status = await releaseHold(stripe, plan.payment_intent)
      // Charged in the meantime: the booking has moved on, so start again from its new state.
      if (status === "succeeded") throw new BookingError("changed")
    } else if (plan.checkout_session) {
      await closeCheckout(stripe, plan.checkout_session)
    }
  } else {
    if (!plan.payment_intent) throw new BookingError("failed")
    const intent = await stripe.paymentIntents.retrieve(plan.payment_intent, { expand: ["latest_charge"] })
    const charge = intent.latest_charge
    // Part of the charge may be all that goes back, so "refunded" on the charge is not the test.
    const refunded = charge && typeof charge !== "string" ? charge.amount_refunded > 0 : false
    if (!refunded) {
      await stripe.refunds.create(
        { payment_intent: intent.id, ...(plan.refund_cents ? { amount: plan.refund_cents } : {}) },
        { idempotencyKey: `booking-refund-${plan.id}` },
      )
    }
  }
}

/**
 * Approve, decline, cancel or complete a booking as one of its two people.
 * The database says which money step the action needs; it is done at Stripe
 * first and recorded after, so a failure in between is finished by a retry.
 */
export async function actOnBooking(
  server: BookingServer,
  actorId: string,
  bookingId: string,
  action: BookingAction,
  only?: (plan: Plan) => boolean,
): Promise<boolean> {
  const plan = await call<Plan>(server, "booking_plan", {
    p_id: bookingId,
    p_actor_id: actorId,
    p_action: action,
  })
  if (only && !only(plan)) return false

  await moneyStep(server, plan)

  await call(server, "booking_apply", {
    p_id: bookingId,
    p_actor_id: actorId,
    p_action: action,
    p_step: plan.step,
  })
  return true
}

/**
 * Cancel a booking, or mark a lesson that has started as done, as whoever
 * holds its secret link: the client. Returns the booking's id, or null when
 * `only` said to leave it.
 */
export async function actAsGuest(
  server: BookingServer,
  token: string,
  action: "cancel" | "complete",
  only?: (plan: Plan) => boolean,
): Promise<string | null> {
  const plan = await call<Plan>(server, "booking_plan_guest", { p_token: token, p_action: action })
  if (only && !only(plan)) return null

  await moneyStep(server, plan)

  await call(server, "booking_apply_guest", { p_token: token, p_action: action, p_step: plan.step })
  return plan.id
}

export interface BookingMoved {
  id: string
  token: string | null
  role: "client" | "expert"
  scheduled_at: string
  moved_from: string
}

/**
 * Move a booking to another time: by its secret link (its client), or as the
 * person signed in (its client by account, or its expert). No money moves;
 * which times are allowed to whom is decided in the database.
 */
export function moveBooking(
  server: BookingServer,
  who: { token: string } | { bookingId: string; actorId: string },
  start: string,
): Promise<BookingMoved> {
  return call<BookingMoved>(server, "booking_move", {
    p_id: "bookingId" in who ? who.bookingId : null,
    p_token: "token" in who ? who.token : null,
    p_actor_id: "actorId" in who ? who.actorId : null,
    p_start: start,
  })
}

/** Read a booking by its secret link, for the pages a guest sees. Null when the link is nobody's. */
export async function bookingByToken(server: BookingServer, token: string): Promise<BookingView | null> {
  return call<BookingView | null>(server, "booking_by_token", { p_token: token })
}

/** What the expert sent from the session, for the booking's own page. Null until they send it. */
export async function sentNotesByToken(server: BookingServer, token: string): Promise<SessionNotes | null> {
  return readNotes(await call<unknown>(server, "session_notes_for_guest", { p_token: token }))
}

/**
 * The client came back from Stripe without paying: drop the request and free
 * the slot. Only ever touches a booking that is still waiting for payment.
 */
export async function leaveCheckout(server: BookingServer, userId: string, bookingId: string): Promise<void> {
  await actOnBooking(server, userId, bookingId, "cancel", (plan) => plan.payment_status === "awaiting")
}

/** Note a dispute, refund or fraud warning on a session payment. False when the payment is not a booking's. */
export async function recordBookingRisk(server: BookingServer, paymentIntentId: string, kind: string): Promise<boolean> {
  return (
    (await call<boolean>(server, "booking_record_risk", {
      p_payment_intent_id: paymentIntentId,
      p_kind: kind,
    })) === true
  )
}

/** Whether a booking with this expert is paid for here, so the page can say so up front. */
export async function expertTakesPayment(expertId: string): Promise<boolean> {
  const server = bookingServer()
  if (!server || !getStripe()) return false
  try {
    return (await call<boolean>(server, "payouts_expert_ready", { p_expert_id: expertId })) === true
  } catch {
    return false
  }
}

interface Due {
  lapsed: { id: string; checkout_session: string | null; payment_intent: string | null }[]
  /**
   * Sessions paid through Stripe Connect, each with a transfer of its own.
   * charged_cents: what the card was charged (for a lesson of a package, the
   * whole package's payment); refunded_cents: what this site has given back of it.
   */
  payouts: {
    id: string
    payment_intent: string
    account: string
    price_cents: number
    charged_cents: number
    refunded_cents: number
    package: boolean
    expert_cents: number
  }[]
  /** Experts paid to their bank instead, and the payouts to them already under way. */
  global: GlobalDue[]
  batches: PayoutBatch[]
}

export interface SweepResult {
  released: number
  paidOut: number
  /** Packages whose unused lessons were refunded (run out, or a refund left half done). */
  refunded: number
  failed: number
}

let lastSweep = 0
const SWEEP_EVERY_MS = 5 * 60_000

/**
 * The periodic clean-up: give up requests whose hold or checkout ran out, pay
 * experts for sessions that ended over an hour ago (by transfer where Stripe
 * Connect reaches, by a weekly bank payout elsewhere), and refund what is left
 * of packages that ran out. Runs from a daily
 * cron and, at most every few minutes, after booking activity. Safe to run twice.
 */
export async function sweepBookings(force = false): Promise<SweepResult | null> {
  const server = bookingServer()
  const stripe = getStripe()
  if (!server || !stripe) return null
  if (!force && Date.now() - lastSweep < SWEEP_EVERY_MS) return null
  lastSweep = Date.now()

  const due = await call<Due>(server, "bookings_due")
  const result: SweepResult = { released: 0, paidOut: 0, refunded: 0, failed: 0 }

  for (const row of due.lapsed) {
    try {
      if (row.payment_intent) {
        // Stripe first: once the hold is gone, an approval in flight cannot charge it.
        if ((await releaseHold(stripe, row.payment_intent)) === "succeeded") {
          console.error("[bookings] hold lapsed but the payment is charged; left for a person to look at", row.id)
          result.failed += 1
          continue
        }
      } else if (row.checkout_session) {
        // Paid, but we never heard: take the hold instead of throwing the request away.
        if ((await confirmHold(stripe, server, row.checkout_session)) === "held") continue
        await closeCheckout(stripe, row.checkout_session)
      }
      await call(server, "booking_give_up", { p_id: row.id, p_session_id: null })
      result.released += 1
      // A held card that nobody answered: the client hears that the request ran out.
      if (row.payment_intent) await notifyBooking(server, row.id, "cancelled")
    } catch (error) {
      console.error("[bookings] could not give up", row.id, error)
      result.failed += 1
    }
  }

  // Bookings that were to be confirmed at once, and whose card is still only held.
  try {
    const waiting = await call<{ id: string; expert_user_id: string }[]>(server, "bookings_to_confirm")
    for (const row of waiting) {
      try {
        await actOnBooking(server, row.expert_user_id, row.id, "approve")
        await notifyBooking(server, row.id, "confirmed")
      } catch (error) {
        console.error("[bookings] could not confirm", row.id, error)
        result.failed += 1
      }
    }
  } catch (error) {
    console.error("[bookings] could not list bookings to confirm", error)
  }

  for (const row of due.payouts) {
    try {
      if (await payExpert(stripe, server, row)) result.paidOut += 1
    } catch (error) {
      console.error("[bookings] could not pay out", row.id, error)
      result.failed += 1
    }
  }

  if (due.global.length > 0 || due.batches.length > 0) {
    const bank = await sweepGlobalPayouts(stripe, server, due)
    result.paidOut += bank.paidOut
    result.failed += bank.failed
  }

  // Packages that ran out with lessons left: what is left goes back.
  try {
    const packages = await sweepPackages(stripe, server)
    result.refunded += packages.refunded
    result.failed += packages.failed
  } catch (error) {
    console.error("[packages] could not list packages to refund", error)
  }

  return result
}

/**
 * Send the expert their share of a session payment. The transfer is tied to
 * the charge, so Stripe never lets more than the charge leave, and it is made
 * in the currency the charge settled in (the platform's, not the client's).
 */
async function payExpert(stripe: Stripe, server: BookingServer, row: Due["payouts"][number]): Promise<boolean> {
  const intent = await stripe.paymentIntents.retrieve(row.payment_intent, {
    expand: ["latest_charge.balance_transaction"],
  })
  const charge = intent.latest_charge
  if (!charge || typeof charge === "string") throw new Error("The payment has no charge")

  // Money that went back to the client, or is being contested, is not paid on. A
  // package's own refunds of unused lessons are expected; anything beyond them is not.
  const risk = paymentRisk(charge, row)
  if (risk) {
    await recordBookingRisk(server, intent.id, risk)
    return false
  }

  // The share is worked out from what the database says the card was charged. If
  // Stripe charged something else, the share would be wrong: leave it for a person.
  if (charge.amount !== row.charged_cents || charge.currency !== "usd") {
    throw new Error(`The charge (${charge.amount} ${charge.currency}) does not match the booking (${row.charged_cents} usd)`)
  }

  const settled = charge.balance_transaction
  if (!settled || typeof settled === "string") throw new Error("The charge has not settled")

  const amount = expertPart(settled.amount, row.expert_cents, row.charged_cents)
  const transfer = await stripe.transfers.create(
    {
      amount,
      currency: settled.currency,
      destination: row.account,
      source_transaction: charge.id,
      description: `${BRAND.name} session ${row.id}`,
      metadata: { booking_id: row.id },
    },
    { idempotencyKey: `booking-payout-${row.id}` },
  )

  await call(server, "booking_mark_paid_out", {
    p_id: row.id,
    p_transfer_id: transfer.id,
    p_cents: amount,
    p_currency: settled.currency,
  })
  return true
}
