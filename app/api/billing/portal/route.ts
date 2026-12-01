import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { getStripe } from "@/lib/stripe"
import { billingConfigured, customerForUser, customerParam, wiselyPortalConfiguration } from "@/lib/billing-server"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** Opens Stripe's customer portal: change the card, see invoices, cancel. */
export async function POST(request: Request) {
  const origin = siteOrigin(request)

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

  try {
    const customer = await customerForUser(supabase, user.id)
    if (!customer) {
      return NextResponse.json({ error: "no-subscription" }, { status: 404 })
    }

    const configuration = await wiselyPortalConfiguration(stripe)
    const session = await stripe.billingPortal.sessions.create({
      ...customerParam(customer),
      ...(configuration ? { configuration } : {}),
      return_url: `${origin}/billing`,
    })

    return NextResponse.json({ url: session.url })
  } catch (error) {
    console.error("[billing] could not open the portal", error)
    return NextResponse.json({ error: "billing-failed" }, { status: 502 })
  }
}
