"use client"

import { useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarDays, Inbox } from "lucide-react"
import { AddSession, type AddSessionProps } from "@/components/add-session"
import { AppointmentCard } from "@/components/appointment-card"
import { EmptyState } from "@/components/empty-state"
import { ScheduleWeek, type WeekBooking } from "@/components/schedule-week"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { isAhead, tookPlace } from "@/lib/call-window"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import type { DayOverride, HoursRule } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

type Status = "pending" | "approved" | "declined" | "completed" | "cancelled"

/** A booking as the schedule lists it. The card reads more of it than is named here. */
export interface ScheduleRow {
  id: string
  title: string
  description: string | null
  status: Status
  scheduled_at: string
  duration_minutes: number
  meeting_url: string | null
  [key: string]: unknown
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

/**
 * The parts of "Today · Thursday 24 December", in the reader's own zone: which day it is (today and tomorrow
 * have a word of their own; any other is `other`, and is the date alone) and the date, written the way of `tag`.
 * The message puts them together.
 */
function dayParts(iso: string, now: number, tag: string | undefined): { day: "today" | "tomorrow" | "other"; date: string } {
  const date = new Date(iso)
  const today = new Date(now)
  const tomorrow = new Date(now + 86_400_000)
  const full = date.toLocaleDateString(tag, { weekday: "long", day: "numeric", month: "long" })
  if (dayKey(date) === dayKey(today)) return { day: "today", date: full }
  if (dayKey(date) === dayKey(tomorrow)) return { day: "tomorrow", date: full }
  return { day: "other", date: full }
}

/**
 * The expert's bookings, by what needs doing: requests to answer first, then
 * what is coming up, day by day; what has taken place; and what fell through.
 * Where a booking sits depends on its status and on the clock, and every
 * booking is in exactly one place.
 */
export function ExpertSchedule({
  appointments: initial,
  field,
  pro = false,
  week,
}: {
  appointments: ScheduleRow[]
  field: string
  /** On Pro: exercises can be given as homework from a booking. */
  pro?: boolean
  /** What the week view needs: the expert's zone and hours, and what adding a session from it takes. Absent until the page is set up. */
  week?: {
    timezone: string
    rules: HoursRule[]
    overrides: DayOverride[]
    adding: Pick<AddSessionProps, "services" | "clients" | "usualPlace" | "emails">
  }
}) {
  const [appointments, setAppointments] = useState(initial)
  // On a wide screen the week comes first; a phone always gets the list.
  const [view, setView] = useState<"week" | "list">("week")
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ day: string; time: string } | null>(null)
  // Days are the reader's own, which only the browser knows.
  const [now, setNow] = useState<number | null>(null)
  const t = useTranslations("schedule")
  const locale = useLocale()
  // English is written the browser's own way, as before; another language, that language's way.
  const tag = locale === "en" ? undefined : dateLocale(locale)
  const { meeting, client } = fieldArgs(field)

  // The server sends fresh rows after each change (price, payment, call link).
  useEffect(() => setAppointments(initial), [initial])
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  // Move the card straight away; the refreshed rows follow.
  const changed = (id: string, status: string) =>
    setAppointments((rows) => rows.map((row) => (row.id === id ? { ...row, status: status as Status } : row)))

  const groups = useMemo(() => {
    const at = now ?? 0
    const ahead = appointments.filter((row) => isAhead(row, at))
    const soonest = (a: ScheduleRow, b: ScheduleRow) => a.scheduled_at.localeCompare(b.scheduled_at)
    const latest = (a: ScheduleRow, b: ScheduleRow) => b.scheduled_at.localeCompare(a.scheduled_at)
    const confirmed = ahead.filter((row) => row.status === "approved").sort(soonest)
    const days: { label: string; rows: ScheduleRow[] }[] = []
    for (const row of confirmed) {
      const label = t("list.day", dayParts(row.scheduled_at, at, tag))
      const last = days[days.length - 1]
      if (last && last.label === label) last.rows.push(row)
      else days.push({ label, rows: [row] })
    }
    return {
      requests: ahead.filter((row) => row.status === "pending").sort(soonest),
      confirmed,
      days,
      past: appointments.filter((row) => tookPlace(row, at)).sort(latest),
      closed: appointments.filter((row) => !isAhead(row, at) && !tookPlace(row, at)).sort(latest),
    }
  }, [appointments, now, t, tag])

  if (now === null) {
    return (
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-36 w-full rounded-xl" />
        <Skeleton className="h-36 w-full rounded-xl" />
      </div>
    )
  }

