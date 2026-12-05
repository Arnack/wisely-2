import { getTranslations } from "next-intl/server"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { dashboardLocale } from "@/lib/i18n-server"
import { formatInZone } from "@/lib/scheduling"

interface ClientHomeworkProps {
  /** The client's sessions, each with the exercises given after it and the tries made. */
  sessions: { id: string; scheduled_at: string; homework?: { id: string; title: string; homework_attempts?: { n: number; score: number; total: number }[] | null }[] | null }[]
  /** What the expert does: it picks "student" or "client". */
  field: string
  /** The client's first name, or nothing when there is none. */
  name: string
  timezone: string
}

const MAX_SHOWN = 8

/** How one client got on with the exercises given as homework, newest first. */
export async function ClientHomework({ sessions, field, name, timezone }: ClientHomeworkProps) {
  const given = sessions
    .flatMap((session) => (session.homework ?? []).map((item) => ({ ...item, at: session.scheduled_at })))
    .sort((a, b) => b.at.localeCompare(a.at))
  if (given.length === 0) return null

  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "clients" })
  const { client } = fieldArgs(field)

  const day = (iso: string) => formatInZone(iso, timezone, { day: "numeric", month: "short" }, dateLocale(locale))
  // "First try 5 of 8 · best 8 of 8 · 2 tries", or that nothing was handed in yet: what homeworkResult (lib/exercises.ts) says, from messages.
  const result = (attempts: { n: number; score: number; total: number }[]) => {
    if (attempts.length === 0) return t("homework.result.notStarted")
    const sorted = [...attempts].sort((a, b) => a.n - b.n)
    const first = sorted[0]
    const best = sorted.reduce((top, attempt) => (attempt.score > top.score ? attempt : top), first)
    if (sorted.length === 1) return t("homework.result.one", { score: first.score, total: first.total })
    return t("homework.result.many", { score: first.score, total: first.total, bestScore: best.score, bestTotal: best.total, tries: sorted.length })
  }
  const started = given.filter((item) => (item.homework_attempts ?? []).length > 0).length

  return (
    <section aria-labelledby="client-homework" className="space-y-3 rounded-xl border bg-card p-5">
      <div>
        <h2 id="client-homework" className="type-h3">
          {t("homework.title")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {name
            ? t("homework.text", { name, started, total: given.length })
            : t("homework.textNoName", { client, started, total: given.length })}
        </p>
      </div>
      <ul className="divide-y">
        {given.slice(0, MAX_SHOWN).map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] font-medium leading-5">{item.title}</span>
              <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{result(item.homework_attempts ?? [])}</span>
            </span>
            <span className="shrink-0 text-[0.8125rem] leading-5 text-muted-foreground">{day(item.at)}</span>
          </li>
        ))}
      </ul>
      {given.length > MAX_SHOWN && <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("homework.earlier", { count: given.length - MAX_SHOWN })}</p>}
    </section>
  )
}
