import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { isUuid } from "@/lib/bookings-http"
import { getStripe } from "@/lib/stripe"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** Back to the Stripe page of a request the client has not finished paying for, while it is still open. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = siteOrigin(request)
  const back = NextResponse.redirect(`${origin}/appointments`, 303)
  const { id } = await params
  const stripe = getStripe()
  if (!isUuid(id) || !stripe) return back

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${origin}/login`, 303)

  // Row level security shows a person only their own bookings; this also checks they are the client.
  const { data: booking } = await supabase
    .from("appointments")
    .select("stripe_checkout_session_id, payment_status")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle()
  if (!booking?.stripe_checkout_session_id || booking.payment_status !== "awaiting") return back

  try {
    const session = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id)
    if (session.status === "open" && session.url) return NextResponse.redirect(session.url, 303)
  } catch (error) {
    console.error("[bookings] could not reopen checkout", error)
  }
  return back
}
