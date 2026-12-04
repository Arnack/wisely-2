import { NextResponse } from "next/server"
import { call } from "@/lib/booking-db"
import { bookingServer } from "@/lib/bookings-server"
import { emailConfigured, notifyBooking } from "@/lib/email"
import { REMINDERS_ON } from "@/lib/reminders"

export const runtime = "nodejs"
export const maxDuration = 60

/**
 * Sends the reminders that are due: a day before and an hour before each
 * confirmed session. Meant to be called every ten minutes or so, with
 * "Authorization: Bearer $CRON_SECRET" like the daily sweep.
 *
 * The database hands each reminder out once, so calling this twice, or late,
 * never sends one twice. While reminders are switched off, or the site cannot
 * send email, nothing is claimed: those reminders are still due when it can.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (secret) {
    if (request.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "forbidden" }, { status: 401 })
    }
  } else if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "not-configured" }, { status: 503 })
  }

  if (!REMINDERS_ON) return NextResponse.json({ sent: 0, off: "switched-off" })
  if (!emailConfigured()) return NextResponse.json({ sent: 0, off: "no-email" })
  const server = bookingServer()
  if (!server) return NextResponse.json({ sent: 0, off: "no-server-secret" })

  try {
    const due = await call<{ id: string; kind: "day" | "hour" }[]>(server, "reminders_claim", {})
    // One at a time: a slow mail provider must not turn into a burst.
    for (const reminder of due ?? []) {
      await notifyBooking(server, reminder.id, reminder.kind === "day" ? "reminder-day" : "reminder-hour").catch((error) =>
        console.error("[reminders] could not send", reminder.id, reminder.kind, error),
      )
    }
    return NextResponse.json({ sent: (due ?? []).length })
  } catch (error) {
    console.error("[reminders] failed", error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
