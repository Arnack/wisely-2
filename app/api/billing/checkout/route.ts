import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { getStripe, stripeLivemode } from "@/lib/stripe"
import { ENTITLED_STATUSES, planForRole } from "@/lib/billing"
import { billingConfigured, customerParam, ensureCustomer, findPrice } from "@/lib/billing-server"
import { checkoutLocale, requestLocale } from "@/lib/i18n"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** Starts a Stripe Checkout for the Pro plan that fits the signed-in person's role. */
export async function POST(request: Request) {
  const origin = siteOrigin(request)

  // Only our own pages may start a checkout for the signed-in person.
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const stripe = getStripe()
  if (!stripe || !billingConfigured()) {
    return NextResponse.json({ error: "billing-unavailable" }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "signed-out" }, { status: 401 })
  }

  const { data: profile } = await supabase.from("users").select("role, full_name").eq("id", user.id).single()
  const plan = planForRole(profile?.role)

  try {
    // Row level security limits this to the person's own subscriptions.
    const { data: current, error: currentError } = await supabase
      .from("subscriptions")
      .select("stripe_subscription_id")
      .eq("livemode", stripeLivemode())
      .eq("plan", plan)
      .in("status", ENTITLED_STATUSES)
      .limit(1)
    if (currentError) throw currentError
    if (current && current.length > 0) {
      return NextResponse.json({ error: "already-subscribed" }, { status: 409 })
    }

    const price = await findPrice(stripe, plan)
    if (!price) {
      return NextResponse.json({ error: "billing-unavailable" }, { status: 503 })
    }

    const customer = await ensureCustomer(stripe, supabase, {
      id: user.id,
      email: user.email,
      name: profile?.full_name,
    })

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: price.id, quantity: 1 }],
      ...customerParam(customer),
      // For tracing in the Stripe Dashboard; ownership comes from the customer.
      client_reference_id: user.id,
      success_url: `${origin}/billing?checkout=success`,
      cancel_url: `${origin}/billing`,
      integration_identifier: "wisely_pro_subscription_kqzvhmtw",
      locale: checkoutLocale(requestLocale(request.headers)),
    })

    if (!session.url) throw new Error("Stripe returned no checkout URL")
    return NextResponse.json({ url: session.url })
  } catch (error) {
    console.error("[billing] could not start checkout", error)
    return NextResponse.json({ error: "billing-failed" }, { status: 502 })
  }
}
