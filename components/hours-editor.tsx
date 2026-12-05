"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Copy, LoaderCircle, Paintbrush, Plus, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { HoursGrid, addRange, hoursOpen, useWeekWords, type Range, type Week } from "@/components/hours-grid"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import {
  WEEKDAYS,
  browserTimeZone,
  minutesToTime,
  timeToMinutes,
  timeZones,
  zoneLabel,
  type ConfirmMode,
  type DayOverride,
  type HoursRule,
} from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface HoursEditorProps {
  expertId: string
  field: string
  timezone: string
  rules: HoursRule[]
  overrides: DayOverride[]
  confirmMode: ConfirmMode
  minNoticeMinutes: number
  horizonDays: number
  bufferMinutes: number
}

interface Stretch {
  start: string
  end: string
}

/** A time input cannot say 24:00, so a stretch that runs to midnight shows as 23:55 there. It is saved as it was unless changed. */
const shown = (minutes: number) => minutesToTime(Math.min(minutes, 1435))

/** The most stretches a week of hours can hold, as the database has it. */
const MAX_STRETCHES = 42

function weekOf(rules: HoursRule[]): Week {
  const week: Week = {}
  for (const { n } of WEEKDAYS) week[n] = []
  for (const rule of [...rules].sort((x, y) => x.start - y.start)) week[rule.weekday]?.push({ start: rule.start, end: rule.end })
  return week
}

const countStretches = (week: Week) => WEEKDAYS.reduce((sum, { n }) => sum + (week[n]?.length ?? 0), 0)

/** What can be wrong with hours as they stand. The words for each are in the messages (`hours.problem`). */
type Problem = "fiveMinutes" | "endFirst" | "overlap" | "missing"

/** Why a day's hours cannot be saved, or null when they can. */
function dayProblem(ranges: Range[]): Problem | null {
  for (const range of ranges) {
    if (range.start % 5 !== 0 || range.end % 5 !== 0) return "fiveMinutes"
    if (range.start >= range.end) return "endFirst"
  }
  const sorted = [...ranges].sort((x, y) => x.start - y.start)
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].start < sorted[i - 1].end) return "overlap"
  }
  return null
}

/** Why a single day's typed hours cannot be saved, or null when they can. */
function problem(stretches: Stretch[]): Problem | null {
  const ranges: [number, number][] = []
  for (const stretch of stretches) {
    const start = timeToMinutes(stretch.start)
    const end = timeToMinutes(stretch.end)
    if (start === null || end === null) return "missing"
    if (start % 5 !== 0 || end % 5 !== 0) return "fiveMinutes"
    if (start >= end) return "endFirst"
    ranges.push([start, end])
  }
  ranges.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i += 1) {
    if (ranges[i][0] < ranges[i - 1][1]) return "overlap"
  }
  return null
}

/**
 * A choice in one of the rules: the value that is saved, and how it is said
 * ("2 hours ahead" is 2 of "hours"). The words are in the messages (`hours.rules`).
 */
interface Choice<Unit extends string> {
  value: number
  unit: Unit
  count: number
}

/** How far ahead a booking has to be made, saved in minutes. */
const NOTICE: Choice<"none" | "minutes" | "hours" | "days" | "weeks">[] = [
  { value: 0, unit: "none", count: 0 },
  { value: 60, unit: "hours", count: 1 },
  { value: 120, unit: "hours", count: 2 },
  { value: 240, unit: "hours", count: 4 },
  { value: 720, unit: "hours", count: 12 },
  { value: 1440, unit: "days", count: 1 },
  { value: 2880, unit: "days", count: 2 },
  { value: 10080, unit: "weeks", count: 1 },
]
/** How far ahead a booking can be made, saved in days. */
const HORIZON: Choice<"days" | "weeks" | "months">[] = [
  { value: 14, unit: "weeks", count: 2 },
  { value: 30, unit: "months", count: 1 },
  { value: 60, unit: "months", count: 2 },
  { value: 90, unit: "months", count: 3 },
  { value: 180, unit: "months", count: 6 },
]
/** The gap kept between two bookings, saved in minutes. */
const BUFFER: Choice<"none" | "minutes">[] = [
  { value: 0, unit: "none", count: 0 },
  { value: 5, unit: "minutes", count: 5 },
  { value: 10, unit: "minutes", count: 10 },
  { value: 15, unit: "minutes", count: 15 },
  { value: 30, unit: "minutes", count: 30 },
]

