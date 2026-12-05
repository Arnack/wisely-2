import { getTranslations } from "next-intl/server"
import { bookingByToken, bookingServer } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { bookingIcs, calendarWords } from "@/lib/ics"
import { publicOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** The booking as a calendar file, for whoever holds its link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const server = bookingServer()
  if (!server || !isBookingToken(token)) return new Response("Not found", { status: 404 })

  const view = await bookingByToken(server, token).catch(() => null)
  if (!view) return new Response("Not found", { status: 404 })

  // The event is worded in the language of whoever downloads it.
  const [guest, common] = await Promise.all([getTranslations("guest"), getTranslations("common")])
  const url = `${publicOrigin()}/b/${token}`
  return new Response(bookingIcs(view, url, calendarWords(guest, common, view, url)), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="booking.ics"',
      "Cache-Control": "private, no-store",
    },
  })
}
