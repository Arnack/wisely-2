import { after, NextResponse } from "next/server"
import { bookingServer } from "@/lib/booking-db"
import { isBookingToken, isUuid } from "@/lib/bookings-http"
import { notifyMessage } from "@/lib/email"
import { markSeen, readThread, sendMessage, unreadForExpert, type MessageAccess, type SendFailure } from "@/lib/messages-server"
import { siteOrigin } from "@/lib/site"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Messages between an expert and a client.
 *
 * Who is asking is worked out here, from what the request carries:
 *   `token`        a booking's own link: whoever holds it, for that booking only;
 *   `appointment`  a booking made by the signed-in account;
 *   `client`       one of the signed-in expert's clients (`about`: the booking a new message is about).
 * The database then decides what that asker may read and write.
 *
 *   GET            the conversation; without any of the three, the signed-in expert's unread counts
 *   POST           write a message
 *   PUT            the asker has seen what was written to them
 */

const NO_STORE = { "Cache-Control": "private, no-store" }

function refuse(error: string, status: number, detail?: string) {
  return NextResponse.json(detail ? { error, detail } : { error }, { status, headers: NO_STORE })
}

async function signedIn(): Promise<string | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user?.id ?? null
}

/** Null: the request does not say whose conversation. "signed-out": it does, but needs an account and has none. */
async function accessOf(from: { token?: unknown; appointment?: unknown; client?: unknown; about?: unknown }): Promise<MessageAccess | "signed-out" | null> {
  if (isBookingToken(from.token)) return { token: from.token }
  if (isUuid(from.client)) {
    const userId = await signedIn()
    if (!userId) return "signed-out"
    return { clientId: from.client, userId, about: isUuid(from.about) ? from.about : null }
  }
  if (isUuid(from.appointment)) {
    const userId = await signedIn()
    if (!userId) return "signed-out"
    return { appointmentId: from.appointment, userId }
  }
  return null
}

function sameOrigin(request: Request): boolean {
  const from = request.headers.get("origin")
  return !from || from === siteOrigin(request)
}

export async function GET(request: Request) {
  const server = bookingServer()
  if (!server) return refuse("failed", 503)

  const query = new URL(request.url).searchParams
  const access = await accessOf({ token: query.get("token"), appointment: query.get("appointment"), client: query.get("client") })
  if (access === "signed-out") return refuse("forbidden", 401)

  if (access === null) {
    // No conversation named: the badges of an expert's own pages.
    const userId = await signedIn()
    if (!userId) return refuse("forbidden", 401)
    const counts = await unreadForExpert(server, userId)
    return NextResponse.json(counts ?? { unread: 0, byClient: {} }, { headers: NO_STORE })
  }

  const thread = await readThread(server, access)
  if (!thread) return refuse("forbidden", 403)
  return NextResponse.json(thread, { headers: NO_STORE })
}

const STATUS: Record<SendFailure, number> = { forbidden: 403, closed: 409, invalid: 400, limit: 429, failed: 500 }
// In English, for an English reader; the browser words each code itself in other languages.
const DETAIL: Record<SendFailure, string> = {
  forbidden: "This conversation is not open to you.",
  closed: "Messages open once the booking is made.",
  invalid: "A message is 1 to 2,000 characters.",
  limit: "That is a lot of messages at once. Try again in a few minutes.",
  failed: "That didn't go through. Try again in a moment.",
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return refuse("forbidden", 403)
  const server = bookingServer()
  if (!server) return refuse("failed", 503)

  const body = await request.json().catch(() => null)
  const access = await accessOf({ token: body?.token, appointment: body?.appointment, client: body?.client, about: body?.about })
  if (access === "signed-out") return refuse("forbidden", 401)
  if (access === null || typeof body?.body !== "string") return refuse("invalid", 400, DETAIL.invalid)

  const result = await sendMessage(server, access, body.body)
  if (!result.ok) return refuse(result.reason, STATUS[result.reason], DETAIL[result.reason])
  // Once the reply has gone: an email to the other side, when one is due (see notifyMessage). Never holds up the sender.
  const sent = result.message
  after(() => notifyMessage(server, sent.id).catch((error) => console.error("[messages] the email about a message failed", error)))
  return NextResponse.json({ message: sent }, { headers: NO_STORE })
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return refuse("forbidden", 403)
  const server = bookingServer()
  if (!server) return refuse("failed", 503)

  const body = await request.json().catch(() => null)
  const access = await accessOf({ token: body?.token, appointment: body?.appointment, client: body?.client })
  if (access === "signed-out") return refuse("forbidden", 401)
  if (access === null) return refuse("invalid", 400)

  const seen = await markSeen(server, access)
  return NextResponse.json({ seen }, { headers: NO_STORE })
}
