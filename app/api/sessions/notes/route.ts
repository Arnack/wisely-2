import { after, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { bookingServer } from "@/lib/bookings-server"
import { isUuid } from "@/lib/bookings-http"
import { emailConfigured, notifyBooking } from "@/lib/email"
import { NOTES_LIMITS, readNotes } from "@/lib/session-notes"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"

/**
 * An expert saves what they wrote up from one of their sessions, and sends it
 * to the client when they say so. The database decides whose session it is.
 *
 * Replies with what is now kept, and whether an email went: sending puts the
 * notes on the client's booking page, and the email is only a pointer to it.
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
  const text = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value : null)
  const notes = text(body?.notes, NOTES_LIMITS.notes)
  const words = text(body?.words, NOTES_LIMITS.words)
  const homework = text(body?.homework, NOTES_LIMITS.homework)
  const send = body?.send === true
  if (!appointmentId || notes === null || words === null || homework === null) {
    return NextResponse.json({ error: "too-long", detail: "That is longer than the notes can hold." }, { status: 400 })
  }

  // Was it sent already? An email goes once, the first time.
  let sentBefore = true
  if (send) {
    const { data: before } = await supabase.from("session_notes").select("shared_at").eq("appointment_id", appointmentId).maybeSingle()
    sentBefore = Boolean(before?.shared_at)
  }

  const { data, error } = await supabase.rpc("session_notes_save", {
    p_appointment_id: appointmentId,
    p_notes: notes,
    p_words: words,
    p_homework: homework,
    p_send: send,
  })
  if (error) {
    if (error.code === "42501") return NextResponse.json({ error: "forbidden" }, { status: 403 })
    if (error.code === "22023") {
      const empty = error.message.includes("nothing to send")
      return NextResponse.json(
        { error: empty ? "empty" : "not-confirmed", detail: empty ? "Write something before sending." : "Notes are for a confirmed session." },
        { status: 400 },
      )
    }
    if (error.code === "23514") {
      return NextResponse.json({ error: "too-long", detail: "That is longer than the notes can hold." }, { status: 400 })
    }
    console.error("[notes] could not save", error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }

  const saved = readNotes(data)
  if (!saved) return NextResponse.json({ error: "failed" }, { status: 500 })

  // The email only points at the booking page. Never a reason for saving to fail.
  const server = bookingServer()
  const emailed = send && !sentBefore && Boolean(saved.sharedAt) && emailConfigured() && Boolean(server)
  if (emailed && server) {
    after(() => notifyBooking(server, appointmentId, "notes").catch((failure) => console.error("[notes] email failed", failure)))
  }

  return NextResponse.json({ ...saved, emailed })
}
