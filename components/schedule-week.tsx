"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { tookPlace } from "@/lib/call-window"
import { dateLocale } from "@/lib/i18n"
import {
  addDays,
  dayKeyInZone,
  formatInZone,
  minutesInZone,
  minutesToTime,
  type DayOverride,
  type HoursRule,
} from "@/lib/scheduling"
import { cn } from "@/lib/utils"

/** What the week needs of a booking. The schedule's rows carry more. */
export interface WeekBooking {
  id: string
  title: string
  status: string
  scheduled_at: string
  duration_minutes: number
  direct_price_cents?: number | null
  direct_paid_at?: string | null
  clients?: { name?: string | null } | null
}

interface ScheduleWeekProps {
  bookings: WeekBooking[]
  /** The expert's own zone: the week is laid out in it, as their hours are. */
  timezone: string
  rules: HoursRule[]
  overrides: DayOverride[]
  now: number
  onOpen: (id: string) => void
  /** An empty half hour was picked: the day and the time, in the expert's zone. */
  onAdd: (day: string, time: string) => void
}

/** Pixels to an hour. */
const HOUR = 44
const STEP = 30

/** The Monday of the week a day falls in, as "2026-12-07". */
function mondayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number)
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
  return addDays(day, -weekday)
}

/**
 * The expert's week: their hours as a tint, what is booked as blocks on it.
 * A block opens the booking; an empty half hour starts a session of their own
 * making at that time. Days and times are the expert's, not the browser's.
 */
