import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/bookings-server"
import { bookingErrorResponse } from "@/lib/bookings-http"
import { checkSessionTimes, readStarts } from "@/lib/sessions-server"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/** For the add-a-session form: which of the times it has in mind could be taken, before anything is added. */
export async function POST(request: Request) {
  const from = request.headers.get("origin")
  if (from && from !== siteOrigin(request)) {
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
  const starts = readStarts(body?.starts)
  const minutes = Number.isInteger(body?.minutes) ? (body.minutes as number) : null
  if (!starts || !minutes) {
    return NextResponse.json({ error: "invalid" }, { status: 400 })
  }

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  try {
    const times = await checkSessionTimes(server, user.id, starts, minutes)
    return NextResponse.json({ times: times.map((one) => ({ startsAt: one.starts_at, state: one.state })) })
  } catch (error) {
    return bookingErrorResponse(error, "could not check session times")
  }
}
