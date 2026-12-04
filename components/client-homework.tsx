import { homeworkResult } from "@/lib/exercises"

interface ClientHomeworkProps {
  /** The client's sessions, each with the exercises given after it and the tries made. */
  sessions: { id: string; scheduled_at: string; homework?: { id: string; title: string; homework_attempts?: { n: number; score: number; total: number }[] | null }[] | null }[]
  /** The client's first name. */
  name: string
  timezone: string
}

const MAX_SHOWN = 8

/** How one client got on with the exercises given as homework, newest first. */
export function ClientHomework({ sessions, name, timezone }: ClientHomeworkProps) {
  const given = sessions
    .flatMap((session) => (session.homework ?? []).map((item) => ({ ...item, at: session.scheduled_at })))
    .sort((a, b) => b.at.localeCompare(a.at))
  if (given.length === 0) return null

  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: timezone })
  const started = given.filter((item) => (item.homework_attempts ?? []).length > 0).length

  return (
    <section aria-labelledby="client-homework" className="space-y-3 rounded-xl border bg-card p-5">
      <div>
        <h2 id="client-homework" className="type-h3">
          Exercises given
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {name} has started {started} of {given.length}. The answers are on each booking, under Exercises.
        </p>
      </div>
      <ul className="divide-y">
        {given.slice(0, MAX_SHOWN).map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <span className="min-w-0">
              <span className="block truncate text-[0.9375rem] font-medium leading-5">{item.title}</span>
              <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{homeworkResult(item.homework_attempts ?? [])}</span>
            </span>
            <span className="shrink-0 text-[0.8125rem] leading-5 text-muted-foreground">{day(item.at)}</span>
          </li>
        ))}
      </ul>
      {given.length > MAX_SHOWN && <p className="text-[0.8125rem] leading-5 text-muted-foreground">And {given.length - MAX_SHOWN} earlier.</p>}
    </section>
  )
}
