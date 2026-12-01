import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer, createBooking, sweepBookings } from "@/lib/bookings-server"
import { bookingErrorResponse, isUuid } from "@/lib/bookings-http"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * Request a booking. Replies with the booking id and, when the expert takes
 * payment, the Stripe page where the client's card is held.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)

  // Only our own pages may book for the signed-in person.
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "signed-out" }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const title = typeof body?.title === "string" ? body.title.trim() : ""
  const description = typeof body?.description === "string" ? body.description.trim() : ""
  if (!isUuid(body?.expertId) || !isUuid(body?.slotId) || !title || title.length > 200 || description.length > 2000) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  try {
    const server = bookingServer()

    if (!server) {
      // This deployment has no server secret, so book as the signed-in person,
      // the way the browser used to. The database allows that for unpaid bookings
      // only, and takes the time and length from the slot.
      const { data, error } = await supabase
        .from("appointments")
        .insert({
          user_id: user.id,
          expert_id: body.expertId,
          availability_slot_id: body.slotId,
          title,
          description: description || null,
          scheduled_at: new Date().toISOString(),
          duration_minutes: 60,
          status: "pending",
        })
        .select("id")
        .single()

      if (error) {
        const reason = error.code === "23505" ? "slot-taken" : error.code === "42501" ? "payment-unavailable" : "failed"
        if (reason === "failed") console.error("[bookings] direct insert failed", error.code, error.message)
        return NextResponse.json({ error: reason }, { status: reason === "failed" ? 500 : 409 })
      }
      return NextResponse.json({ id: data.id, checkoutUrl: null })
    }

    const { data: profile } = await supabase.from("users").select("full_name").eq("id", user.id).single()
    const booking = await createBooking(
      server,
      supabase,
      { id: user.id, email: user.email, name: profile?.full_name },
      { expertId: body.expertId, slotId: body.slotId, title, description: description || null },
      origin,
    )

    // Tidy up lapsed holds and pay experts, without making this person wait.
    after(() => sweepBookings().catch((error) => console.error("[bookings] sweep failed", error)))

    return NextResponse.json(booking)
  } catch (error) {
    return bookingErrorResponse(error, "could not create a booking")
  }
}
