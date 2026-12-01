import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { dashboardUrl, payoutAccountFor } from "@/lib/payouts-server"
import { getStripe } from "@/lib/stripe"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** A one-time link to the signed-in expert's own Stripe dashboard, or null. */
async function linkForSignedInExpert(origin: string): Promise<string | null> {
  const stripe = getStripe()
  if (!stripe) return null

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  // Row level security returns only the person's own payout account.
  const account = await payoutAccountFor(supabase, user.id)
  if (!account) return null
  return dashboardUrl(stripe, account.stripe_account_id, origin)
}

/** Open the expert's Stripe dashboard, where they see payouts and change bank details. */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  try {
    const url = await linkForSignedInExpert(origin)
    if (!url) return NextResponse.json({ error: "payouts-unavailable" }, { status: 404 })
    return NextResponse.json({ url })
  } catch (error) {
    console.error("[payouts] could not open the dashboard", error)
    return NextResponse.json({ error: "payouts-failed" }, { status: 502 })
  }
}

/** Stripe sends the expert here when a dashboard link is stale: make a fresh one. */
export async function GET(request: Request) {
  const origin = siteOrigin(request)
  try {
    const url = await linkForSignedInExpert(origin)
    if (url) return NextResponse.redirect(url, 303)
  } catch (error) {
    console.error("[payouts] could not refresh the dashboard link", error)
  }
  return NextResponse.redirect(`${origin}/expert/payouts`, 303)
}