  const card = (row: ScheduleRow) => (
    <AppointmentCard key={row.id} appointment={row as never} isExpert field={field} pro={pro} onChanged={changed} />
  )

  const opened = openId ? (appointments.find((row) => row.id === openId) ?? null) : null
  const weekShown = Boolean(week) && view === "week"

  return (
    <div className="space-y-5">
      {week && (
        <div className="hidden justify-end md:flex">
          <div role="group" aria-label={t("list.view.label")} className="inline-flex rounded-lg bg-muted p-0.5 text-sm font-medium">
            {(["week", "list"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                onClick={() => setView(option)}
                className={cn(
                  "min-h-9 rounded-md px-3.5 capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  view === option ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`list.view.${option}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      {week && weekShown && (
        <div className="hidden space-y-6 md:block">
          {groups.requests.length > 0 && (
            <section aria-labelledby="week-requests" className="space-y-3">
              <h2 id="week-requests" className="type-kicker">
                {t("list.toConfirm", { count: groups.requests.length })}
              </h2>
              {groups.requests.map(card)}
            </section>
          )}
          <ScheduleWeek
            bookings={appointments as unknown as WeekBooking[]}
            timezone={week.timezone}
            rules={week.rules}
            overrides={week.overrides}
            now={now}
            onOpen={setOpenId}
            onAdd={(day, time) => setAdding({ day, time })}
          />
        </div>
      )}

      {/* A booking picked on the week, with everything that can be done with it. */}
      <Dialog open={opened !== null} onOpenChange={(next) => !next && setOpenId(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-3 pt-10 sm:max-w-2xl sm:p-4 sm:pt-11">
          <DialogTitle className="sr-only">{opened ? opened.title : t("list.dialog.title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("list.dialog.description")}</DialogDescription>
          {opened && card(opened)}
        </DialogContent>
      </Dialog>

      {week && (
        <AddSession
          field={field}
          timezone={week.timezone}
          {...week.adding}
          trigger={false}
          open={adding !== null}
          onOpenChange={(next) => !next && setAdding(null)}
          start={adding}
        />
      )}

    <Tabs defaultValue="upcoming" className={cn("w-full", weekShown && "md:hidden")}>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          <TabsTrigger value="upcoming" className="gap-1.5">
            {t("list.tabs.upcoming")}
            <span className="tabular-nums text-muted-foreground">{groups.requests.length + groups.confirmed.length}</span>
          </TabsTrigger>
          <TabsTrigger value="past" className="gap-1.5">
            {t("list.tabs.past")}
            <span className="tabular-nums text-muted-foreground">{groups.past.length}</span>
          </TabsTrigger>
          <TabsTrigger value="closed" className="gap-1.5">
            {t("list.tabs.cancelled")}
            <span className="tabular-nums text-muted-foreground">{groups.closed.length}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="upcoming" className="space-y-8">
        {groups.requests.length > 0 && (
          <section aria-labelledby="schedule-requests" className="space-y-3">
            <h2 id="schedule-requests" className="type-kicker">
              {t("list.toConfirm", { count: groups.requests.length })}
            </h2>
            {groups.requests.map(card)}
          </section>
        )}

        {groups.days.map((day) => (
          <section key={day.label} aria-label={day.label} className="space-y-3">
            <h2 className="type-overline">{day.label}</h2>
            {day.rows.map(card)}
          </section>
        ))}

        {groups.requests.length === 0 && groups.confirmed.length === 0 && (
          <div className="rounded-xl border bg-card">
            <EmptyState
              icon={CalendarDays}
              title={t("list.empty.upcoming.title", { meeting })}
              description={t("list.empty.upcoming.text", { client })}
            />
          </div>
        )}
      </TabsContent>

      <TabsContent value="past" className="space-y-3">
        {groups.past.length > 0 ? (
          groups.past.map(card)
        ) : (
          <div className="rounded-xl border bg-card">
            <EmptyState icon={Inbox} title={t("list.empty.past.title", { meeting })} />
          </div>
        )}
      </TabsContent>

      <TabsContent value="closed" className="space-y-3">
        {groups.closed.length > 0 ? (
          groups.closed.map(card)
        ) : (
          <div className="rounded-xl border bg-card">
            <EmptyState icon={Inbox} title={t("list.empty.cancelled.title")} description={t("list.empty.cancelled.text", { meeting })} />
          </div>
        )}
      </TabsContent>
    </Tabs>
    </div>
  )
}
