import { NextResponse } from "next/server"
import type Stripe from "stripe"
import type { SupabaseClient } from "@supabase/supabase-js"
import { getStripe, stripeLivemode } from "@/lib/stripe"
import {
  billingConfigured,
  createServerDbClient,
  idOf,
  recordRiskEvent,
  subscriptionsForPaymentIntent,
  syncSubscription,
} from "@/lib/billing-server"
import { abandonCheckout, bookingServer, confirmHold, recordBookingRisk } from "@/lib/bookings-server"
import { recordPackageRefundFailed } from "@/lib/packages-server"
import { refreshPayoutStatus } from "@/lib/payouts-server"

export const runtime = "nodejs"

/**
 * Stripe calls this for everything that happens to a subscription (the first
 * payment, renewals, failed payments, cancellations, refunds and disputes), to
 * a session payment (card held, checkout abandoned, refund, dispute) and to an
 * expert's payout account. It is the only place a plan is granted or removed.
 *
 * Point a Stripe event destination at /api/stripe/webhook with these events:
 *   checkout.session.completed, checkout.session.async_payment_succeeded,
 *   checkout.session.expired,
 *   customer.subscription.created, customer.subscription.updated,
 *   customer.subscription.deleted, customer.subscription.paused,
 *   customer.subscription.resumed, invoice.paid, invoice.payment_failed,
 *   charge.refunded, charge.dispute.created, radar.early_fraud_warning.created,
 *   refund.failed
 *
 * and a second destination, with the "thin" payload, for the expert accounts:
 *   v2.core.account[requirements].updated,
 *   v2.core.account[configuration.recipient].capability_status_updated,
 *   v2.core.account.closed
 * Its signing secret goes in STRIPE_THIN_WEBHOOK_SECRET.
 *
 * The Stripe account is shared with another product. Anything that is not
 * Speak Pick's (a subscription of a customer we created, a checkout or payment of
 * one of our bookings, an account we linked) is acknowledged and left alone.
 */
export async function POST(request: Request) {
  const stripe = getStripe()
  const db = createServerDbClient()
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!stripe || !db || !webhookSecret || !billingConfigured()) {
    return NextResponse.json({ error: "billing-unavailable" }, { status: 503 })
  }

  // The signature covers the exact bytes Stripe sent, so read the body as text.
  const payload = await request.text()
  const signature = request.headers.get("stripe-signature")
  if (!signature) {
    return NextResponse.json({ error: "missing-signature" }, { status: 400 })
  }

  // Account events arrive as thin notifications: a type and an id, no snapshot.
  if (isThinNotification(payload)) {
    let notification: Stripe.V2.Core.EventNotification
    try {
      notification = await stripe.parseEventNotificationAsync(
        payload,
        signature,
        process.env.STRIPE_THIN_WEBHOOK_SECRET ?? webhookSecret,
      )
    } catch {
      return NextResponse.json({ error: "bad-signature" }, { status: 400 })
    }

    if (notification.livemode !== stripeLivemode()) {
      return NextResponse.json({ received: true, ignored: "other-mode" })
    }

    try {
      await handleAccountNotification(stripe, notification)
    } catch (error) {
      console.error("[stripe] could not handle", notification.type, notification.id, error)
      return NextResponse.json({ error: "handler-failed" }, { status: 500 })
    }
    return NextResponse.json({ received: true })
  }

  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret)
  } catch {
    return NextResponse.json({ error: "bad-signature" }, { status: 400 })
  }

  // Development and production share a database; each handles only its own mode.
  if (event.livemode !== stripeLivemode()) {
    return NextResponse.json({ received: true, ignored: "other-mode" })
  }

  try {
    await handle(stripe, db, event)
  } catch (error) {
    // A 500 makes Stripe send the event again later.
    console.error("[stripe] could not handle", event.type, event.id, error)
    return NextResponse.json({ error: "handler-failed" }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}

/** Thin notifications are marked as v2 events; everything else is a classic snapshot event. */
function isThinNotification(payload: string): boolean {
  try {
    return (JSON.parse(payload) as { object?: string }).object === "v2.core.event"
  } catch {
    return false
  }
}

const ACCOUNT_EVENTS = new Set([
  "v2.core.account[requirements].updated",
  "v2.core.account[configuration.recipient].capability_status_updated",
  "v2.core.account.closed",
])

/** Something changed on a connected account: re-read it and record whether it can be paid. */
async function handleAccountNotification(stripe: Stripe, notification: Stripe.V2.Core.EventNotification) {
  if (!ACCOUNT_EVENTS.has(notification.type)) return
  const related = (notification as { related_object?: { id?: unknown } | null }).related_object
  const accountId = typeof related?.id === "string" ? related.id : null
  if (!accountId || !accountId.startsWith("acct_")) return

  const server = bookingServer()
  if (!server) return
  // Only accounts we linked to an expert are recorded; any other is a no-op.
  await refreshPayoutStatus(stripe, server, accountId)
}

async function handle(stripe: Stripe, db: SupabaseClient, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object
      if (session.mode === "payment") {
        // A session payment: the card is held, so the request can go to the expert.
        const server = bookingServer()
        if (server) await confirmHold(stripe, server, session.id)
        return
      }
      if (session.mode !== "subscription") return
      const subscriptionId = idOf(session.subscription)
      if (subscriptionId) await syncSubscription(stripe, db, subscriptionId)
      return
    }

    case "checkout.session.expired": {
      // The client never finished paying: free the slot.
      const session = event.data.object
      const server = bookingServer()
      if (session.mode === "payment" && server) await abandonCheckout(server, session.id)
      return
    }

    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed": {
      await syncSubscription(stripe, db, event.data.object.id)
      return
    }

    case "invoice.paid":
    case "invoice.payment_failed": {
      // Read the invoice afresh: the event may be written in an older API
      // version than this code (the account default), with different fields.
      const invoice = await stripe.invoices.retrieve(event.data.object.id)
      if (invoice.parent?.type !== "subscription_details") return
      const subscriptionId = idOf(invoice.parent.subscription_details?.subscription)
      if (subscriptionId) await syncSubscription(stripe, db, subscriptionId)
      return
    }

    case "charge.refunded":
    case "charge.dispute.created":
    case "radar.early_fraud_warning.created": {
      const object = event.data.object
      let paymentIntentId = idOf(object.payment_intent)
      if (!paymentIntentId && "charge" in object) {
        const chargeId = idOf(object.charge)
        if (chargeId) paymentIntentId = idOf((await stripe.charges.retrieve(chargeId)).payment_intent)
      }
      if (!paymentIntentId) return

      // A session payment: note it on the booking, which also holds back the expert's payout.
      const server = bookingServer()
      if (server && (await recordBookingRisk(server, paymentIntentId, event.type))) return

      for (const subscriptionId of await subscriptionsForPaymentIntent(stripe, paymentIntentId)) {
        // Only note the event on subscriptions that are ours.
        if (await syncSubscription(stripe, db, subscriptionId)) {
          await recordRiskEvent(db, subscriptionId, event.type)
        }
      }
      return
    }

    case "refund.failed": {
      // A refund of a package's unused lessons that the bank sent back (a closed card, say):
      // the money is back on the platform's balance. Noted on the package for a person.
      const paymentIntentId = idOf(event.data.object.payment_intent)
      const server = bookingServer()
      if (paymentIntentId && server && (await recordPackageRefundFailed(server, paymentIntentId))) {
        console.error("[packages] a refund failed after it was made; the money is back with the platform", paymentIntentId)
      }
      return
    }

    default:
      return
  }
}
