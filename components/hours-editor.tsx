"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle, Plus, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { capitalise, fieldWords } from "@/lib/expert-field"
import {
  WEEKDAYS,
  browserTimeZone,
  minutesLabel,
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

/** A time input cannot say 24:00, so a stretch that runs to midnight ends at 23:55 here. */
const shown = (minutes: number) => minutesToTime(Math.min(minutes, 1435))

function byDay(rules: HoursRule[]): Record<number, Stretch[]> {
  const days: Record<number, Stretch[]> = {}
  for (const { n } of WEEKDAYS) days[n] = []
  for (const rule of [...rules].sort((a, b) => a.start - b.start)) {
    days[rule.weekday]?.push({ start: shown(rule.start), end: shown(rule.end) })
  }
  return days
}

/** Why a day's stretches cannot be saved, or null when they can. */
function problem(stretches: Stretch[]): string | null {
  const ranges: [number, number][] = []
  for (const stretch of stretches) {
    const start = timeToMinutes(stretch.start)
    const end = timeToMinutes(stretch.end)
    if (start === null || end === null) return "Fill in both times."
    if (start % 5 !== 0 || end % 5 !== 0) return "Use times on the five minutes: 9:00, 9:05, 9:10."
    if (start >= end) return "The end has to be after the start."
    ranges.push([start, end])
  }
  ranges.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i += 1) {
    if (ranges[i][0] < ranges[i - 1][1]) return "These hours overlap."
  }
  return null
}

const NOTICE: [number, string][] = [
  [0, "No notice"],
  [60, "1 hour"],
  [120, "2 hours"],
  [240, "4 hours"],
  [720, "12 hours"],
  [1440, "1 day"],
  [2880, "2 days"],
  [10080, "1 week"],
]
const HORIZON: [number, string][] = [
  [14, "2 weeks"],
  [30, "1 month"],
  [60, "2 months"],
  [90, "3 months"],
  [180, "6 months"],
]
const BUFFER: [number, string][] = [
  [0, "No gap"],
  [5, "5 minutes"],
  [10, "10 minutes"],
  [15, "15 minutes"],
  [30, "30 minutes"],
]

/** Adds the value in use to a list of choices, when it is not one of them. */
function withCurrent(options: [number, string][], current: number, unit: string): [number, string][] {
  return options.some(([value]) => value === current)
    ? options
    : [...options, [current, `${current} ${unit}`] as [number, string]].sort((a, b) => a[0] - b[0])
}

