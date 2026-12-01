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

export const runtime = "nodejs"

/**
 * Stripe calls this for everything that happens to a subscription: the first
 * payment, renewals, failed payments, cancellations, refunds and disputes.
 * It is the only place a plan is granted or removed.
 *
 * Point a Stripe webhook endpoint at /api/stripe/webhook with these events:
 *   checkout.session.completed, checkout.session.async_payment_succeeded,
 *   customer.subscription.created, customer.subscription.updated,
 *   customer.subscription.deleted, customer.subscription.paused,
 *   customer.subscription.resumed, invoice.paid, invoice.payment_failed,
 *   charge.refunded, charge.dispute.created, radar.early_fraud_warning.created
 *
 * The Stripe account is shared with another product. Anything that is not a
 * Wisely subscription of a customer we created is acknowledged and left alone.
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

async function handle(stripe: Stripe, db: SupabaseClient, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object
      if (session.mode !== "subscription") return
      const subscriptionId = idOf(session.subscription)
      if (subscriptionId) await syncSubscription(stripe, db, subscriptionId)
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

      for (const subscriptionId of await subscriptionsForPaymentIntent(stripe, paymentIntentId)) {
        // Only note the event on subscriptions that are ours.
        if (await syncSubscription(stripe, db, subscriptionId)) {
          await recordRiskEvent(db, subscriptionId, event.type)
        }
      }
      return
    }

    default:
      return
  }
}