export function ScheduleWeek({ bookings, timezone, rules, overrides, now, onOpen, onAdd }: ScheduleWeekProps) {
  const t = useTranslations("schedule")
  const locale = useLocale()
  // English is written the browser's own way, as before; another language, that language's way.
  const tag = locale === "en" ? undefined : dateLocale(locale)
  // A time of day as "09:30", which is how English had it before; another language writes it its own way.
  const clockFormat = useMemo(
    () => new Intl.DateTimeFormat(dateLocale(locale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }),
    [locale],
  )
  const clock = (minutes: number) => clockFormat.format(new Date(Date.UTC(2000, 0, 1, 0, minutes)))
  const today = dayKeyInZone(new Date(now), timezone)
  const [monday, setMonday] = useState(() => mondayOf(today))
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(monday, index)), [monday])

  // What is on this week, laid out by the day and the minute it starts in the expert's zone.
  const blocks = useMemo(() => {
    const live = bookings.filter((b) => b.status === "pending" || b.status === "approved" || b.status === "completed")
    return live
      .map((b) => ({ booking: b, day: dayKeyInZone(b.scheduled_at, timezone), start: minutesInZone(b.scheduled_at, timezone) }))
      .filter((b) => days.includes(b.day))
  }, [bookings, days, timezone])

  /** The hours open on a date: that day's own, when it has any, or the weekly ones. */
  const hoursOn = (day: string): { start: number; end: number }[] => {
    const own = overrides.filter((o) => o.day === day)
    if (own.length > 0) {
      return own.filter((o) => o.start_minute !== null && o.end_minute !== null).map((o) => ({ start: o.start_minute ?? 0, end: o.end_minute ?? 0 }))
    }
    const [y, m, d] = day.split("-").map(Number)
    const weekday = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1
    return rules.filter((rule) => rule.weekday === weekday).map((rule) => ({ start: rule.start, end: rule.end }))
  }

  // From 07:00 to 21:00, stretched to take in the hours and whatever is booked outside them.
  const reach = [
    ...rules.map((rule) => [rule.start, rule.end]),
    ...blocks.map((b) => [b.start, b.start + b.booking.duration_minutes]),
  ]
  const first = Math.max(0, Math.floor(Math.min(420, ...reach.map((r) => r[0])) / 60) * 60)
  const last = Math.min(1440, Math.ceil(Math.max(1260, ...reach.map((r) => r[1])) / 60) * 60)
  const rows = (last - first) / STEP
  const px = (minutes: number) => ((minutes - first) / 60) * HOUR
  const hours: number[] = []
  for (let minute = first; minute < last; minute += 60) hours.push(minute)

  const nowMinute = minutesInZone(new Date(now), timezone)
  const title = t("week.range", {
    from: formatInZone(`${days[0]}T12:00:00Z`, "UTC", { day: "numeric", month: days[0].slice(5, 7) === days[6].slice(5, 7) ? undefined : "short" }, tag),
    to: formatInZone(`${days[6]}T12:00:00Z`, "UTC", { day: "numeric", month: "long" }, tag),
  })

  return (
    <section aria-label={t("week.label")} className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="type-h3" aria-live="polite">
          {title}
        </h2>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => setMonday(mondayOf(today))} disabled={monday === mondayOf(today)}>
            {t("week.thisWeek")}
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label={t("week.before")} onClick={() => setMonday(addDays(monday, -7))}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button type="button" variant="outline" size="icon" className="size-9" aria-label={t("week.after")} onClick={() => setMonday(addDays(monday, 7))}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="grid min-w-[40rem] grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]">
          <div className="border-b" />
          {days.map((day) => {
            const isToday = day === today
            return (
              <div key={day} className={cn("border-b border-l px-1 py-2 text-center text-xs font-medium uppercase leading-6 tracking-[0.04em]", isToday ? "text-foreground" : "text-muted-foreground")}>
                {formatInZone(`${day}T12:00:00Z`, "UTC", { weekday: "short" }, tag)}{" "}
                <span
                  className={cn(
                    "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[0.8125rem] tracking-normal tabular-nums",
                    isToday ? "bg-brand text-brand-foreground" : "text-foreground",
                  )}
                >
                  {Number(day.slice(8))}
                </span>
              </div>
            )
          })}

          <div aria-hidden className="relative" style={{ height: px(last) }}>
            {hours.map((minute) => (
              <span key={minute} className="absolute right-2 text-[0.6875rem] leading-4 tabular-nums text-muted-foreground" style={{ top: px(minute) + 3 }}>
                {clock(minute)}
              </span>
            ))}
          </div>

          {days.map((day) => {
            const label = formatInZone(`${day}T12:00:00Z`, "UTC", { weekday: "long", day: "numeric", month: "long" }, tag)
            const past = day < today
            return (
              <div key={day} role="group" aria-label={label} className="relative border-l" style={{ height: px(last) }}>
                {/* Open hours, under everything. */}
                {hoursOn(day).map((range) => {
                  const from = Math.max(range.start, first)
                  const to = Math.min(range.end, last)
                  return to > from ? (
                    <div key={range.start} aria-hidden className="pointer-events-none absolute inset-x-0 bg-brand-soft/55" style={{ top: px(from), height: px(to) - px(from) }} />
                  ) : null
                })}

                {/* Every half hour is a place to add a session. */}
                {Array.from({ length: rows }, (_, row) => {
                  const minute = first + row * STEP
                  const gone = past || (day === today && minute + STEP <= nowMinute)
                  return (
                    <button
                      key={row}
                      type="button"
                      disabled={gone}
                      aria-label={t("week.slot", { day: label, time: clock(minute) })}
                      onClick={() => onAdd(day, minutesToTime(minute))}
                      className={cn(
                        "group relative block w-full border-t bg-transparent focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        row === 0 ? "border-t-0" : row % 2 === 0 ? "border-border" : "border-transparent",
                        !gone && "cursor-pointer hover:bg-brand/10",
                      )}
                      style={{ height: (STEP / 60) * HOUR }}
                    >
                      {/* Says what a press here does: a plus and the time, under the pointer or the keyboard's focus. */}
                      {!gone && (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute inset-0 hidden items-center gap-1 px-1.5 text-[0.6875rem] font-semibold leading-none text-brand group-hover:flex group-focus-visible:flex"
                        >
                          <Plus className="size-3" />
                          {clock(minute)}
                        </span>
                      )}
                    </button>
                  )
                })}

                {/* What is booked. */}
                {blocks
                  .filter((b) => b.day === day)
                  .map(({ booking, start }) => {
                    const height = Math.max((booking.duration_minutes / 60) * HOUR - 2, 18)
                    const over = tookPlace(booking, now)
                    const request = booking.status === "pending"
                    const owed = Boolean(booking.direct_price_cents) && !booking.direct_paid_at
                    const who = booking.clients?.name || t("week.block.noName")
                    return (
                      <button
                        key={booking.id}
                        type="button"
                        onClick={() => onOpen(booking.id)}
                        aria-label={t(request ? "week.block.labelRequest" : "week.block.label", { name: who, title: booking.title, time: clock(start) })}
                        className={cn(
                          "absolute inset-x-[3px] z-[1] overflow-hidden rounded-md border-[1.5px] px-1.5 py-0.5 text-left text-xs leading-4 transition-shadow hover:shadow-md focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                          request
                            ? "border-dashed border-warning-soft-foreground bg-warning-soft text-warning-soft-foreground"
                            : over
                              ? "border-border bg-muted text-muted-foreground"
                              : owed
                                ? "border-brand bg-card text-brand-soft-foreground"
                                : "border-brand bg-brand text-brand-foreground",
                        )}
                        style={{ top: px(start) + 1, height }}
                      >
                        <span className="block truncate font-semibold">{who}</span>
                        {height >= 34 && (
                          <span className="block truncate tabular-nums opacity-85">
                            {clock(start)} {booking.title}
                          </span>
                        )}
                      </button>
                    )
                  })}

                {day === today && nowMinute >= first && nowMinute <= last && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-[2] h-0.5 bg-destructive" style={{ top: px(nowMinute) }}>
                    <span className="absolute -left-1 -top-[3px] size-2 rounded-full bg-destructive" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <p className="flex flex-wrap items-center gap-x-[1.125rem] gap-y-1.5 border-t px-4 py-3 text-[0.8125rem] leading-5 text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm bg-brand-soft" />
          {t("week.legend.hours")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm bg-brand" />
          {t("week.legend.confirmed")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-[1.5px] border-dashed border-warning-soft-foreground bg-warning-soft" />
          {t("week.legend.toConfirm")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border-[1.5px] border-brand bg-card" />
          {t("week.legend.owed")}
        </span>
        <span className="md:ml-auto">{t("week.legend.hint", { zone: timezone.replace(/_/g, " ") })}</span>
      </p>
    </section>
  )
}