/** Adds the value in use to a list of choices, when it is not one of them: said as it is saved, in `unit`. */
function withCurrent<Unit extends string>(options: Choice<Unit>[], current: number, unit: Unit): Choice<Unit>[] {
  return options.some(({ value }) => value === current)
    ? options
    : [...options, { value: current, unit, count: current }].sort((a, b) => a.value - b.value)
}

/** Weekly hours, single days that differ, and the rules of booking. */
export function HoursEditor({
  expertId,
  field,
  timezone,
  rules,
  overrides,
  confirmMode,
  minNoticeMinutes,
  horizonDays,
  bufferMinutes,
}: HoursEditorProps) {
  const supabase = createClient()
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("offer.hours")
  const common = useTranslations("common")
  const locale = useLocale()
  const words = useWeekWords()
  const { meeting, client } = fieldArgs(field)

  // Dates and times in the page's language: the same on the server and in the browser.
  const write = useMemo(() => {
    const tag = dateLocale(locale)
    const at = (minutes: number) => new Date(Date.UTC(2024, 0, 1, 0, minutes))
    const date = new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" })
    const time = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit", timeZone: "UTC" })
    const onTheHour = new Intl.DateTimeFormat(tag, { hour: "numeric", hour12: true, timeZone: "UTC" })
    const pastTheHour = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" })
    return {
      /** "2026-12-24" as "Thu 24 December". */
      day: (day: string) => date.format(new Date(`${day}T12:00:00Z`)),
      /** 570 -> "9:30". */
      time: (minutes: number) => time.format(at(minutes)),
      /**
       * A time of a single day's hours, for reading. English keeps the form it has always had here,
       * "9:30 am" and "2 pm" (with a plain space, whatever the browser puts there); another language writes it its own way.
       */
      reading: (minutes: number) =>
        locale === "en" ? (minutes % 60 === 0 ? onTheHour : pastTheHour).format(at(minutes)).replace(/\s/g, " ") : time.format(at(minutes)),
      /** Several stretches of one day, in a row: "10 am to 2 pm, 4 pm to 6 pm". */
      list: new Intl.ListFormat(tag, { style: "narrow", type: "conjunction" }),
    }
  }, [locale])

  /** A problem in words. The times it gives as examples are written as the language writes them. */
  const problemText = (code: Problem) => t(`problem.${code}`, { first: write.time(540), second: write.time(545), third: write.time(550) })

  // ---- weekly hours ----
  const fresh = rules.length === 0
  // A place to start from when nothing is set; nothing is open until it is saved.
  const starting = fresh ? weekOf([1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 540, end: 1020 }))) : weekOf(rules)
  const [week, setWeek] = useState<Week>(starting)
  const [zone, setZone] = useState(timezone)
  const [zones, setZones] = useState<string[]>([timezone])
  const [savingHours, setSavingHours] = useState(false)
  const [hoursSaved, setHoursSaved] = useState(!fresh)
  /** What is saved, to tell whether anything has changed since. */
  const [savedKey, setSavedKey] = useState(() => (fresh ? "" : JSON.stringify([starting, timezone])))
  const [view, setView] = useState<"grid" | "list">("grid")
  const [wholeDay, setWholeDay] = useState(() =>
    WEEKDAYS.some(({ n }) => starting[n].some((range) => range.start < 360 || range.end > 1320)),
  )
  const [tooMany, setTooMany] = useState(false)

  useEffect(() => {
    // The browser knows the list of zones, and the zone the expert is in.
    const all = timeZones()
    const own = browserTimeZone()
    if (fresh) setZone(own)
    setZones([...new Set([timezone, own, ...all])].sort())
  }, [fresh, timezone])

  const firstProblem = WEEKDAYS.map(({ n }) => dayProblem(week[n])).find(Boolean) ?? null
  const dirty = JSON.stringify([week, zone]) !== savedKey
  const totalHours = hoursOpen(WEEKDAYS.flatMap(({ n }) => week[n]))

  /** Takes a change to the week unless it would hold more stretches than can be saved. */
  const changeWeek = (next: Week) => {
    if (countStretches(next) > MAX_STRETCHES && countStretches(next) > countStretches(week)) {
      setTooMany(true)
      return
    }
    setTooMany(false)
    setWeek(next)
  }
  const setDay = (weekday: number, ranges: Range[]) => changeWeek({ ...week, [weekday]: ranges })

  const saveHours = async () => {
    if (firstProblem) {
      toast({ title: t("toast.check"), description: problemText(firstProblem), variant: "destructive" })
      return
    }
    setSavingHours(true)
    const payload = WEEKDAYS.flatMap(({ n }) =>
      [...week[n]].sort((x, y) => x.start - y.start).map((range) => ({ weekday: n, start: range.start, end: range.end })),
    )
    const { error } = await supabase.rpc("hours_save", { p_timezone: zone, p_rules: payload })
    setSavingHours(false)
    if (error) {
      console.error("Could not save hours", error)
      toast({ title: t("toast.hoursFailed"), description: t("toast.nothingChanged"), variant: "destructive" })
      return
    }
    setHoursSaved(true)
    setSavedKey(JSON.stringify([week, zone]))
    toast({ title: t("toast.hoursSaved"), description: t("toast.hoursSavedText", { zone: zone.replace(/_/g, " ") }) })
    router.refresh()
  }

  // ---- single days ----
  const [special, setSpecial] = useState(overrides)
  const [newDay, setNewDay] = useState("")
  const [newKind, setNewKind] = useState<"closed" | "hours">("closed")
  const [newStretch, setNewStretch] = useState<Stretch>({ start: "10:00", end: "14:00" })
  const [savingDay, setSavingDay] = useState(false)
  const specialDays = [...new Set(special.map((row) => row.day))].sort()
  const newDayProblem = newKind === "hours" ? problem([newStretch]) : null

  const saveDay = async (day: string, ranges: { start: number; end: number }[] | null) => {
    setSavingDay(true)
    const { error } = await supabase.rpc("override_save", { p_day: day, p_ranges: ranges })
    setSavingDay(false)
    if (error) {
      console.error("Could not save a special day", error)
      toast({ title: t("toast.dayFailed"), description: t("toast.nothingChanged"), variant: "destructive" })
      return false
    }
    setSpecial((rows) => [
      ...rows.filter((row) => row.day !== day),
      ...(ranges === null
        ? []
        : ranges.length === 0
          ? [{ day, start_minute: null, end_minute: null }]
          : ranges.map((range) => ({ day, start_minute: range.start, end_minute: range.end }))),
    ])
    router.refresh()
    return true
  }

  const addDay = async () => {
    if (!newDay || newDayProblem) return
    const ranges =
      newKind === "closed" ? [] : [{ start: timeToMinutes(newStretch.start) ?? 0, end: timeToMinutes(newStretch.end) ?? 0 }]
    if (await saveDay(newDay, ranges)) setNewDay("")
  }

  // ---- rules ----
  const [mode, setMode] = useState<ConfirmMode>(confirmMode)
  const [notice, setNotice] = useState(minNoticeMinutes)
  const [horizon, setHorizon] = useState(horizonDays)
  const [buffer, setBuffer] = useState(bufferMinutes)
  const [savingRules, setSavingRules] = useState(false)

  const saveRules = async () => {
    setSavingRules(true)
    const { error } = await supabase
      .from("expert_profiles")
      .update({ confirm_mode: mode, min_notice_minutes: notice, horizon_days: horizon, buffer_minutes: buffer })
      .eq("id", expertId)
    setSavingRules(false)
    if (error) {
      console.error("Could not save booking rules", error)
      toast({ title: t("toast.rulesFailed"), description: t("toast.nothingChanged"), variant: "destructive" })
      return
    }
    toast({ title: common("actions.saved") })
    router.refresh()
  }

  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem] xl:items-start">
      <Card className="min-w-0">
        <CardHeader className="gap-4 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
          <div className="min-w-0 space-y-1.5">
            <CardTitle>{t("weekly.title")}</CardTitle>
            <CardDescription>
              {t.rich(totalHours === 0 ? "weekly.textNothing" : "weekly.text", {
                client,
                hours: words.hours(totalHours),
                total: (chunks) => <span className="font-medium tabular-nums text-foreground">{chunks}</span>,
              })}
            </CardDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <p
              aria-live="polite"
              className={cn(
                "inline-flex items-center gap-1.5 text-[0.8125rem] font-medium leading-5",
                dirty ? "text-warning-soft-foreground" : "text-success-soft-foreground",
              )}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {dirty ? t("weekly.unsaved") : common("actions.saved")}
            </p>
            <Button variant="pen" onClick={saveHours} disabled={savingHours || !dirty}>
              {savingHours && <LoaderCircle className="animate-spin" aria-hidden />}
              {savingHours ? common("actions.saving") : t("weekly.save")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!hoursSaved && (
            <p role="status" className="rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
              {t("weekly.start")}
            </p>
          )}

          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 space-y-1.5 sm:w-72">
              <Label htmlFor="timezone">{t("weekly.zone")}</Label>
              <select
                id="timezone"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {zones.map((name) => (
                  <option key={name} value={name}>
                    {zoneLabel(name)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => changeWeek({ ...week, 2: week[1].map((r) => ({ ...r })), 3: week[1].map((r) => ({ ...r })), 4: week[1].map((r) => ({ ...r })), 5: week[1].map((r) => ({ ...r })) })}
              >
                <Copy aria-hidden />
                {t("weekly.copyMonday", { monday: words.day(1), tuesday: words.dayShort(2), friday: words.dayShort(5) })}
              </Button>
              <div role="group" aria-label={t("weekly.view.label")} className="hidden rounded-lg bg-muted p-0.5 text-sm font-medium md:inline-flex">
                {(["grid", "list"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={view === option}
                    onClick={() => setView(option)}
                    className={cn(
                      "min-h-8 rounded-md px-3 capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      view === option ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(`weekly.view.${option}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            {t("weekly.zoneText")}
          </p>

          {tooMany && (
            <p role="alert" className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
              {t("weekly.tooMany", { max: MAX_STRETCHES })}
            </p>
          )}

          {/* The week to paint on: wide screens only, and only while the grid is picked. */}
          <div className={cn("hidden overflow-hidden rounded-lg border", view === "grid" && "md:block")}>
            <p className="flex items-start gap-2 border-b bg-background px-3.5 py-2.5 text-sm">
              <Paintbrush className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
              <span>
                {t.rich("paint.hint", {
                  lead: (chunks) => <span className="font-medium">{chunks}</span>,
                  rest: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
                })}
              </span>
            </p>
            <HoursGrid week={week} onChange={changeWeek} wholeDay={wholeDay} />
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3.5 py-2.5 text-[0.8125rem] leading-5 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-3 rounded-sm bg-brand-soft shadow-[inset_3px_0_0_0_oklch(var(--brand))]" />
                {t("paint.open")}
              </span>
              <button
                type="button"
                onClick={() => setWholeDay((value) => !value)}
                className="rounded-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {wholeDay ? t("paint.showPart", { from: words.clock(360), to: words.clock(1320) }) : t("paint.showWhole")}
              </button>
              <span className="sm:ml-auto">{t("paint.steps")}</span>
            </p>
          </div>

          {/* The same hours as rows: always on a phone, and on wide screens when the list is picked. */}
          <ul className={cn("divide-y rounded-lg border", view === "grid" && "md:hidden")}>
            {WEEKDAYS.map(({ n }) => {
              const label = words.day(n)
              const ranges = week[n]
              const open = ranges.length > 0
              const issue = dayProblem(ranges)
              return (
                <li key={n} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start sm:gap-4 sm:p-4">
                  <div className="flex w-36 shrink-0 items-center gap-3 sm:pt-2">
                    <Switch
                      id={`day-${n}`}
                      checked={open}
                      onCheckedChange={(checked) => setDay(n, checked ? [{ start: 540, end: 1020 }] : [])}
                    />
                    <Label htmlFor={`day-${n}`} className={cn(!open && "text-muted-foreground")}>
                      {label}
                    </Label>
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    {!open && <p className="text-sm text-muted-foreground sm:pt-2">{t("list.closed")}</p>}
                    {ranges.map((range, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          type="time"
                          step={300}
                          value={shown(range.start)}
                          aria-label={t("list.from", { day: label })}
                          onChange={(e) => {
                            const minutes = timeToMinutes(e.target.value)
                            if (minutes !== null) setDay(n, ranges.map((r, i) => (i === index ? { ...r, start: minutes } : r)))
                          }}
                          className="w-[7.5rem] tabular-nums"
                        />
                        <span aria-hidden className="text-muted-foreground">
                          –
                        </span>
                        <Input
                          type="time"
                          step={300}
                          value={shown(range.end)}
                          aria-label={t("list.until", { day: label })}
                          onChange={(e) => {
                            const minutes = timeToMinutes(e.target.value)
                            if (minutes !== null) setDay(n, ranges.map((r, i) => (i === index ? { ...r, end: minutes } : r)))
                          }}
                          className="w-[7.5rem] tabular-nums"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("list.remove", { day: label })}
                          onClick={() => setDay(n, ranges.filter((_, i) => i !== index))}
                        >
                          <X aria-hidden />
                        </Button>
                        {index === ranges.length - 1 && ranges.length < 6 && range.end <= 1320 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t("list.add", { day: label })}
                            onClick={() => {
                              const start = Math.min(range.end + 60, 1320)
                              setDay(n, addRange(ranges, { start, end: Math.min(start + 120, 1440) }))
                            }}
                          >
                            <Plus aria-hidden />
                          </Button>
                        )}
                      </div>
                    ))}
                    {issue && <p className="text-[0.8125rem] leading-5 text-destructive">{problemText(issue)}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
        </CardContent>
      </Card>

      <div className="min-w-0 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("days.title")}</CardTitle>
          <CardDescription>{t("days.text")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {specialDays.length > 0 && (
            <ul className="row-list">
              {specialDays.map((day) => {
                const rows = special.filter((row) => row.day === day)
                const closed = rows.every((row) => row.start_minute === null)
                return (
                  <li key={day} className="flex items-center justify-between gap-4 p-3 pl-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{write.day(day)}</p>
                      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                        {closed
                          ? t("days.closed")
                          : write.list.format(
                              rows
                                .filter((row) => row.start_minute !== null)
                                .map((row) => t("days.range", { from: write.reading(row.start_minute ?? 0), to: write.reading(row.end_minute ?? 0) })),
                            )}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" disabled={savingDay} onClick={() => saveDay(day, null)}>
                      {common("actions.remove")}
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex flex-col gap-3 rounded-lg border border-dashed p-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="space-y-2">
              <Label htmlFor="special-day">{t("days.day")}</Label>
              <Input
                id="special-day"
                type="date"
                min={today}
                value={newDay}
                onChange={(e) => setNewDay(e.target.value)}
                className="sm:w-44"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="special-kind">{t("days.kind.label")}</Label>
              <Select value={newKind} onValueChange={(value) => setNewKind(value as "closed" | "hours")}>
                <SelectTrigger id="special-kind" className="sm:w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="closed">{t("days.kind.closed")}</SelectItem>
                  <SelectItem value="hours">{t("days.kind.hours")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {newKind === "hours" && (
              <div className="flex items-center gap-2">
                <Input
                  type="time"
                  step={300}
                  value={newStretch.start}
                  aria-label={t("days.from")}
                  onChange={(e) => setNewStretch((s) => ({ ...s, start: e.target.value }))}
                  className="w-[7.5rem] tabular-nums"
                />
                <span aria-hidden className="text-muted-foreground">
                  –
                </span>
                <Input
                  type="time"
                  step={300}
                  value={newStretch.end}
                  aria-label={t("days.until")}
                  onChange={(e) => setNewStretch((s) => ({ ...s, end: e.target.value }))}
                  className="w-[7.5rem] tabular-nums"
                />
              </div>
            )}
            <Button variant="outline" onClick={addDay} disabled={!newDay || Boolean(newDayProblem) || savingDay}>
              {savingDay ? <LoaderCircle className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
              {common("actions.add")}
            </Button>
            {newDayProblem && <p className="basis-full text-[0.8125rem] leading-5 text-destructive">{problemText(newDayProblem)}</p>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("rules.title")}</CardTitle>
          <CardDescription>{t("rules.text")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("rules.mode.legend")}</legend>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
              {(["instant", "approval"] as const).map((value) => {
                const option = { value, label: t(`rules.mode.${value}.label`), hint: t(`rules.mode.${value}.hint`, { meeting }) }
                const active = mode === option.value
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer flex-col rounded-lg border p-4 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      active ? "border-brand bg-brand-soft text-brand-soft-foreground" : "hover:border-input",
                    )}
                  >
                    <input
                      type="radio"
                      name="confirm-mode"
                      checked={active}
                      onChange={() => setMode(option.value)}
                      className="sr-only"
                    />
                    <span className="font-medium">{option.label}</span>
                    <span className={cn("mt-1 text-[0.8125rem] leading-5", !active && "text-muted-foreground")}>{option.hint}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-1">
            <div className="space-y-2">
              <Label htmlFor="rule-notice">{t("rules.notice.label")}</Label>
              <Select value={String(notice)} onValueChange={(value) => setNotice(Number(value))}>
                <SelectTrigger id="rule-notice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(NOTICE, notice, "minutes").map(({ value, unit, count }) => (
                    <SelectItem key={value} value={String(value)}>
                      {t(`rules.notice.${unit}`, { count })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-horizon">{t("rules.horizon.label")}</Label>
              <Select value={String(horizon)} onValueChange={(value) => setHorizon(Number(value))}>
                <SelectTrigger id="rule-horizon">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(HORIZON, horizon, "days").map(({ value, unit, count }) => (
                    <SelectItem key={value} value={String(value)}>
                      {t(`rules.horizon.${unit}`, { count })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-buffer">{t("rules.buffer.label")}</Label>
              <Select value={String(buffer)} onValueChange={(value) => setBuffer(Number(value))}>
                <SelectTrigger id="rule-buffer">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(BUFFER, buffer, "minutes").map(({ value, unit, count }) => (
                    <SelectItem key={value} value={String(value)}>
                      {t(`rules.buffer.${unit}`, { count })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="-mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
            {t("rules.halfHour", { meeting })}
          </p>

          <div className="flex justify-end">
            <Button variant="outline" onClick={saveRules} disabled={savingRules}>
              {savingRules && <LoaderCircle className="animate-spin" aria-hidden />}
              {savingRules ? common("actions.saving") : common("actions.save")}
            </Button>
          </div>
        </CardContent>
      </Card>
      </div>
    </div>
  )
}
