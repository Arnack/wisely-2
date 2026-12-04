import type { BookingServer } from "@/lib/booking-db"
import { HOMEWORK_TRIES, isBlank, isKind, isWhole, judge, keyOf, readAnswer, readItems, studentView, unitCount, type Answer, type Item, type Kind, type Mark, type View } from "@/lib/exercises"

/**
 * Server only: homework as the student is allowed to have it.
 *
 * The database hands this file each exercise with its right answers. Nothing
 * here returns them until the student has finished: what leaves is the
 * exercise without its key, the student's own answers, and the marks. Pages
 * and routes use only what is exported here, so there is one place to check.
 */

/** Who is asking: whoever holds the booking's own link, or the account that booked. */
export type HomeworkAccess = { token: string } | { appointmentId: string; userId: string }

/** One exercise of a booking's homework, for the student's page. It holds no right answer until `shown`. */
export interface StudentHomework {
  id: string
  kind: Kind
  title: string
  instruction: string
  passage: string
  link: string
  view: View
  /** The last try's answers and marks, or empty before the first. */
  answers: (Answer | null)[]
  marks: (Mark | null)[]
  tries: number
  /** Of the last try. */
  score: number
  total: number
  /** Nothing more to do: all right, or every try used. */
  done: boolean
  /** The right answers, once done. */
  shown: Answer[] | null
}

interface Stored {
  id: string
  kind: Kind
  title: string
  instruction: string
  passage: string
  link: string
  items: Item[]
  attempts: { n: number; answers: (Answer | null)[]; marks: (Mark | null)[]; score: number; total: number }[]
}

const args = (access: HomeworkAccess) =>
  "token" in access
    ? { p_token: access.token, p_appointment_id: null, p_user_id: null }
    : { p_token: null, p_appointment_id: access.appointmentId, p_user_id: access.userId }

const isMark = (value: unknown): value is Mark => value === "right" || value === "wrong"

/** With the answers. Never leaves this file. Null: not the asker's booking. */
async function load(server: BookingServer, access: HomeworkAccess): Promise<Stored[] | null> {
  const { data, error } = await server.db.rpc("homework_for_booking", { p_secret: server.secret, ...args(access) })
  if (error) {
    console.error("[homework] could not be read", error.code)
    return null
  }
  if (!Array.isArray(data)) return null
  const list: Stored[] = []
  for (const row of data as Record<string, unknown>[]) {
    const items = readItems(row.kind, row.items)
    // One that cannot be read is left out, not shown broken.
    if (!items || !isKind(row.kind) || typeof row.id !== "string") continue
    const attempts = (Array.isArray(row.attempts) ? (row.attempts as Record<string, unknown>[]) : []).map((attempt) => ({
      n: Number(attempt.n) || 0,
      answers: (Array.isArray(attempt.answers) ? attempt.answers : []).map((value) => (value === null ? null : readAnswer(value))),
      marks: (Array.isArray(attempt.marks) ? attempt.marks : []).map((value) => (isMark(value) ? value : null)),
      score: Number(attempt.score) || 0,
      total: Number(attempt.total) || 0,
    }))
    list.push({
      id: row.id,
      kind: row.kind,
      title: String(row.title ?? ""),
      instruction: String(row.instruction ?? ""),
      passage: String(row.passage ?? ""),
      link: String(row.link ?? ""),
      items,
      attempts,
    })
  }
  return list
}

/** The shuffle is the same every time the page is opened: it comes from the homework's own id. */
const viewOf = (row: Stored) => studentView(row, row.id)

function forStudent(row: Stored): StudentHomework {
  const view = viewOf(row)
  const total = unitCount(view)
  const last = row.attempts[row.attempts.length - 1] ?? null
  const done = row.attempts.some((attempt) => attempt.score === attempt.total) || row.attempts.length >= HOMEWORK_TRIES
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    instruction: row.instruction,
    passage: row.passage,
    link: row.link,
    view,
    answers: last ? Array.from({ length: total }, (_, unit) => last.answers[unit] ?? null) : Array<Answer | null>(total).fill(null),
    marks: last ? Array.from({ length: total }, (_, unit) => last.marks[unit] ?? null) : Array<Mark | null>(total).fill(null),
    tries: row.attempts.length,
    score: last?.score ?? 0,
    total,
    done,
    shown: done ? keyOf(row, view) : null,
  }
}

/** A booking's homework for the student. Null: not their booking. Empty: none was given. */
export async function homeworkForStudent(server: BookingServer, access: HomeworkAccess): Promise<StudentHomework[] | null> {
  const list = await load(server, access)
  return list ? list.map(forStudent) : null
}

/** How much homework a booking has and how much of it is finished, for a line on the booking's page. */
export async function homeworkProgress(server: BookingServer, access: HomeworkAccess): Promise<{ total: number; done: number } | null> {
  const list = await homeworkForStudent(server, access)
  if (!list || list.length === 0) return null
  return { total: list.length, done: list.filter((item) => item.done).length }
}

/** The same, for every booking of an account at once: its list of bookings. */
export async function homeworkCounts(server: BookingServer, userId: string): Promise<Map<string, { total: number; done: number }>> {
  const counts = new Map<string, { total: number; done: number }>()
  const { data, error } = await server.db.rpc("homework_counts", { p_secret: server.secret, p_user_id: userId })
  if (error || !Array.isArray(data)) return counts
  for (const row of data as Record<string, unknown>[]) {
    if (typeof row.appointment_id === "string") counts.set(row.appointment_id, { total: Number(row.total) || 0, done: Number(row.done) || 0 })
  }
  return counts
}

export type SubmitResult = { ok: true; homework: StudentHomework } | { ok: false; reason: "forbidden" | "done" | "invalid" | "failed" }

/**
 * One try. The answers come from the browser as they are; the marks are made
 * here, from the stored exercise, and never taken from the browser. The
 * database counts the tries and refuses a fourth.
 */
export async function submitHomework(server: BookingServer, access: HomeworkAccess, homeworkId: string, raw: unknown): Promise<SubmitResult> {
  const list = await load(server, access)
  const row = list?.find((item) => item.id === homeworkId)
  if (!row) return { ok: false, reason: "forbidden" }

  const view = viewOf(row)
  const total = unitCount(view)
  if (!Array.isArray(raw) || raw.length > total) return { ok: false, reason: "invalid" }
  const answers: (Answer | null)[] = Array.from({ length: total }, (_, unit) => {
    const value = raw[unit]
    return value === null || value === undefined ? null : readAnswer(value)
  })
  if (answers.every((answer) => isBlank(answer))) return { ok: false, reason: "invalid" }

  // Handed in half done counts as wrong; left empty gets no mark, and is not right either.
  const marks: (Mark | null)[] = answers.map((answer, unit) => (isBlank(answer) ? null : isWhole(view, unit, answer) ? judge(row, view, unit, answer as Answer) : "wrong"))
  const score = marks.filter((mark) => mark === "right").length

  const { data, error } = await server.db.rpc("homework_submit", {
    p_secret: server.secret,
    ...args(access),
    p_homework_id: homeworkId,
    p_answers: answers,
    p_marks: marks,
    p_score: score,
    p_total: total,
  })
  if (error) {
    if (error.code === "LIM03") return { ok: false, reason: "done" }
    if (error.code === "42501") return { ok: false, reason: "forbidden" }
    console.error("[homework] a try could not be recorded", error.code)
    return { ok: false, reason: "failed" }
  }

  const n = typeof data === "number" ? data : row.attempts.length + 1
  return { ok: true, homework: forStudent({ ...row, attempts: [...row.attempts, { n, answers, marks, score, total }] }) }
}
