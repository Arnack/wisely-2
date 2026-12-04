"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ChevronDown, LoaderCircle, RotateCcw, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { ExercisePlayer } from "@/components/exercise-view"
import { KINDS, homeworkResult, isKind, readAnswer, readItems, studentView, type Answer, type Item, type Kind, type Mark } from "@/lib/exercises"
import { cn } from "@/lib/utils"

interface Attempt {
  n: number
  answers: (Answer | null)[]
  marks: (Mark | null)[]
  score: number
  total: number
}
interface Given {
  id: string
  exerciseId: string | null
  kind: Kind
  title: string
  items: Item[]
  attempts: Attempt[]
}
interface Choice {
  id: string
  title: string
  kind: string
  lesson: string
}

const isMark = (value: unknown): value is Mark => value === "right" || value === "wrong"
const kindName = (kind: string) => KINDS.find((entry) => entry.value === kind)?.name ?? kind

/**
 * Exercises as homework for one session: what has been given and how the
 * student did, and more to give from the library. Giving is part of Pro;
 * reading the results and taking homework back are not.
 */
export function HomeworkManager({ appointmentId, clientName, pro, onCount }: { appointmentId: string; clientName: string; pro: boolean; onCount?: (count: number) => void }) {
  const [given, setGiven] = useState<Given[] | null>(null)
  const [library, setLibrary] = useState<Choice[]>([])
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<{ id: string; n: number } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const { toast } = useToast()

  const load = useCallback(async () => {
    setFailed(false)
    const supabase = createClient()
    const [homework, exercises] = await Promise.all([
      supabase
        .from("homework")
        .select("id, exercise_id, kind, title, items, position, homework_attempts(n, answers, marks, score, total)")
        .eq("appointment_id", appointmentId)
        .order("position"),
      supabase.from("exercises").select("id, title, kind, lesson, position").order("lesson").order("position"),
    ])
    if (homework.error) {
      setFailed(true)
      return
    }
    const rows: Given[] = []
    for (const row of (homework.data ?? []) as Record<string, unknown>[]) {
      const items = readItems(row.kind, row.items)
      if (!items || !isKind(row.kind)) continue
      const attempts = (Array.isArray(row.homework_attempts) ? (row.homework_attempts as Record<string, unknown>[]) : [])
        .map((attempt) => ({
          n: Number(attempt.n) || 0,
          answers: (Array.isArray(attempt.answers) ? attempt.answers : []).map((value) => (value === null ? null : readAnswer(value))),
          marks: (Array.isArray(attempt.marks) ? attempt.marks : []).map((value) => (isMark(value) ? value : null)),
          score: Number(attempt.score) || 0,
          total: Number(attempt.total) || 0,
        }))
        .sort((a, b) => a.n - b.n)
      rows.push({ id: String(row.id), exerciseId: typeof row.exercise_id === "string" ? row.exercise_id : null, kind: row.kind, title: String(row.title ?? ""), items, attempts })
    }
    setGiven(rows)
    setLibrary(((exercises.data ?? []) as Record<string, unknown>[]).map((row) => ({ id: String(row.id), title: String(row.title ?? ""), kind: String(row.kind ?? ""), lesson: String(row.lesson ?? "") })))
    onCount?.(rows.length)
    // The count is reported once per load; the caller's function may change between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointmentId])

  useEffect(() => {
    void load()
  }, [load])

  const give = async () => {
    if (picked.size === 0 || pending) return
    setPending(true)
    try {
      const response = await fetch("/api/homework/assign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appointmentId, exerciseIds: [...picked] }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        toast({ title: "Couldn't give the exercises", description: typeof body?.detail === "string" ? body.detail : "Nothing changed. Try again in a moment.", variant: "destructive" })
        return
      }
      setPicked(new Set())
      toast({
        title: body?.added === 1 ? "1 exercise given" : `${body?.added ?? 0} exercises given`,
        description: body?.emailed ? `${clientName} gets an email with the link.` : `${clientName} finds them on the page of this booking.`,
      })
      await load()
    } finally {
      setPending(false)
    }
  }

  const remove = async (id: string) => {
    setPending(true)
    const { error } = await createClient().from("homework").delete().eq("id", id)
    setPending(false)
    setRemoving(null)
    if (error) {
      toast({ title: "Couldn't take it back", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
      return
    }
    await load()
  }

  if (failed) {
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>The exercises couldn't be opened.</p>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 font-medium text-brand underline-offset-4 hover:underline">
          <RotateCcw className="size-3.5" aria-hidden />
          Try again
        </button>
      </div>
    )
  }
  if (!given) {
    return (
      <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        Opening…
      </p>
    )
  }

  const givenIds = new Set(given.map((item) => item.exerciseId).filter(Boolean))
  const toGive = library.filter((row) => !givenIds.has(row.id))
  const lessons = [...new Set(toGive.map((row) => row.lesson))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true })))
  const room = 10 - given.length

  return (
    <div className="space-y-6">
      {given.length > 0 && (
        <section aria-label="Given">
          <h3 className="text-sm font-semibold">Given</h3>
          <ul className="mt-2 divide-y overflow-hidden rounded-lg border">
            {given.map((item) => {
              const shown = open?.id === item.id ? (item.attempts.find((attempt) => attempt.n === open.n) ?? null) : null
              return (
                <li key={item.id} className="p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[0.9375rem] font-medium leading-5">{item.title}</p>
                      <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
                        {kindName(item.kind)} · {homeworkResult(item.attempts)}
                      </p>
                    </div>
                    {item.attempts.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={shown !== null}
                        onClick={() => setOpen(shown ? null : { id: item.id, n: item.attempts[0].n })}
                      >
                        Answers
                        <ChevronDown className={cn("transition-transform duration-150", shown && "rotate-180")} aria-hidden />
                      </Button>
                    )}
                    {removing === item.id ? (
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={pending} onClick={() => remove(item.id)}>
                        {item.attempts.length > 0 ? "Take back, with the answers" : "Take back"}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon" aria-label={`Take back ${item.title}`} onClick={() => setRemoving(item.id)}>
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </div>
                  {shown && (
                    <div className="mt-3 space-y-3 rounded-lg bg-muted/50 p-3">
                      {item.attempts.length > 1 && (
                        <div role="group" aria-label="Which try" className="inline-flex rounded-lg bg-muted p-0.5">
                          {item.attempts.map((attempt) => (
                            <button
                              key={attempt.n}
                              type="button"
                              aria-pressed={attempt.n === shown.n}
                              onClick={() => setOpen({ id: item.id, n: attempt.n })}
                              className={cn(
                                "h-8 rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                attempt.n === shown.n ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
                              )}
                            >
                              Try {attempt.n} · {attempt.score}/{attempt.total}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* The same shuffle the student had: it comes from the homework's own id. */}
                      <ExercisePlayer view={studentView(item, item.id)} answers={shown.answers} marks={shown.marks} readOnly />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {!pro ? (
        <p className="text-sm text-muted-foreground">
          Giving exercises as homework is part of Pro.{" "}
          <Link href="/billing" className="font-medium text-brand underline-offset-4 hover:underline">
            See Pro
          </Link>
        </p>
      ) : library.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          You have no exercises yet.{" "}
          <Link href="/expert/exercises" className="font-medium text-brand underline-offset-4 hover:underline">
            Write the first one
          </Link>
        </p>
      ) : room <= 0 ? (
        <p className="text-sm text-muted-foreground">Ten exercises is the most for one booking.</p>
      ) : toGive.length === 0 ? (
        <p className="text-sm text-muted-foreground">Everything in your library has been given for this booking.</p>
      ) : (
        <section aria-label="From your library" className="space-y-3">
          <h3 className="text-sm font-semibold">{given.length > 0 ? "Give more" : "From your library"}</h3>
          <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
            {lessons.map((lesson) => (
              <fieldset key={lesson || "none"} className="space-y-1">
                {lessons.length > 1 && <legend className="text-[0.8125rem] font-medium leading-5 text-muted-foreground">{lesson || "No lesson"}</legend>}
                {toGive
                  .filter((row) => row.lesson === lesson)
                  .map((row) => {
                    const on = picked.has(row.id)
                    return (
                      <label key={row.id} className={cn("flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", on ? "border-brand bg-brand-soft" : "hover:border-input")}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!on && picked.size >= room}
                          onChange={() =>
                            setPicked((now) => {
                              const next = new Set(now)
                              if (next.has(row.id)) next.delete(row.id)
                              else next.add(row.id)
                              return next
                            })
                          }
                          className="size-4 shrink-0 rounded border-input accent-[oklch(var(--brand))]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-medium leading-5">{row.title}</span>
                          <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{kindName(row.kind)}</span>
                        </span>
                      </label>
                    )
                  })}
              </fieldset>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">Three tries at each. You see the first try and the best.</p>
            <Button variant="pen" onClick={give} disabled={picked.size === 0 || pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden />}
              {picked.size <= 1 ? "Give the exercise" : `Give ${picked.size} exercises`}
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
