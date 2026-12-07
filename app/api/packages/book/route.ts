import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer, sweepBookings } from "@/lib/bookings-server"
import { bookingErrorResponse, isBookingToken, isUuid } from "@/lib/bookings-http"
import { notifyBooking, rememberClientLocale } from "@/lib/email"
import { requestLocale } from "@/lib/i18n"
import { bookFromPackage } from "@/lib/packages-server"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * Book the next lesson from a package: with the package's secret link
 * (`token`), or signed in as the account it belongs to (`packageId`). Nothing
 * is charged. Replies with the booking, the secret part of its own link, and
 * the lessons left.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const start = typeof body?.start === "string" ? new Date(body.start) : null
  if (!start || Number.isNaN(start.getTime()) || (!isBookingToken(body?.token) && !isUuid(body?.packageId))) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 2000) || null : null

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  let who: { token: string } | { packageId: string; userId: string }
  if (isBookingToken(body.token)) {
    who = { token: body.token }
  } else {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "forbidden" }, { status: 403 })
    who = { packageId: body.packageId, userId: user.id }
  }

  const locale = requestLocale(request.headers)
  try {
    const made = await bookFromPackage(server, who, start.toISOString(), note)
    after(async () => {
      await rememberClientLocale(server, { id: made.id }, locale)
      await notifyBooking(server, made.id, made.status === "approved" ? "confirmed" : "requested")
      await sweepBookings().catch((error) => console.error("[bookings] sweep failed", error))
    })
    return NextResponse.json(made)
  } catch (error) {
    return bookingErrorResponse(error, "could not book from a package")
  }
}
