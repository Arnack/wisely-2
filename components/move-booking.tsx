"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, LoaderCircle, RotateCcw } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { dateLocale } from "@/lib/i18n"
import { browserTimeZone, dayKeyInZone, formatInZone } from "@/lib/scheduling"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

const pad = (n: number) => String(n).padStart(2, "0")

/** How far ahead the expert moves a lesson paid by card, as the database holds it. */
const PAID_NOTICE_HOURS = 24

/**
 * Move a booking to another time. The client picks one of the expert's open
 * times (by the booking's link, or their account); the expert puts it at any
 * free time, as they add a session. Nothing about the money changes.
 */
export function MoveBooking({
  bookingId,
  token = null,
  scheduledAt,
  durationMinutes,
  side,
  meeting,
  name,
  client = "client",
  size = "sm",
  variant = "ghost",
  label,
  paidNotice = false,
  onMoved,
}: {
  bookingId: string
  /** The booking's secret link, when moving by it (a guest). */
  token?: string | null
  scheduledAt: string
  durationMinutes: number
  side: "client" | "expert"
  meeting: string
  /** The other person's first name: the expert, for the client; the client, for the expert. */
  name: string
  client?: string
  size?: "sm" | "default"
  variant?: "ghost" | "outline"
  label?: string
  /** Paid by card: the expert moves it only to a time at least a day away. */
  paidNotice?: boolean
  onMoved?: (start: string) => void
}) {
  const t = useTranslations("guest.move")
  const locale = useLocale()
  const router = useRouter()
  const { toast } = useToast()
  const supabase = useMemo(() => createClient(), [])
  const written = locale === "en" ? undefined : dateLocale(locale)

  const [open, setOpen] = useState(false)
  const [zone, setZone] = useState("UTC")
  const [times, setTimes] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [date, setDate] = useState("")
  const [time, setTime] = useState("")
  const [saving, setSaving] = useState(false)

  const when = useCallback(
    (iso: string) => formatInZone(iso, zone, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, written),
    [written, zone],
  )
  const dayText = (key: string) => formatInZone(`${key}T12:00:00Z`, "UTC", { weekday: "short", day: "numeric", month: "short" }, written)
  const clock = (iso: string) => formatInZone(iso, zone, { hour: "2-digit", minute: "2-digit" }, written)

  const load = useCallback(async () => {
    setFailed(false)
    setTimes(null)
    const from = new Date(Date.now() - 86_400_000)
    const { data, error } = await supabase.rpc("move_times", {
      p_booking_id: bookingId,
      p_from: `${from.getFullYear()}-${pad(from.getMonth() + 1)}-${pad(from.getDate())}`,
      p_days: 62,
    })
    if (error) {
      console.error("Could not load times to move to", error)
      setFailed(true)
      return
    }
    setTimes(((data ?? []) as { starts_at: string }[]).map((row) => new Date(row.starts_at).toISOString()))
  }, [bookingId, supabase])

  // On opening: the viewer's zone, and either the open times (client) or the booking's own date and time (expert).
  useEffect(() => {
    if (!open) return
    const own = browserTimeZone()
    setZone(own)
    setPicked(null)
    if (side === "client") {
      void load()
    } else {
      const at = new Date(scheduledAt)
      setDate(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`)
      setTime(`${pad(at.getHours())}:${pad(at.getMinutes())}`)
    }
  }, [open, side, scheduledAt, load])

  const byDay = useMemo(() => {
    const days = new Map<string, string[]>()
    for (const iso of times ?? []) {
      const key = dayKeyInZone(iso, zone)
      days.set(key, [...(days.get(key) ?? []), iso])
    }
    return days
  }, [times, zone])

  useEffect(() => {
    if (byDay.size > 0 && (!day || !byDay.has(day))) setDay([...byDay.keys()][0])
  }, [byDay, day])

  // The expert's pick, in their browser's zone.
  const typed = date && time ? new Date(`${date}T${time}`) : null
  const start = side === "client" ? picked : typed && !Number.isNaN(typed.getTime()) ? typed.toISOString() : null
  const sameTime = start !== null && new Date(start).getTime() === new Date(scheduledAt).getTime()
  const tooSoon = side === "expert" && paidNotice && start !== null && new Date(start).getTime() < Date.now() + PAID_NOTICE_HOURS * 3_600_000

  const move = async () => {
    if (!start || sameTime || tooSoon) return
    setSaving(true)
    try {
      const response = await fetch("/api/bookings/move", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(token ? { token, start } : { id: bookingId, start }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        const detail = typeof result?.detail === "string" ? result.detail : ""
        toast({
          title: t("failedTitle"),
          description:
            result?.error === "slot-taken"
              ? t("taken")
              : result?.error === "not-now" || result?.error === "slot-invalid"
                ? (locale === "en" && detail) || t("notNow")
                : t("generic"),
          variant: "destructive",
        })
        if (result?.error === "slot-taken" && side === "client") {
          setPicked(null)
          void load()
        }
        return
      }
      setOpen(false)
      toast({ title: t("doneTitle"), description: t("doneText", { when: when(start) }) })
      onMoved?.(start)
      router.refresh()
    } catch {
      toast({ title: t("failedTitle"), description: t("connection"), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  const dayTimes = day ? (byDay.get(day) ?? []) : []

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size}>
          <CalendarClock aria-hidden />
          {label ?? t("button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("title", { meeting })}</DialogTitle>
          <DialogDescription>
            {side === "client" ? t("textClient", { name, hours: 24 }) : t("textExpert", { client })}
          </DialogDescription>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">{t("now", { when: when(scheduledAt) })}</p>

        {side === "client" ? (
          times === null && !failed ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
              {t("loading")}
            </p>
          ) : failed ? (
            <div className="flex flex-wrap items-center gap-3 py-4 text-sm">
              <span className="text-muted-foreground">{t("failed")}</span>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                <RotateCcw aria-hidden />
                {t("retry")}
              </Button>
            </div>
          ) : byDay.size === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">{t("none", { name })}</p>
          ) : (
            <div className="space-y-4">
              <div role="radiogroup" aria-label={t("pickDay")} className="flex gap-2 overflow-x-auto pb-1">
                {[...byDay.keys()].map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={key === day}
                    onClick={() => setDay(key)}
                    className={cn(
                      "shrink-0 rounded-lg border-[1.5px] px-3 py-2 text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring first-letter:uppercase",
                      key === day ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input hover:border-brand",
                    )}
                  >
                    {dayText(key)}
                  </button>
                ))}
              </div>
              <div role="radiogroup" aria-label={t("pickTime")} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {dayTimes.map((iso) => (
                  <button
                    key={iso}
                    type="button"
                    role="radio"
                    aria-checked={iso === picked}
                    onClick={() => setPicked(iso)}
                    className={cn(
                      "rounded-lg border-[1.5px] py-2 text-sm font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      iso === picked ? "border-brand bg-brand text-brand-foreground" : "border-input hover:border-brand",
                    )}
                  >
                    {clock(iso)}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("zone", { zone: zone.replace(/_/g, " ") })}</p>
            </div>
          )
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`move-date-${bookingId}`}>{t("date")}</Label>
              <Input id={`move-date-${bookingId}`} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`move-time-${bookingId}`}>{t("time")}</Label>
              <Input id={`move-time-${bookingId}`} type="time" step={300} value={time} onChange={(event) => setTime(event.target.value)} />
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {t("zoneLength", { zone: zone.replace(/_/g, " "), minutes: durationMinutes })}
            </p>
            {paidNotice && (
              <p className={cn("text-sm sm:col-span-2", tooSoon ? "font-medium text-destructive" : "text-muted-foreground")}>
                {t("paidNotice", { hours: PAID_NOTICE_HOURS, client })}
              </p>
            )}
          </div>
        )}

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-sm font-medium tabular-nums" aria-live="polite">
            {start && !sameTime ? t("newTime", { when: when(start) }) : ""}
          </p>
          <Button onClick={() => void move()} disabled={!start || sameTime || tooSoon || saving}>
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {saving ? t("moving") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
