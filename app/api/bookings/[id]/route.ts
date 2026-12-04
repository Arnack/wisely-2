import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import {
  BOOKING_ACTIONS,
  STATUS_AFTER,
  actOnBooking,
  bookingServer,
  sweepBookings,
  type BookingAction,
} from "@/lib/bookings-server"
import { bookingErrorResponse, isUuid } from "@/lib/bookings-http"
import { notifyBooking, type BookingEvent } from "@/lib/email"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** What the other person is told after each action. Marking a lesson as done needs no email. */
const NOTICE: Partial<Record<BookingAction, BookingEvent>> = {
  approve: "approved",
  decline: "declined",
  cancel: "cancelled",
}

/**
 * Approve, decline, cancel or complete a booking. Who may do which, and what
 * happens to the money, is decided in the database.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const from = request.headers.get("origin")
  if (from && from !== siteOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const { id } = await params
  const body = await request.json().catch(() => null)
  const action = body?.action as BookingAction
  if (!isUuid(id) || !BOOKING_ACTIONS.includes(action)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "signed-out" }, { status: 401 })
  }

  try {
    const server = bookingServer()

    if (!server) {
      // No server secret here: change the status as the signed-in person. The
      // database checks the move, and refuses it for a booking with money on it.
      const { data, error } = await supabase
        .from("appointments")
        .update({ status: STATUS_AFTER[action], updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("id")
      if (error || !data || data.length === 0) {
        return NextResponse.json({ error: "forbidden" }, { status: 403 })
      }
      return NextResponse.json({ status: STATUS_AFTER[action] })
    }

    await actOnBooking(server, user.id, id, action)
    after(async () => {
      const event = NOTICE[action]
      if (event) await notifyBooking(server, id, event)
      await sweepBookings().catch((error) => console.error("[bookings] sweep failed", error))
    })
    return NextResponse.json({ status: STATUS_AFTER[action] })
  } catch (error) {
    return bookingErrorResponse(error, `could not ${action} booking ${id}`)
  }
}
