import { NextResponse } from "next/server"
import { sweepBookings } from "@/lib/bookings-server"

export const runtime = "nodejs"
// Bank payouts wait a few seconds for money to arrive in the account they are paid from.
export const maxDuration = 60

/**
 * The scheduled clean-up: releases holds nobody answered and pays experts for
 * sessions that have ended. Vercel Cron calls it once a day (see vercel.json)
 * with "Authorization: Bearer $CRON_SECRET"; booking activity also triggers
 * the same work in between.
 *
 * It only ever does what is already due, so calling it twice is harmless, but
 * outside development it still refuses callers without the secret.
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

  try {
    const result = await sweepBookings(true)
    if (!result) return NextResponse.json({ error: "payments-unavailable" }, { status: 503 })
    return NextResponse.json(result)
  } catch (error) {
    console.error("[bookings] sweep failed", error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
