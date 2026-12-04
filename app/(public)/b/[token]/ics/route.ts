import { bookingByToken, bookingServer } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { bookingIcs } from "@/lib/ics"
import { publicOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** The booking as a calendar file, for whoever holds its link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const server = bookingServer()
  if (!server || !isBookingToken(token)) return new Response("Not found", { status: 404 })

  const view = await bookingByToken(server, token).catch(() => null)
  if (!view) return new Response("Not found", { status: 404 })

  return new Response(bookingIcs(view, `${publicOrigin()}/b/${token}`), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="booking.ics"',
      "Cache-Control": "private, no-store",
    },
  })
}
