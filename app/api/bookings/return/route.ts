import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer, confirmHold, leaveCheckout } from "@/lib/bookings-server"
import { isUuid } from "@/lib/bookings-http"
import { getStripe } from "@/lib/stripe"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * Where Stripe Checkout sends the client back.
 *
 * After paying (?session_id=…): take note of the hold straight away, so the
 * request is already with the expert when the client sees their bookings. The
 * webhook does the same; whichever comes first wins.
 *
 * After backing out (?cancelled=<booking>&expert=<expert>): drop the unpaid
 * request so the slot is free again, and return to the expert's page.
 */
export async function GET(request: Request) {
  const origin = siteOrigin(request)
  const url = new URL(request.url)
  const sessionId = url.searchParams.get("session_id")
  const cancelled = url.searchParams.get("cancelled")
  const expert = url.searchParams.get("expert")

  const server = bookingServer()
  const stripe = getStripe()

  if (sessionId && /^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    let held = false
    try {
      if (server && stripe) held = (await confirmHold(stripe, server, sessionId)) === "held"
    } catch (error) {
      // The webhook will record it; the page shows the booking as soon as it does.
      console.error("[bookings] could not confirm the hold on return", error)
    }
    return NextResponse.redirect(`${origin}/appointments?booking=${held ? "held" : "processing"}`, 303)
  }

  if (isUuid(cancelled)) {
    try {
      const supabase = await createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (user && server) await leaveCheckout(server, user.id, cancelled)
    } catch (error) {
      // Left alone, the unpaid request expires with its checkout.
      console.error("[bookings] could not drop an unpaid request", error)
    }
    return NextResponse.redirect(`${origin}${isUuid(expert) ? `/experts/${expert}` : "/experts"}`, 303)
  }

  return NextResponse.redirect(`${origin}/appointments`, 303)
}
