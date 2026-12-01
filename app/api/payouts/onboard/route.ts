import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { billingConfigured } from "@/lib/billing-server"
import { bookingServer } from "@/lib/bookings-server"
import { ensurePayoutAccount, onboardingUrl, payoutAccountFor, payoutCountries } from "@/lib/payouts-server"
import { getStripe } from "@/lib/stripe"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

async function signedInExpert() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { supabase, user: null, profile: null }
  const { data: profile } = await supabase.from("users").select("role, full_name").eq("id", user.id).single()
  return { supabase, user, profile: profile?.role === "expert" ? profile : null }
}

/**
 * Start, or carry on, setting up payouts: replies with a one-time link to
 * Stripe's pages. The first call creates the expert's Stripe account in the
 * country they chose.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const stripe = getStripe()
  const server = bookingServer()
  if (!stripe || !server || !billingConfigured()) {
    return NextResponse.json({ error: "payouts-unavailable" }, { status: 503 })
  }

  const { supabase, user, profile } = await signedInExpert()
  if (!user) return NextResponse.json({ error: "signed-out" }, { status: 401 })
  if (!profile) return NextResponse.json({ error: "forbidden" }, { status: 403 })

  try {
    let account = await payoutAccountFor(supabase, user.id)
    if (!account) {
      const body = await request.json().catch(() => null)
      // The country decides how the expert is paid, so it must be one offered here.
      const country = (await payoutCountries(supabase)).find((option) => option.code === body?.country)
      if (!country) {
        return NextResponse.json({ error: "country-unsupported" }, { status: 400 })
      }
      account = await ensurePayoutAccount(
        stripe,
        server,
        supabase,
        { id: user.id, email: user.email, name: profile.full_name },
        country,
      )
    }
    return NextResponse.json({ url: await onboardingUrl(stripe, account.stripe_account_id, origin) })
  } catch (error) {
    console.error("[payouts] could not start onboarding", error)
    return NextResponse.json({ error: "payouts-failed" }, { status: 502 })
  }
}

/**
 * Stripe sends the expert here when an onboarding link is stale or was already
 * used. Make a fresh one for the signed-in expert and send them on.
 */
export async function GET(request: Request) {
  const origin = siteOrigin(request)
  const back = NextResponse.redirect(`${origin}/expert/payouts`, 303)

  const stripe = getStripe()
  if (!stripe || !billingConfigured()) return back

  const { supabase, user, profile } = await signedInExpert()
  if (!user) return NextResponse.redirect(`${origin}/login`, 303)
  if (!profile) return back

  try {
    const account = await payoutAccountFor(supabase, user.id)
    if (!account) return back
    return NextResponse.redirect(await onboardingUrl(stripe, account.stripe_account_id, origin), 303)
  } catch (error) {
    console.error("[payouts] could not refresh the onboarding link", error)
    return back
  }
}
