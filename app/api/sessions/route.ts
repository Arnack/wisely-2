import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/bookings-server"
import { bookingErrorResponse, isUuid } from "@/lib/bookings-http"
import { emailConfigured, notifyBooking } from "@/lib/email"
import { safeCallUrl } from "@/lib/scheduling"
import { addSessions, readStarts } from "@/lib/sessions-server"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

/**
 * An expert adds sessions to their own schedule: one, or a weekly series, for a
 * client they have or a new one. Replies with what was added, each with the
 * client's own link to it, and what was left out and why.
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
  const starts = readStarts(body?.starts)
  const clientId = isUuid(body?.clientId) ? body.clientId : null
  const serviceId = isUuid(body?.serviceId) ? body.serviceId : null
  const name = text(body?.name, 120)
  const title = text(body?.title, 120)
  const minutes = Number.isInteger(body?.minutes) ? (body.minutes as number) : null
  const price = body?.priceCents === null || body?.priceCents === undefined ? null : Number(body.priceCents)
  const rawLink = text(body?.callUrl, 500)
  const callUrl = rawLink ? safeCallUrl(rawLink) : null

  if (!starts || (!clientId && !name) || (!serviceId && (!title || !minutes))) {
    return NextResponse.json({ error: "invalid", detail: "Say who it is for, what it is and when." }, { status: 400 })
  }
  if (price !== null && (!Number.isInteger(price) || price < 0 || price > 100_000)) {
    return NextResponse.json({ error: "invalid", detail: "A price is between nothing and $1,000." }, { status: 400 })
  }
  if (rawLink && !callUrl) {
    return NextResponse.json({ error: "invalid", detail: "A call link starts with https://" }, { status: 400 })
  }

  const server = bookingServer()
  if (!server) {
    return NextResponse.json({ error: "payment-unavailable" }, { status: 503 })
  }

  try {
    const result = await addSessions(server, user.id, {
      clientId,
      name: name || null,
      email: text(body?.email, 254) || null,
      contact: text(body?.contact, 120) || null,
      serviceId,
      title: title || null,
      minutes,
      starts,
      priceCents: price,
      callUrl,
      note: text(body?.note, 2000) || null,
    })

    const first = result.added[0]
    const emailed = Boolean(body?.emailLink) && emailConfigured() && Boolean(first)
    if (emailed && first) {
      const more = result.added.length - 1
      after(() =>
        notifyBooking(
          server,
          first.id,
          "added",
          more > 0 ? `This is the first of ${more + 1}, at the same time each week. Each has a link of its own; ask for them if you need one.` : undefined,
        ),
      )
    }

    return NextResponse.json({
      clientId: result.client_id,
      minutes: result.minutes,
      // The expert may pass the client's link on: nothing here was paid by card, so the link moves no money.
      added: result.added.map((one) => ({ id: one.id, startsAt: one.starts_at, link: `${origin}/b/${one.token}` })),
      skipped: result.skipped.map((one) => ({ startsAt: one.starts_at, reason: one.reason })),
      emailed,
    })
  } catch (error) {
    return bookingErrorResponse(error, "could not add sessions")
  }
}
