import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer, requestBooking, sweepBookings, type Person } from "@/lib/bookings-server"
import { bookingErrorResponse, isUuid } from "@/lib/bookings-http"
import { notifyBooking, rememberClientLocale } from "@/lib/email"
import { requestLocale } from "@/lib/i18n"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

/**
 * Book a lesson type at one of its open times, signed in or as a guest, or buy
 * a package of its lessons with this time as the first (`lessons`). Replies
 * with the booking, the secret part of its own link (and the package's), and,
 * when it is paid by card, the Stripe page to pay on.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)

  // Only our own pages may book.
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  // A field no person sees or fills in; scripts that fill in everything do.
  if (text(body?.website, 200)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const start = typeof body?.start === "string" ? new Date(body.start) : null
  if (!isUuid(body?.expertId) || !isUuid(body?.serviceId) || !start || Number.isNaN(start.getTime())) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  let person: Person | null = null
  if (user) {
    const { data: profile } = await supabase.from("users").select("full_name").eq("id", user.id).single()
    person = { id: user.id, email: user.email, name: profile?.full_name }
  }

  // A package of lessons, bought with this first one: one of the sizes the lesson type offers (the database checks which).
  const lessons = body.lessons == null ? null : Number(body.lessons)
  if (lessons !== null && (!Number.isInteger(lessons) || lessons < 2 || lessons > 20)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const name = text(body.name, 120)
  const email = text(body.email, 254)
  if (!person && (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
    return NextResponse.json({ error: "invalid", detail: "Your name and email address are needed." }, { status: 400 })
  }

  // The language the booking is made in: Stripe's page shows it, and the emails about it are written in it.
  const locale = requestLocale(request.headers)

  try {
    const booking = await requestBooking(
      server,
      person,
      person ? supabase : null,
      {
        expertId: body.expertId,
        serviceId: body.serviceId,
        start: start.toISOString(),
        name: name || null,
        email: email || null,
        contact: text(body.contact, 120) || null,
        note: text(body.note, 2000) || null,
        lessons,
      },
      origin,
      locale,
    )

    after(async () => {
      // Noted first: the emails below are written in it.
      await rememberClientLocale(server, { id: booking.id }, locale)
      // A booking paid by card is announced once the card is held; the rest are settled now.
      if (!booking.checkoutUrl) {
        await notifyBooking(server, booking.id, booking.status === "approved" ? "confirmed" : "requested")
      }
      // Tidy up lapsed holds and pay experts, without making this person wait.
      await sweepBookings().catch((error) => console.error("[bookings] sweep failed", error))
    })

    return NextResponse.json(booking)
  } catch (error) {
    return bookingErrorResponse(error, "could not make a booking")
  }
}