/** "2026-12-24" as "Thu 24 December". Fixed language, so the server and the browser write it the same. */
function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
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
  const words = fieldWords(field)

  // ---- weekly hours ----
  const fresh = rules.length === 0
  const [days, setDays] = useState<Record<number, Stretch[]>>(() =>
    fresh
      ? // A place to start from; nothing is open until it is saved.
        byDay([1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: 540, end: 1020 })))
      : byDay(rules),
  )
  const [zone, setZone] = useState(timezone)
  const [zones, setZones] = useState<string[]>([timezone])
  const [savingHours, setSavingHours] = useState(false)
  const [hoursSaved, setHoursSaved] = useState(!fresh)

  useEffect(() => {
    // The browser knows the list of zones, and the zone the expert is in.
    const all = timeZones()
    const own = browserTimeZone()
    if (fresh) setZone(own)
    setZones([...new Set([timezone, own, ...all])].sort())
  }, [fresh, timezone])

  const firstProblem = WEEKDAYS.map(({ n }) => problem(days[n])).find(Boolean) ?? null

  const setDay = (weekday: number, stretches: Stretch[]) => setDays((prev) => ({ ...prev, [weekday]: stretches }))

  const saveHours = async () => {
    if (firstProblem) {
      toast({ title: "Check your hours", description: firstProblem, variant: "destructive" })
      return
    }
    setSavingHours(true)
    const payload = WEEKDAYS.flatMap(({ n }) =>
      days[n].map((stretch) => ({ weekday: n, start: timeToMinutes(stretch.start), end: timeToMinutes(stretch.end) })),
    )
    const { error } = await supabase.rpc("hours_save", { p_timezone: zone, p_rules: payload })
    setSavingHours(false)
    if (error) {
      console.error("Could not save hours", error)
      toast({ title: "Couldn't save your hours", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
      return
    }
    setHoursSaved(true)
    toast({ title: "Hours saved", description: `Your booking page shows open times from them, in ${zone.replace(/_/g, " ")} time.` })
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
      toast({ title: "Couldn't save that day", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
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
      toast({ title: "Couldn't save", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
      return
    }
    toast({ title: "Saved" })
    router.refresh()
  }

  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Weekly hours</CardTitle>
          <CardDescription>
            When {words.client}s can book you. Open times are worked out from these and from the bookings you already have.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {!hoursSaved && (
            <p role="status" className="rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
              These are a place to start from. Change them to suit you, then save: nothing is open until you do.
            </p>
          )}

          <div className="space-y-2 md:max-w-sm">
            <Label htmlFor="timezone">Time zone</Label>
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
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">
              Your hours are in this zone. Everyone who books sees them in their own.
            </p>
          </div>

          <ul className="divide-y rounded-lg border">
            {WEEKDAYS.map(({ n, label }) => {
              const stretches = days[n]
              const open = stretches.length > 0
              const issue = problem(stretches)
              return (
                <li key={n} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start sm:gap-4 sm:p-4">
                  <div className="flex w-36 shrink-0 items-center gap-3 sm:pt-2">
                    <Switch
                      id={`day-${n}`}
                      checked={open}
                      onCheckedChange={(checked) => setDay(n, checked ? [{ start: "09:00", end: "17:00" }] : [])}
                    />
                    <Label htmlFor={`day-${n}`} className={cn(!open && "text-muted-foreground")}>
                      {label}
                    </Label>
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    {!open && <p className="text-sm text-muted-foreground sm:pt-2">Closed</p>}
                    {stretches.map((stretch, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          type="time"
                          step={300}
                          value={stretch.start}
                          aria-label={`${label}, from`}
                          onChange={(e) =>
                            setDay(n, stretches.map((s, i) => (i === index ? { ...s, start: e.target.value } : s)))
                          }
                          className="w-[7.5rem] tabular-nums"
                        />
                        <span aria-hidden className="text-muted-foreground">
                          –
                        </span>
                        <Input
                          type="time"
                          step={300}
                          value={stretch.end}
                          aria-label={`${label}, until`}
                          onChange={(e) =>
                            setDay(n, stretches.map((s, i) => (i === index ? { ...s, end: e.target.value } : s)))
                          }
                          className="w-[7.5rem] tabular-nums"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove these hours on ${label}`}
                          onClick={() => setDay(n, stretches.filter((_, i) => i !== index))}
                        >
                          <X aria-hidden />
                        </Button>
                        {index === stretches.length - 1 && stretches.length < 4 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Add more hours on ${label}`}
                            onClick={() => {
                              const last = timeToMinutes(stretch.end) ?? 1020
                              const start = Math.min(last + 60, 1320)
                              setDay(n, [...stretches, { start: minutesToTime(start), end: minutesToTime(Math.min(start + 120, 1435)) }])
                            }}
                          >
                            <Plus aria-hidden />
                          </Button>
                        )}
                      </div>
                    ))}
                    {issue && <p className="text-[0.8125rem] leading-5 text-destructive">{issue}</p>}
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="flex justify-end">
            <Button variant="pen" onClick={saveHours} disabled={savingHours}>
              {savingHours && <LoaderCircle className="animate-spin" aria-hidden />}
              {savingHours ? "Saving…" : "Save hours"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Days off and special hours</CardTitle>
          <CardDescription>A single day that differs from your weekly hours: a holiday, or a day with other hours.</CardDescription>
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
                      <p className="text-sm font-medium">{dayLabel(day)}</p>
                      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                        {closed
                          ? "Closed"
                          : rows
                              .filter((row) => row.start_minute !== null)
                              .map((row) => `${minutesLabel(row.start_minute ?? 0)} to ${minutesLabel(row.end_minute ?? 0)}`)
                              .join(", ")}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" disabled={savingDay} onClick={() => saveDay(day, null)}>
                      Remove
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex flex-col gap-3 rounded-lg border border-dashed p-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="space-y-2">
              <Label htmlFor="special-day">Day</Label>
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
              <Label htmlFor="special-kind">That day I am</Label>
              <Select value={newKind} onValueChange={(value) => setNewKind(value as "closed" | "hours")}>
                <SelectTrigger id="special-kind" className="sm:w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="closed">Closed</SelectItem>
                  <SelectItem value="hours">Open at other hours</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {newKind === "hours" && (
              <div className="flex items-center gap-2">
                <Input
                  type="time"
                  step={300}
                  value={newStretch.start}
                  aria-label="From"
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
                  aria-label="Until"
                  onChange={(e) => setNewStretch((s) => ({ ...s, end: e.target.value }))}
                  className="w-[7.5rem] tabular-nums"
                />
              </div>
            )}
            <Button variant="outline" onClick={addDay} disabled={!newDay || Boolean(newDayProblem) || savingDay}>
              {savingDay ? <LoaderCircle className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
              Add
            </Button>
            {newDayProblem && <p className="basis-full text-[0.8125rem] leading-5 text-destructive">{newDayProblem}</p>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How booking works</CardTitle>
          <CardDescription>What happens when someone picks a time, and which times they are offered.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">A new booking is</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    value: "instant",
                    label: "Confirmed at once",
                    hint: `The time is theirs straight away. A ${words.meeting} paid by card is charged when it is booked.`,
                  },
                  {
                    value: "approval",
                    label: "A request I approve",
                    hint: "You confirm or decline each one. A card is only held until you confirm.",
                  },
                ] as const
              ).map((option) => {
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

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="rule-notice">Book at least</Label>
              <Select value={String(notice)} onValueChange={(value) => setNotice(Number(value))}>
                <SelectTrigger id="rule-notice">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(NOTICE, notice, "minutes").map(([value, label]) => (
                    <SelectItem key={value} value={String(value)}>
                      {value === 0 ? label : `${label} ahead`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-horizon">And no further than</Label>
              <Select value={String(horizon)} onValueChange={(value) => setHorizon(Number(value))}>
                <SelectTrigger id="rule-horizon">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(HORIZON, horizon, "days").map(([value, label]) => (
                    <SelectItem key={value} value={String(value)}>
                      {label} ahead
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-buffer">Between {words.meeting}s</Label>
              <Select value={String(buffer)} onValueChange={(value) => setBuffer(Number(value))}>
                <SelectTrigger id="rule-buffer">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {withCurrent(BUFFER, buffer, "minutes").map(([value, label]) => (
                    <SelectItem key={value} value={String(value)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="-mt-2 text-[0.8125rem] leading-5 text-muted-foreground">
            {capitalise(words.meeting)}s start on the half hour within your hours.
          </p>

          <div className="flex justify-end">
            <Button variant="outline" onClick={saveRules} disabled={savingRules}>
              {savingRules && <LoaderCircle className="animate-spin" aria-hidden />}
              {savingRules ? "Saving…" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
