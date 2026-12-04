import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/booking-db"
import { isUuid } from "@/lib/bookings-http"
import { emailConfigured, notifyBooking } from "@/lib/email"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * An expert gives exercises from their library to one of their sessions, as
 * homework. The database decides whose session it is and whether the plan
 * allows it; this route only carries the request and, where emails are sent,
 * tells the client.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "forbidden" }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const appointmentId = isUuid(body?.appointmentId) ? (body.appointmentId as string) : null
  const exerciseIds = Array.isArray(body?.exerciseIds) && body.exerciseIds.length >= 1 && body.exerciseIds.length <= 10 && body.exerciseIds.every(isUuid) ? (body.exerciseIds as string[]) : null
  if (!appointmentId || !exerciseIds) {
    return NextResponse.json({ error: "invalid", detail: "Choose one to ten exercises." }, { status: 400 })
  }

  const { data, error } = await supabase.rpc("homework_assign", { p_appointment_id: appointmentId, p_exercise_ids: exerciseIds })
  if (error) {
    if (error.code === "PRO01") return NextResponse.json({ error: "pro", detail: "Giving exercises as homework is part of Pro." }, { status: 402 })
    if (error.code === "42501") return NextResponse.json({ error: "forbidden" }, { status: 403 })
    if (error.code === "54000" || error.code === "22023") return NextResponse.json({ error: "invalid", detail: error.message }, { status: 400 })
    console.error("[homework] could not be given", error.code)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }

  const added = typeof data === "number" ? data : 0
  // The email only points at the booking page. Never a reason for giving homework to fail.
  const server = bookingServer()
  const emailed = added > 0 && emailConfigured() && Boolean(server)
  if (emailed && server) {
    after(() => notifyBooking(server, appointmentId, "homework").catch((failure) => console.error("[homework] email failed", failure)))
  }

  return NextResponse.json({ added, emailed })
}
