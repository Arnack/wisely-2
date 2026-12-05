"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, LoaderCircle, RotateCcw, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { ExercisePlayer } from "@/components/exercise-view"
import { isKind, readAnswer, readItems, studentView, type Answer, type Item, type Kind, type Mark } from "@/lib/exercises"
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
  const t = useTranslations("card.homework")
  const common = useTranslations("common")
  const locale = useLocale()

  /** What a kind of exercise is called; one this page does not know is shown as it is stored. */
  const kindName = (kind: string) => (isKind(kind) ? t(`kind.${kind}`) : kind)

  /** "First try 5 of 8 · best 8 of 8 · 2 tries", or that nothing was handed in yet. */
  const resultText = (attempts: Attempt[]) => {
    if (attempts.length === 0) return t("result.none")
    const sorted = [...attempts].sort((a, b) => a.n - b.n)
    const first = sorted[0]
    const best = sorted.reduce((top, attempt) => (attempt.score > top.score ? attempt : top), first)
    if (sorted.length === 1) return t("result.first", { score: first.score, total: first.total })
    return t("result.best", { score: first.score, total: first.total, bestScore: best.score, bestTotal: best.total, tries: sorted.length })
  }

  // Why the server refused. Its own words (`detail`) are in English: they stay for an English reader; in
  // another language a known reason is said in that language.
  const refusal = (body: { error?: unknown; detail?: unknown } | null): string => {
    if (locale === "en") return typeof body?.detail === "string" ? body.detail : t("nothingChanged")
    if (body?.error === "count") return t("give.refused.count")
    if (body?.error === "pro") return t("give.refused.pro")
    if (body?.error === "invalid") return t("give.refused.invalid")
    return t("nothingChanged")
  }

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
        toast({ title: t("give.failedTitle"), description: refusal(body), variant: "destructive" })
        return
      }
      setPicked(new Set())
      toast({
        title: t("give.doneTitle", { count: Number(body?.added ?? 0) }),
        description: body?.emailed ? t("give.emailed", { name: clientName }) : t("give.onPage", { name: clientName }),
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
      toast({ title: t("takeBack.failedTitle"), description: t("nothingChanged"), variant: "destructive" })
      return
    }
    await load()
  }

  if (failed) {
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>{t("failed")}</p>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 font-medium text-brand underline-offset-4 hover:underline">
          <RotateCcw className="size-3.5" aria-hidden />
          {common("actions.tryAgain")}
        </button>
      </div>
    )
  }
  if (!given) {
    return (
      <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        {t("opening")}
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
        <section aria-label={t("given.title")}>
          <h3 className="text-sm font-semibold">{t("given.title")}</h3>
          <ul className="mt-2 divide-y overflow-hidden rounded-lg border">
            {given.map((item) => {
              const shown = open?.id === item.id ? (item.attempts.find((attempt) => attempt.n === open.n) ?? null) : null
              return (
                <li key={item.id} className="p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[0.9375rem] font-medium leading-5">{item.title}</p>
                      <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
                        {kindName(item.kind)} · {resultText(item.attempts)}
                      </p>
                    </div>
                    {item.attempts.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={shown !== null}
                        onClick={() => setOpen(shown ? null : { id: item.id, n: item.attempts[0].n })}
                      >
                        {t("given.answers")}
                        <ChevronDown className={cn("transition-transform duration-150", shown && "rotate-180")} aria-hidden />
                      </Button>
                    )}
                    {removing === item.id ? (
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={pending} onClick={() => remove(item.id)}>
                        {item.attempts.length > 0 ? t("takeBack.confirmWithAnswers") : t("takeBack.confirm")}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon" aria-label={t("takeBack.label", { title: item.title })} onClick={() => setRemoving(item.id)}>
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </div>
                  {shown && (
                    <div className="mt-3 space-y-3 rounded-lg bg-muted/50 p-3">
                      {item.attempts.length > 1 && (
                        <div role="group" aria-label={t("given.whichTry")} className="inline-flex rounded-lg bg-muted p-0.5">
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
                              {t("given.try", { number: attempt.n, score: attempt.score, total: attempt.total })}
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
          {t.rich("pro", {
            link: (chunks) => (
              <Link href="/billing" className="font-medium text-brand underline-offset-4 hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : library.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t.rich("empty", {
            link: (chunks) => (
              <Link href="/expert/exercises" className="font-medium text-brand underline-offset-4 hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : room <= 0 ? (
        <p className="text-sm text-muted-foreground">{t("full")}</p>
      ) : toGive.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("allGiven")}</p>
      ) : (
        <section aria-label={t("library.title")} className="space-y-3">
          <h3 className="text-sm font-semibold">{given.length > 0 ? t("library.more") : t("library.title")}</h3>
          <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
            {lessons.map((lesson) => (
              <fieldset key={lesson || "none"} className="space-y-1">
                {lessons.length > 1 && <legend className="text-[0.8125rem] font-medium leading-5 text-muted-foreground">{lesson || t("library.noLesson")}</legend>}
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
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("library.tries")}</p>
            <Button variant="pen" onClick={give} disabled={picked.size === 0 || pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden />}
              {t("give.button", { count: picked.size })}
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
