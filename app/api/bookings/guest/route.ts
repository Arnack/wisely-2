import { after, NextResponse } from "next/server"
import { actAsGuest, bookingServer, sweepBookings } from "@/lib/bookings-server"
import { bookingErrorResponse, isBookingToken } from "@/lib/bookings-http"
import { notifyBooking } from "@/lib/email"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

const ACTIONS = ["cancel", "complete"] as const
type GuestAction = (typeof ACTIONS)[number]

/**
 * Cancel a booking, or mark a lesson that has started as done, by the
 * booking's own secret link. Whoever holds the link is its client; what
 * happens to the money is decided in the database.
 */
export async function POST(request: Request) {
  const from = request.headers.get("origin")
  if (from && from !== siteOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const action = body?.action as GuestAction
  if (!isBookingToken(body?.token) || !ACTIONS.includes(action)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  try {
    const id = await actAsGuest(server, body.token, action)
    after(async () => {
      if (id && action === "cancel") await notifyBooking(server, id, "cancelled")
      await sweepBookings().catch((error) => console.error("[bookings] sweep failed", error))
    })
    return NextResponse.json({ status: action === "cancel" ? "cancelled" : "completed" })
  } catch (error) {
    return bookingErrorResponse(error, `could not ${action} a booking by its link`)
  }
}
