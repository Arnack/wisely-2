import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/booking-db"
import { isBookingToken, isUuid } from "@/lib/bookings-http"
import { submitHomework, type HomeworkAccess } from "@/lib/homework-server"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * A student hands in one try at a homework exercise: by the booking's own
 * link, or signed in as the account that booked. The reply is the marks, and
 * the right answers only once nothing is left to try.
 */
export async function POST(request: Request) {
  const origin = siteOrigin(request)
  const from = request.headers.get("origin")
  if (from && from !== origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }
  const server = bookingServer()
  if (!server) return NextResponse.json({ error: "failed" }, { status: 503 })

  const body = await request.json().catch(() => null)
  if (!isUuid(body?.homeworkId)) return NextResponse.json({ error: "invalid" }, { status: 400 })

  let access: HomeworkAccess
  if (isBookingToken(body?.token)) {
    access = { token: body.token }
  } else if (isUuid(body?.appointmentId)) {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: "forbidden" }, { status: 401 })
    access = { appointmentId: body.appointmentId, userId: user.id }
  } else {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const result = await submitHomework(server, access, body.homeworkId, body?.answers)
  if (!result.ok) {
    const status = result.reason === "forbidden" ? 403 : result.reason === "done" ? 409 : result.reason === "invalid" ? 400 : 500
    const detail =
      result.reason === "done"
        ? "There are no tries left for this one."
        : result.reason === "invalid"
          ? "Answer something first."
          : result.reason === "forbidden"
            ? "This homework is not open to you."
            : "That didn't go through. Try again in a moment."
    return NextResponse.json({ error: result.reason, detail }, { status })
  }
  return NextResponse.json({ homework: result.homework })
}
