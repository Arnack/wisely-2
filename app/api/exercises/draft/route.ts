import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { DRAFT_COUNTS, DRAFT_LEVELS, DRAFT_LIMITS, draftExercise, draftsConfigured } from "@/lib/ai-drafts"
import { bookingServer } from "@/lib/booking-db"
import { isKind } from "@/lib/exercises"
import { siteOrigin } from "@/lib/site"

export const runtime = "nodejs"
// Two tries at the model, twenty seconds each at most, and the database around them.
export const maxDuration = 60

/**
 * A first draft of an exercise for the builder, written by an outside model.
 * For an expert on Pro, a hundred times a month: the database keeps the count,
 * and a draft that comes to nothing is given back.
 *
 * It answers with lines for the builder's text box. Nothing is saved here.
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

  const server = bookingServer()
  if (!draftsConfigured() || !server) {
    return NextResponse.json({ error: "not-configured", detail: "Drafting is not set up on this site yet." }, { status: 503 })
  }

  const body = await request.json().catch(() => null)
  const text = (value: unknown, max: number) => (typeof value === "string" && value.trim().length <= max ? value.trim() : null)
  const kind = isKind(body?.kind) ? body.kind : null
  const topic = text(body?.topic, DRAFT_LIMITS.topic)
  const language = text(body?.language, DRAFT_LIMITS.language)
  const material = text(body?.text ?? "", DRAFT_LIMITS.text)
  const level = (DRAFT_LEVELS as readonly string[]).includes(body?.level) ? (body.level as string) : null
  const count = (DRAFT_COUNTS as readonly number[]).includes(body?.count) ? (body.count as number) : null
  if (!kind || !topic || !language || material === null || !level || !count) {
    return NextResponse.json({ error: "topic", detail: "Say what the exercise is about." }, { status: 400 })
  }

  // One of the month's drafts is taken first, so that asking twice at once cannot go past the cap.
  const claim = await server.db.rpc("exercise_draft_claim", { p_secret: server.secret, p_user_id: user.id })
  if (claim.error) {
    const code = claim.error.code
    if (code === "PRO01") return NextResponse.json({ error: "pro", detail: "Exercises are part of Pro." }, { status: 402 })
    // The browser words these itself in other languages: "limit-month" is the month's allowance, "limit-pace" is asking again too soon.
    if (code === "LIM01" || code === "LIM02")
      return NextResponse.json({ error: code === "LIM01" ? "limit-month" : "limit-pace", detail: claim.error.message }, { status: 429 })
    if (code === "42501") return NextResponse.json({ error: "forbidden" }, { status: 403 })
    console.error("[drafts] could not take a draft", code)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
  const left = typeof claim.data === "number" ? claim.data : null

  const draft = await draftExercise({ kind, topic, level, language, count, text: material, sequence: body?.sequence === true })
  if (!draft) {
    // Nothing came of it: it does not count.
    const back = await server.db.rpc("exercise_draft_release", { p_secret: server.secret, p_user_id: user.id })
    if (back.error) console.error("[drafts] could not give a draft back", back.error.code)
    return NextResponse.json({ error: "no-draft", detail: "No draft came back this time. Try again, or put the topic another way." }, { status: 502 })
  }

  return NextResponse.json({ draft, left })
}
