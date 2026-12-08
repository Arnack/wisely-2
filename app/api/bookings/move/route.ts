import { after, NextResponse } from "next/server"
import { bookingServer, moveBooking } from "@/lib/bookings-server"
import { bookingErrorResponse, isBookingToken, isUuid } from "@/lib/bookings-http"
import { notifyBooking } from "@/lib/email"
import { siteOrigin } from "@/lib/site"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"

/**
 * Move a booking to another time. By its secret link (`token`): whoever holds
 * it is its client. By its id (`id`): as the person signed in, its client by
 * account or its expert. The database decides which times each may pick.
 */
export async function POST(request: Request) {
  const from = request.headers.get("origin")
  if (from && from !== siteOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const start = typeof body?.start === "string" && !Number.isNaN(Date.parse(body.start)) ? new Date(body.start).toISOString() : null
  const byLink = isBookingToken(body?.token)
  if (!start || (!byLink && !isUuid(body?.id))) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  let actorId: string | null = null
  if (!byLink) {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "signed-out" }, { status: 401 })
    actorId = user.id
  }

  try {
    const moved = await moveBooking(server, actorId ? { bookingId: body.id, actorId } : { token: body.token }, start)
    after(() => notifyBooking(server, moved.id, "moved"))
    // Never the booking's link: it is the client's, and the expert may be the one asking.
    return NextResponse.json({ scheduledAt: moved.scheduled_at, movedFrom: moved.moved_from, role: moved.role })
  } catch (error) {
    return bookingErrorResponse(error, "could not move a booking")
  }
}
