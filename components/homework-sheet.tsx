"use client"

import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Check, LoaderCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ExerciseIntro, ExercisePlayer, ExerciseProgress } from "@/components/exercise-view"
import type { StudentHomework } from "@/lib/homework-server"
import { HOMEWORK_TRIES, isBlank, tally, type Answer, type Mark } from "@/lib/exercises"

/** How the page says who it is, when it hands a try in: the booking's link, or the booking of the signed-in account. */
type Access = { token: string } | { appointmentId: string }

function HomeworkCard({ initial, number, access, onChanged }: { initial: StudentHomework; number: number; access: Access; onChanged: (item: StudentHomework) => void }) {
  const t = useTranslations("homework")
  const locale = useLocale()
  const [item, setItem] = useState(initial)
  const [answers, setAnswers] = useState<(Answer | null)[]>(initial.answers)
  const [marks, setMarks] = useState<(Mark | null)[]>(initial.marks)
  // Changed since the last check: there is something new to hand in.
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState("")

  const left = HOMEWORK_TRIES - item.tries
  const state = tally(item.view, answers, marks)
  const perfect = item.done && item.score === item.total
  const nothing = answers.every((answer) => isBlank(answer))

  const answer = (unit: number, value: Answer) => {
    if (item.done) return
    setTouched(true)
    setProblem("")
    setAnswers((now) => {
      const next = [...now]
      next[unit] = value
      return next
    })
    // The old mark says nothing about a new answer.
    setMarks((now) => {
      const next = [...now]
      next[unit] = null
      return next
    })
  }

  const check = async () => {
    if (pending || item.done || nothing) return
    setPending(true)
    setProblem("")
    try {
      const response = await fetch("/api/homework/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...access, homeworkId: item.id, answers }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.homework) {
        // What the server says is in English; in another language the translated line is clearer than that.
        setProblem(locale === "en" && typeof body?.detail === "string" ? body.detail : t("card.status.failed"))
        return
      }
      const next = body.homework as StudentHomework
      setItem(next)
      setAnswers(next.answers)
      setMarks(next.marks)
      setTouched(false)
      onChanged(next)
    } catch {
      setProblem(t("card.status.failed"))
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-label={item.title} className="rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="type-overline">{t("card.number", { number })}</p>
          <h2 className="type-h3 mt-1 break-words">{item.title}</h2>
          {item.instruction && <p className="mt-1 text-[0.9375rem] leading-6 text-muted-foreground">{item.instruction}</p>}
        </div>
        {item.done ? (
          <Badge variant={perfect ? "success" : "muted"} className="shrink-0">
            {perfect ? t("card.perfect") : t("card.finished", { score: item.score, total: item.total })}
          </Badge>
        ) : (
          item.tries > 0 && (
            <Badge variant="warning" className="shrink-0">
              {t("card.triesLeft", { count: left })}
            </Badge>
          )
        )}
      </div>

      <div className="mt-4 space-y-4">
        {(item.tries > 0 || item.done) && <ExerciseProgress {...state} />}
        <ExerciseIntro passage={item.passage} link={item.link} />
        {/* Nothing is marked until the button is pressed, so what is typed counts at once: the button may be pressed straight from a field. */}
        <ExercisePlayer view={item.view} answers={answers} marks={marks} shown={item.shown} onAnswer={answer} typing="each" />

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t pt-4">
          <p className="min-w-0 text-[0.8125rem] leading-5 text-muted-foreground" aria-live="polite">
            {problem ? (
              <span className="text-destructive">{problem}</span>
            ) : item.done ? (
              perfect ? (
                item.tries === 1 ? t("card.status.perfectFirst") : t("card.status.perfectLater", { tries: item.tries })
              ) : (
                t("card.status.lastTry")
              )
            ) : item.tries === 0 ? (
              t("card.status.start")
            ) : (
              t("card.status.score", { score: item.score, total: item.total })
            )}
          </p>
          {!item.done && (
            <Button onClick={check} disabled={pending || nothing || (item.tries > 0 && !touched)}>
              {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              {pending ? t("card.check.pending") : item.tries === 0 ? t("card.check.first") : t("card.check.again")}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * The exercises given after a session, for the person who was taught. Each is
 * answered here and checked on the server: the page never holds a right
 * answer until the exercise is finished.
 */
export function HomeworkSheet({
  initial,
  access,
  from,
  pro,
  backHref,
}: {
  initial: StudentHomework[]
  access: Access
  /** The expert's first name, or "" when it is not known: then the page says "your tutor", by `pro`. */
  from: string
  pro: "tutor" | "coach" | "consultant" | "expert"
  backHref: string
}) {
  const t = useTranslations("homework")
  const [done, setDone] = useState(() => new Set(initial.filter((item) => item.done).map((item) => item.id)))

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("sheet.back")}
        </Link>
        <h1 className="type-h1 mt-2 text-balance">{from ? t("sheet.title", { name: from }) : t("sheet.titleNoName", { pro })}</h1>
        <p className="mt-1.5 text-muted-foreground" aria-live="polite">
          {done.size === initial.length
            ? from
              ? t("sheet.allDone", { name: from })
              : t("sheet.allDoneNoName", { pro })
            : from
              ? t("sheet.someDone", { done: done.size, total: initial.length, name: from })
              : t("sheet.someDoneNoName", { done: done.size, total: initial.length, pro })}
        </p>
      </div>

      {initial.map((item, index) => (
        <HomeworkCard
          key={item.id}
          initial={item}
          number={index + 1}
          access={access}
          onChanged={(next) => {
            if (next.done) setDone((now) => new Set(now).add(next.id))
          }}
        />
      ))}
    </div>
  )
}
