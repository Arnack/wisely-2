import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/bookings-server"
import { bookingErrorResponse, isBookingToken, isUuid } from "@/lib/bookings-http"
import { refundPackage } from "@/lib/packages-server"
import { siteOrigin } from "@/lib/site"
import { getStripe } from "@/lib/stripe"

export const runtime = "nodejs"

/**
 * Refund a package's unused lessons: with the package's secret link
 * (`token`), or signed in as the account it belongs to or its expert
 * (`packageId`). Replies with how many lessons and how much went back.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  if (!isBookingToken(body?.token) && !isUuid(body?.packageId)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const server = bookingServer()
  const stripe = getStripe()
  if (!server || !stripe) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  let who: { token: string } | { packageId: string; actorId: string }
  if (isBookingToken(body.token)) {
    who = { token: body.token }
  } else {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "forbidden" }, { status: 403 })
    who = { packageId: body.packageId, actorId: user.id }
  }

  try {
    return NextResponse.json(await refundPackage(stripe, server, who))
  } catch (error) {
    return bookingErrorResponse(error, "could not refund a package")
  }
}
