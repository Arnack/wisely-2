import type Stripe from "stripe"
import type { SupabaseClient } from "@supabase/supabase-js"
import { customerParam, ensureCustomer } from "@/lib/billing-server"
import { BookingError, bookingServer, call, type BookingServer } from "@/lib/booking-db"
import { getStripe } from "@/lib/stripe"
import { expertPart } from "@/lib/payouts"
import { sweepGlobalPayouts, type GlobalDue, type PayoutBatch } from "@/lib/payouts-global"
import { firstName } from "@/lib/format"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { BRAND } from "@/lib/brand"

/**
 * Server only: making bookings and moving the money that belongs to them.
 *
 * The database decides who may do what and what must happen to the money
 * (see supabase/migrations, "paid sessions"). This file does the Stripe side:
 * it asks the database for the step, carries it out at Stripe, then tells the
 * database it is done. Every Stripe step first looks at the payment's current
 * state, so doing the same thing twice changes nothing.
 */

export { BookingError, bookingServer, type BookingErrorReason, type BookingServer } from "@/lib/booking-db"

export type BookingAction = "approve" | "decline" | "cancel" | "complete"
export const BOOKING_ACTIONS: readonly BookingAction[] = ["approve", "decline", "cancel", "complete"]

/** The status a booking ends up in after each action. */
export const STATUS_AFTER: Record<BookingAction, string> = {
  approve: "approved",
  decline: "declined",
  cancel: "cancelled",
  complete: "completed",
}

export interface NewBooking {
  expertId: string
  slotId: string
  title: string
  description: string | null
}

export interface Person {
  id: string
  email?: string | null
  name?: string | null
}

interface CreatedBooking {
  id: string
  paid: boolean
  /** A newcomer's first booking, at the expert's trial price. */
  trial: boolean
  price_cents: number
  /** What the client pays on top of the price. */
  service_fee_cents: number
  minutes: number
}

/** How long a client has to finish paying before the slot is offered to others. Stripe's minimum is 30 minutes. */
const CHECKOUT_MINUTES = 31

/**
 * Make a booking request. When the expert takes payment, this also opens a
 * Stripe Checkout that holds the price on the client's card; the request
 * reaches the expert once the hold is in place.
 *
 * `userDb` is the signed-in client's own database client.
 */
export async function createBooking(
  server: BookingServer,
  userDb: SupabaseClient,
  user: Person,
  input: NewBooking,
  origin: string,
): Promise<{ id: string; checkoutUrl: string | null }> {
  const created = await call<CreatedBooking>(server, "booking_create", {
    p_user_id: user.id,
    p_expert_id: input.expertId,
    p_slot_id: input.slotId,
    p_title: input.title,
    p_description: input.description,
  })
  if (!created.paid) return { id: created.id, checkoutUrl: null }

  const stripe = getStripe()
  let sessionId: string | null = null
  try {
    if (!stripe) throw new BookingError("payment-unavailable")

    const customer = await ensureCustomer(stripe, userDb, user)
    const { data: expert } = await userDb
      .from("expert_profiles")
      .select("field, users!inner(full_name)")
      .eq("id", input.expertId)
      .single()
    const expertUser = expert?.users as { full_name?: string } | { full_name?: string }[] | undefined
    const words = fieldWords((expert as { field?: string } | null)?.field)
    const expertName =
      (Array.isArray(expertUser) ? expertUser[0]?.full_name : expertUser?.full_name) ?? `your ${words.pro}`
    const meeting = created.trial ? `trial ${words.meeting}` : words.meeting

    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: created.price_cents,
              product_data: {
                name: `${capitalise(meeting)} with ${expertName}`,
                description: `${created.minutes}-minute video ${meeting} on ${BRAND.name}`,
              },
            },
          },
          ...(created.service_fee_cents > 0
            ? [
                {
                  quantity: 1,
                  price_data: {
                    currency: "usd",
                    unit_amount: created.service_fee_cents,
                    product_data: {
                      name: "Service fee",
                      description: `Covers the card payment. Refunded with the ${words.meeting}.`,
                    },
                  },
                },
              ]
            : []),
        ],
        payment_intent_data: {
          // Hold the amount now; it is charged only when the expert confirms.
          capture_method: "manual",
          // Ties the later transfer to the expert to this payment.
          transfer_group: `booking_${created.id}`,
          description: `${BRAND.name} session ${created.id}`,
          metadata: { booking_id: created.id },
        },
        ...customerParam(customer),
        // For tracing in the Stripe Dashboard. The booking is found by the session id we store.
        client_reference_id: created.id,
        metadata: { booking_id: created.id },
        submit_type: "book",
        custom_text: {
          submit: {
            message: `Your card is held now. You are charged only if ${firstName(expertName) || "the expert"} confirms.`,
          },
        },
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
        success_url: `${origin}/api/bookings/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/api/bookings/return?cancelled=${created.id}&expert=${input.expertId}`,
        integration_identifier: "wisely_session_hold_pdxwqnrb",
      },
      { idempotencyKey: `booking-checkout-${created.id}` },
    )
    sessionId = session.id
    if (!session.url) throw new Error("Stripe returned no checkout URL")

    await call(server, "booking_attach_checkout", { p_id: created.id, p_session_id: session.id })
    return { id: created.id, checkoutUrl: session.url }
  } catch (error) {
    // Nothing is held yet. Close the checkout and free the slot, whatever went wrong.
    console.error("[bookings] could not open checkout for", created.id, error)
    await Promise.allSettled([
      sessionId && stripe ? stripe.checkout.sessions.expire(sessionId) : Promise.resolve(),
      call(server, "booking_give_up", { p_id: created.id, p_session_id: null }),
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

/**
 * A checkout finished: if the card is held, hand the request to the expert.
 * Called by the Stripe webhook and when the client lands back on the site;
 * both may run, in either order.
 *
 * "unknown" means the checkout belongs to something else on this Stripe
 * account, and is left alone.
 */
export async function confirmHold(stripe: Stripe, server: BookingServer, sessionId: string): Promise<HoldOutcome> {
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] })
  if (session.mode !== "payment" || session.status !== "complete") return "not-paid"

  const intent = session.payment_intent
  // With a hold, a finished checkout leaves the payment waiting to be captured.
  if (!intent || typeof intent === "string" || intent.status !== "requires_capture") return "not-paid"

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
  return outcome
}

