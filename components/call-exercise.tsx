"use client"

import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, Eye, LoaderCircle, Play, RotateCcw, TriangleAlert, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { ExerciseIntro, ExercisePlayer, ExerciseProgress } from "@/components/exercise-view"
import type { CallExerciseState, RunExercise } from "@/hooks/use-call-exercise"
import { KINDS, isKind, readItems, tally } from "@/lib/exercises"
import { cn } from "@/lib/utils"

interface CallExerciseProps {
  exercise: CallExerciseState
  /** This person has exercises of their own to show (an expert on Pro). */
  canRun: boolean
  connected: boolean
  /** The other person's first name, or "". */
  peerName: string
  /** The booking this call belongs to, when exercises can be given as its homework. */
  homeworkFor?: string | null
  className?: string
}

const quietButton =
  "inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-3 text-[0.8125rem] font-medium transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"

/** The tutor's exercises, to choose what to show: a whole lesson in its order, or one exercise. */
function Picker({ exercise, peerName }: { exercise: CallExerciseState; peerName: string }) {
  const t = useTranslations("exercise")
  const common = useTranslations("common")
  const [list, setList] = useState<RunExercise[] | null>(null)
  const [problem, setProblem] = useState<"" | "pro" | "failed">("")

  const load = useCallback(async () => {
    setProblem("")
    setList(null)
    const { data, error } = await createClient().rpc("exercises_to_run")
    if (error) {
      setProblem(error.code === "PRO01" ? "pro" : "failed")
      return
    }
    const rows: RunExercise[] = []
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const items = readItems(row.kind, row.items)
      // One that cannot be read is left out here; the library says so and lets it be removed.
      if (!items || !isKind(row.kind)) continue
      rows.push({
        id: String(row.id),
        kind: row.kind,
        title: String(row.title ?? ""),
        instruction: String(row.instruction ?? ""),
        lesson: String(row.lesson ?? ""),
        passage: String(row.passage ?? ""),
        link: String(row.link ?? ""),
        items,
      })
    }
    setList(rows)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (problem) {
    return (
      <div className="space-y-2 py-6 text-center">
        <p className="font-medium">{problem === "pro" ? t("live.picker.proTitle") : t("live.picker.failedTitle")}</p>
        {problem === "pro" ? (
          <p className="text-sm text-muted-foreground">{t("live.picker.proBody")}</p>
        ) : (
          <button type="button" onClick={load} className={cn(quietButton, "mx-auto")}>
            <RotateCcw className="size-3.5" aria-hidden />
            {common("actions.tryAgain")}
          </button>
        )}
      </div>
    )
  }
  if (!list) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        {t("live.picker.loading")}
      </p>
    )
  }
  if (list.length === 0) {
    return (
      <div className="space-y-1.5 py-8 text-center">
        <p className="font-medium">{t("live.picker.emptyTitle")}</p>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{t("live.picker.emptyBody")}</p>
      </div>
    )
  }

  // Lessons by name, as in the library; exercises with no lesson come last.
  const lessons = [...new Set(list.map((row) => row.lesson))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true })))
  return (
    <div className="space-y-6">
      <div>
        <h2 className="type-h3">{t("live.picker.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{peerName ? t("live.picker.intro", { name: peerName }) : t("live.picker.introNoName")}</p>
      </div>
      {lessons.map((lesson) => {
        const rows = list.filter((row) => row.lesson === lesson)
        return (
          <section key={lesson || "none"} aria-label={lesson || t("live.picker.noLesson")}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">{lesson || (lessons.length > 1 ? t("live.picker.noLesson") : t("live.picker.allExercises"))}</h3>
              {lesson && rows.length > 1 && (
                <button type="button" onClick={() => exercise.start(rows, 0)} className={quietButton}>
                  <Play className="size-3.5" aria-hidden />
                  {t("live.picker.startLesson")}
                </button>
              )}
            </div>
            <ul className="divide-y overflow-hidden rounded-lg border">
              {rows.map((row, at) => (
                <li key={row.id}>
                  <button
                    type="button"
                    // Within a lesson the rest follow in order; alone, it is the only one.
                    onClick={() => (lesson ? exercise.start(rows, at) : exercise.start([row], 0))}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span aria-hidden className="w-5 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
                      {at + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] font-medium leading-5">{row.title}</span>
                      <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{KINDS.find((kind) => kind.value === row.kind)?.name}</span>
                    </span>
                    <Play className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/**
 * An exercise on the stage of a call. The one who showed it sees the other
 * person's answers arrive and has the controls; the other person answers it.
 * It is a sheet of the site's own paper on the dark room, like the whiteboard.
 */
export function CallExercise({ exercise, canRun, connected, peerName, homeworkFor = null, className }: CallExerciseProps) {
  const t = useTranslations("exercise")
  const { run } = exercise
  const [keyOn, setKeyOn] = useState(false)
  // Which exercises were given as homework from this call, and what came of asking.
  const [given, setGiven] = useState<Record<string, "pending" | "given" | "failed">>({})
  const giveAsHomework = async (exerciseId: string) => {
    if (!homeworkFor || given[exerciseId] === "pending" || given[exerciseId] === "given") return
    setGiven((now) => ({ ...now, [exerciseId]: "pending" }))
    try {
      const response = await fetch("/api/homework/assign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appointmentId: homeworkFor, exerciseIds: [exerciseId] }),
      })
      setGiven((now) => ({ ...now, [exerciseId]: response.ok ? "given" : "failed" }))
    } catch {
      setGiven((now) => ({ ...now, [exerciseId]: "failed" }))
    }
  }
  // A new exercise starts on the student's answers, not on the key.
  useEffect(() => setKeyOn(false), [run?.run])

  const tutor = run?.role === "tutor"
  const state = run ? tally(run.view, run.answers, run.marks) : null

  return (
    // Room is left for the two video tiles: at the right on a wide screen, at the bottom on a phone.
    <div className={cn("overflow-y-auto overscroll-contain p-2 pb-24 sm:p-3 sm:pb-3 sm:pr-48", className)}>
      <div className="mx-auto max-w-3xl rounded-xl bg-card p-4 text-card-foreground shadow-lg sm:p-6">
        {!run ? (
          canRun ? (
            <Picker exercise={exercise} peerName={peerName} />
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("live.none")}</p>
          )
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="type-overline">{run.of > 1 ? t("live.exerciseOf", { number: run.n, total: run.of }) : t("live.exercise")}</p>
                <h2 className="type-h3 mt-1 break-words">{run.title}</h2>
                {run.instruction && <p className="mt-1 text-[0.9375rem] leading-6 text-muted-foreground">{run.instruction}</p>}
              </div>
              {tutor && (
                <div className="flex shrink-0 items-center gap-1.5">
                  {run.of > 1 && (
                    <>
                      <button type="button" onClick={() => exercise.go(-1)} disabled={run.n <= 1} aria-label={t("live.previous")} className={cn(quietButton, "w-9 justify-center px-0")}>
                        <ArrowLeft className="size-4" aria-hidden />
                      </button>
                      <button type="button" onClick={() => exercise.go(1)} disabled={run.n >= run.of} className={quietButton}>
                        {t("live.next")}
                        <ArrowRight className="size-4" aria-hidden />
                      </button>
                    </>
                  )}
                  <button type="button" onClick={exercise.end} aria-label={t("live.end")} className={cn(quietButton, "w-9 justify-center px-0")}>
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
              )}
            </div>

            {tutor && run.tooLarge && (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {peerName ? t("live.tooLarge", { name: peerName }) : t("live.tooLargeNoName")}
              </p>
            )}
            {tutor && !run.tooLarge && exercise.peerCan === false && (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {peerName ? t("live.peerOld", { name: peerName }) : t("live.peerOldNoName")}
              </p>
            )}

            {state && <ExerciseProgress {...state} />}

            {tutor && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div role="group" aria-label={t("live.view.label")} className="inline-flex rounded-lg bg-muted p-0.5">
                  {[false, true].map((key) => (
                    <button
                      key={String(key)}
                      type="button"
                      aria-pressed={keyOn === key}
                      onClick={() => setKeyOn(key)}
                      className={cn(
                        "h-8 rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        keyOn === key ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
                      )}
                    >
                      {key ? t("live.view.key") : peerName ? t("live.view.answers", { name: peerName }) : t("live.view.answersNoName")}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={exercise.reset} disabled={!state || (state.right === 0 && state.wrong === 0 && !run.shown && run.answers.every((answer) => answer == null))} className={quietButton}>
                    <RotateCcw className="size-3.5" aria-hidden />
                    {t("live.clear")}
                  </button>
                  <button type="button" onClick={exercise.reveal} disabled={run.shown !== null || run.tooLarge} className={quietButton}>
                    <Eye className="size-3.5" aria-hidden />
                    {run.shown ? t("live.revealed") : t("live.reveal")}
                  </button>
                  {homeworkFor && run.exerciseId && (
                    <button
                      type="button"
                      onClick={() => giveAsHomework(run.exerciseId as string)}
                      disabled={given[run.exerciseId] === "pending" || given[run.exerciseId] === "given"}
                      className={quietButton}
                    >
                      {given[run.exerciseId] === "given" ? <Check className="size-3.5" aria-hidden /> : <BookOpenCheck className="size-3.5" aria-hidden />}
                      {given[run.exerciseId] === "given" ? t("live.homework.given") : given[run.exerciseId] === "failed" ? t("live.homework.failed") : t("live.homework.give")}
                    </button>
                  )}
                </div>
              </div>
            )}

            <ExerciseIntro passage={run.passage} link={run.link} />

            {tutor ? (
              keyOn ? (
                <ExercisePlayer view={run.view} answers={[]} marks={[]} shown={exercise.key()} readOnly />
              ) : (
                <ExercisePlayer view={run.view} answers={run.answers} marks={run.marks} shown={run.shown} readOnly />
              )
            ) : (
              <ExercisePlayer view={run.view} answers={run.answers} marks={run.marks} shown={run.shown} onAnswer={exercise.answer} />
            )}

            <p className="text-[0.8125rem] leading-5 text-muted-foreground" aria-live="polite">
              {tutor
                ? !connected
                  ? t("live.status.alone")
                  : run.shown
                    ? peerName
                      ? t("live.status.shown", { name: peerName })
                      : t("live.status.shownNoName")
                    : peerName
                      ? t("live.status.showing", { name: peerName })
                      : t("live.status.showingNoName")
                : run.shown
                  ? t("live.status.studentShown")
                  : t("live.status.studentMarked")}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