/** A checkout expired unpaid: free its slot. Does nothing for checkouts that are not bookings. */
export async function abandonCheckout(server: BookingServer, sessionId: string): Promise<void> {
  await call(server, "booking_give_up", { p_id: null, p_session_id: sessionId })
}

interface Plan {
  step: "none" | "capture" | "release" | "refund" | "keep"
  payment_intent: string | null
  checkout_session: string | null
  payment_status: string
  price_cents: number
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

  if (plan.step === "capture" || plan.step === "release" || plan.step === "refund") {
    const stripe = getStripe()
    if (!stripe) throw new BookingError("payment-unavailable")

    if (plan.step === "capture") {
      if (!plan.payment_intent) throw new BookingError("failed")
      const intent = await stripe.paymentIntents.retrieve(plan.payment_intent)
      if (intent.status !== "succeeded") {
        if (intent.status !== "requires_capture") {
          // The bank or Stripe dropped the hold; the request cannot be confirmed any more.
          await call(server, "booking_give_up", { p_id: bookingId, p_session_id: null })
          throw new BookingError("hold-lost")
        }
        await stripe.paymentIntents.capture(intent.id, {}, { idempotencyKey: `booking-capture-${bookingId}` })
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
      const refunded = charge && typeof charge !== "string" ? charge.refunded : false
      if (!refunded) {
        await stripe.refunds.create(
          { payment_intent: intent.id },
          { idempotencyKey: `booking-refund-${bookingId}` },
        )
      }
    }
  }

  await call(server, "booking_apply", {
    p_id: bookingId,
    p_actor_id: actorId,
    p_action: action,
    p_step: plan.step,
  })
  return true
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
  /** Sessions paid through Stripe Connect, each with a transfer of its own. charged_cents: price plus service fee. */
  payouts: {
    id: string
    payment_intent: string
    account: string
    price_cents: number
    charged_cents: number
    expert_cents: number
  }[]
  /** Experts paid to their bank instead, and the payouts to them already under way. */
  global: GlobalDue[]
  batches: PayoutBatch[]
}

export interface SweepResult {
  released: number
  paidOut: number
  failed: number
}

let lastSweep = 0
const SWEEP_EVERY_MS = 5 * 60_000

/**
 * The periodic clean-up: give up requests whose hold or checkout ran out, and
 * pay experts for sessions that ended over an hour ago (by transfer where
 * Stripe Connect reaches, by a weekly bank payout elsewhere). Runs from a daily
 * cron and, at most every few minutes, after booking activity. Safe to run twice.
 */
export async function sweepBookings(force = false): Promise<SweepResult | null> {
  const server = bookingServer()
  const stripe = getStripe()
  if (!server || !stripe) return null
  if (!force && Date.now() - lastSweep < SWEEP_EVERY_MS) return null
  lastSweep = Date.now()

  const due = await call<Due>(server, "bookings_due")
  const result: SweepResult = { released: 0, paidOut: 0, failed: 0 }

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
    } catch (error) {
      console.error("[bookings] could not give up", row.id, error)
      result.failed += 1
    }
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

  // Money that went back to the client, or is being contested, is not paid on.
  if (charge.disputed || charge.amount_refunded > 0) {
    await recordBookingRisk(server, intent.id, charge.disputed ? "charge.dispute.created" : "charge.refunded")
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
