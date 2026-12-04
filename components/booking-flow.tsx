"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, Clock, Globe, LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { fieldWords } from "@/lib/expert-field"
import { FREE_CANCEL_HOURS, SERVICE_FEE_CENTS, formatCents } from "@/lib/payouts"
import {
  addDays,
  browserTimeZone,
  dayKeyInZone,
  durationLabel,
  formatInZone,
  timeZones,
  zoneLabel,
  type ConfirmMode,
  type Service,
} from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface BookingFlowProps {
  expert: {
    id: string
    /** A first name, or "the tutor". */
    name: string
    field: string
    confirmMode: ConfirmMode
    isAvailable: boolean
    horizonDays: number
  }
  services: Service[]
  /** The lesson type the link named, if it named one. */
  initialServiceId: string | null
  /** Card prices are charged here; otherwise a price is settled directly. */
  takesPayment: boolean
  viewer: { name: string; email: string; owner: boolean } | null
  /** Emails about bookings are sent here. When they are not, the page must not promise one. */
  emails: boolean
}

const pad = (n: number) => String(n).padStart(2, "0")
/** A calendar cell as "2026-12-24". The cells are plain dates; which instants fall on them depends on the zone picked. */
const cellKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const monthKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
const cellDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y, m - 1, d)
}

/**
 * Booking, in three steps on one panel: what, when, who. Open times come from
 * the database for the month on screen and are shown in the visitor's zone.
 */
export function BookingFlow({ expert, services, initialServiceId, takesPayment, viewer, emails }: BookingFlowProps) {
  const router = useRouter()
  const { toast } = useToast()
  const supabase = useMemo(() => createClient(), [])
  const words = fieldWords(expert.field)

  const [mounted, setMounted] = useState(false)
  const [zone, setZone] = useState("UTC")
  const [zones, setZones] = useState<string[]>([])
  const [serviceId, setServiceId] = useState<string | null>(
    initialServiceId ?? (services.length === 1 ? services[0].id : null),
  )
  const [month, setMonth] = useState<Date>(() => new Date())
  /** Open times by "<service>:<month>", as instants. */
  const [loaded, setLoaded] = useState<Record<string, string[]>>({})
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [form, setForm] = useState({ name: "", email: "", contact: "", note: "", website: "" })
  const [submitting, setSubmitting] = useState(false)
  const skippedEmptyMonth = useRef(false)

  const service = services.find((s) => s.id === serviceId) ?? null
  const online = service !== null && service.pay_online && service.price_cents > 0 && takesPayment
  const instant = expert.confirmMode === "instant"

  useEffect(() => {
    const own = browserTimeZone()
    setZone(own)
    setZones([...new Set([own, ...timeZones()])].sort())
    setMounted(true)
  }, [])

  // The furthest month worth showing: nothing is offered past the expert's horizon.
  const lastMonth = useMemo(() => {
    const end = new Date()
    end.setDate(end.getDate() + expert.horizonDays)
    return end
  }, [expert.horizonDays])

  const load = useCallback(
    async (forService: string, forMonth: Date, force = false) => {
      const key = `${forService}:${monthKey(forMonth)}`
      if (!force && loaded[key]) return
      setLoading(true)
      setLoadFailed(false)
      // A day either side of the month: the visitor's zone and the expert's can be a day apart.
      const from = addDays(`${monthKey(forMonth)}-01`, -1)
      const { data, error } = await supabase.rpc("open_times", {
        p_expert_id: expert.id,
        p_service_id: forService,
        p_from: from,
        p_days: 34,
      })
      setLoading(false)
      if (error) {
        console.error("Could not load open times", error)
        setLoadFailed(true)
        return
      }
      const times = ((data ?? []) as { starts_at: string }[]).map((row) => new Date(row.starts_at).toISOString())
      setLoaded((prev) => ({ ...prev, [key]: times }))
    },
    [expert.id, loaded, supabase],
  )

  useEffect(() => {
    if (mounted && serviceId) void load(serviceId, month)
  }, [mounted, serviceId, month, load])

  /** Every open time loaded for this lesson type, grouped by the day it falls on in the zone picked. */
  const byDay = useMemo(() => {
    const days = new Map<string, string[]>()
    if (!serviceId) return days
    const seen = new Set<string>()
    for (const [key, times] of Object.entries(loaded)) {
      if (!key.startsWith(`${serviceId}:`)) continue
      for (const iso of times) {
        if (seen.has(iso)) continue
        seen.add(iso)
        const dayKey = dayKeyInZone(iso, zone)
        days.set(dayKey, [...(days.get(dayKey) ?? []), iso])
      }
    }
    for (const times of days.values()) times.sort()
    return days
  }, [loaded, serviceId, zone])

  const monthLoaded = serviceId ? loaded[`${serviceId}:${monthKey(month)}`] : undefined

  // Land on the first day that has a time. If this month has none left, look at the next once.
  useEffect(() => {
    if (!serviceId || !monthLoaded || start) return
    const inMonth = [...byDay.keys()].filter((key) => key.startsWith(monthKey(month))).sort()
    if (day && byDay.has(day)) return
    if (inMonth.length > 0) {
      setDay(inMonth[0])
    } else if (!skippedEmptyMonth.current && monthKey(month) === monthKey(new Date()) && monthKey(lastMonth) !== monthKey(month)) {
      skippedEmptyMonth.current = true
      setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
    } else {
      setDay(null)
    }
  }, [byDay, day, lastMonth, month, monthLoaded, serviceId, start])

  // Each step replaces the last in the same panel; bring its top back into view when it is off screen.
  const step = !serviceId ? "what" : !start ? "when" : "who"
  const firstStep = useRef(true)
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    const panel = document.getElementById("book")
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [step])

  const chooseService = (id: string | null) => {
    setServiceId(id)
    setDay(null)
    setStart(null)
    skippedEmptyMonth.current = false
    setMonth(new Date())
  }

  const priceText = (s: Service) =>
    s.price_cents === 0
      ? "Free"
      : s.pay_online && takesPayment
        ? formatCents(s.price_cents)
        : `${formatCents(s.price_cents)}, paid directly`

  const guest = viewer === null
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())
  const canSubmit = !submitting && !viewer?.owner && (guest ? form.name.trim().length > 0 && emailOk : true)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!service || !start || !canSubmit) return
    setSubmitting(true)
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expertId: expert.id,
          serviceId: service.id,
          start,
          name: form.name,
          email: form.email,
          contact: form.contact,
          note: form.note,
          website: form.website,
        }),
      })
      const result = await response.json().catch(() => null)

      if (!response.ok) {
        if (result?.error === "slot-taken") {
          toast({ title: "That time has just been taken", description: "Pick another one.", variant: "destructive" })
          setStart(null)
          void load(service.id, month, true)
        } else if (result?.error === "limit" || result?.error === "slot-invalid" || result?.error === "invalid") {
          toast({
            title: "Couldn't book that",
            description: result.detail || "Check what you entered and try again.",
            variant: "destructive",
          })
        } else if (result?.error === "payment-unavailable") {
          toast({
            title: "Card payments are not available right now",
            description: "Nothing was booked. Try again in a few minutes.",
            variant: "destructive",
          })
        } else {
          toast({ title: "Couldn't book that", description: "Nothing was booked. Try again in a moment.", variant: "destructive" })
        }
        setSubmitting(false)
        return
      }

      // Paid by card: on to Stripe. Otherwise straight to the booking's own page.
      if (result.checkoutUrl) window.location.href = result.checkoutUrl
      else router.push(`/b/${result.token}`)
    } catch {
      toast({ title: "Couldn't book that", description: "Check your connection and try again.", variant: "destructive" })
      setSubmitting(false)
    }
  }

  /* ───────── nothing to book ───────── */
  if (!expert.isAvailable || services.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {expert.name} is not taking bookings right now. Check back later.
      </p>
    )
  }

  if (!mounted) {
    return (
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-2/3" />
      </div>
    )
  }

  /* ───────── 1. what ───────── */
  if (!service) {
    return (
      <div>
        <p className="type-overline">Pick a {words.meeting}</p>
        <ul className="mt-2 space-y-2">
          {services.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => chooseService(s.id)}
                className="flex w-full items-center gap-3 rounded-lg border border-input bg-card p-3.5 text-left transition-colors duration-150 hover:border-brand hover:bg-brand-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {s.name}
                    {s.newcomers_only && <Badge variant="brand">First booking</Badge>}
                  </span>
                  <span className="mt-0.5 block text-[0.8125rem] leading-5 text-muted-foreground">
                    {durationLabel(s.duration_minutes)} · <span className="type-figure text-foreground">{priceText(s)}</span>
                  </span>
                  {s.description && (
                    <span className="mt-1 block text-[0.8125rem] leading-5 text-muted-foreground">{s.description}</span>
                  )}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const chosen = (
    <div className="flex items-start justify-between gap-3 rounded-lg bg-brand-soft p-3.5 text-brand-soft-foreground">
      <div className="min-w-0">
        <p className="font-medium">{service.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.8125rem] leading-5">
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" aria-hidden />
            {durationLabel(service.duration_minutes)}
          </span>
          <span className="type-figure">{priceText(service)}</span>
        </p>
      </div>
      {services.length > 1 && (
        <button
          type="button"
          onClick={() => chooseService(null)}
          className="shrink-0 rounded-sm text-[0.8125rem] font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Change
        </button>
      )}
    </div>
  )

  /* ───────── 2. when ───────── */
  if (!start) {
    const times = day ? (byDay.get(day) ?? []) : []
    const nothingAtAll = monthLoaded !== undefined && byDay.size === 0 && !loading

    return (
      <div className="space-y-4">
        {chosen}

        <div className="rounded-lg border">
          <Calendar
            mode="single"
            month={month}
            onMonthChange={setMonth}
            fromMonth={new Date()}
            toMonth={lastMonth}
            selected={day ? cellDate(day) : undefined}
            onSelect={(date) => date && setDay(cellKey(date))}
            disabled={(date) => !byDay.has(cellKey(date))}
            modifiers={{ open: (date) => byDay.has(cellKey(date)) }}
            modifiersClassNames={{ open: "font-semibold" }}
            showOutsideDays={false}
            className="mx-auto w-fit"
            classNames={{
              head_cell: "w-10 rounded-md text-[0.8rem] font-normal text-muted-foreground",
              cell: "relative size-10 p-0 text-center text-sm",
              day: "size-10 rounded-md p-0 font-normal transition-colors hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:opacity-100",
              day_selected: "bg-brand font-semibold text-brand-foreground hover:bg-brand",
              day_today: "underline underline-offset-4",
              day_disabled: "text-muted-foreground/50 hover:bg-transparent",
            }}
          />
        </div>

        <div>
          <p className="type-overline flex items-center gap-2" aria-live="polite">
            {day
              ? formatInZone(`${day}T12:00:00Z`, "UTC", { weekday: "long", day: "numeric", month: "long" })
              : "Open times"}
            {loading && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
          </p>
          {times.length > 0 ? (
            <ul className="mt-2 grid grid-cols-3 gap-2">
              {times.map((iso) => (
                <li key={iso}>
                  <button
                    type="button"
                    onClick={() => setStart(iso)}
                    className="h-11 w-full rounded-md border border-input bg-card text-sm font-medium tabular-nums transition-colors duration-150 hover:border-brand hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {formatInZone(iso, zone, { hour: "numeric", minute: "2-digit" })}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              {loadFailed ? (
                <>
                  The times didn&apos;t load.{" "}
                  <button
                    type="button"
                    onClick={() => load(service.id, month, true)}
                    className="font-medium text-brand underline-offset-4 hover:underline"
                  >
                    Try again
                  </button>
                </>
              ) : loading || monthLoaded === undefined ? (
                "Looking for open times…"
              ) : nothingAtAll ? (
                `${expert.name} has no open times right now. Check back later.`
              ) : (
                "Nothing open this month. Try the next one."
              )}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
          <Globe className="size-3.5 shrink-0" aria-hidden />
          <label htmlFor="booking-zone" className="shrink-0">
            Times are in
          </label>
          <select
            id="booking-zone"
            value={zone}
            onChange={(e) => {
              setZone(e.target.value)
              setDay(null)
            }}
            className="min-w-0 flex-1 truncate rounded-sm bg-transparent py-1 font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {zones.map((name) => (
              <option key={name} value={name}>
                {zoneLabel(name)}
              </option>
            ))}
          </select>
        </div>
      </div>
    )
  }

  /* ───────── 3. who ───────── */
  const end = new Date(new Date(start).getTime() + service.duration_minutes * 60_000).toISOString()
  const total = service.price_cents + SERVICE_FEE_CENTS

  return (
    <form onSubmit={submit} className="space-y-4">
      {chosen}

      <div className="flex items-start justify-between gap-3 rounded-lg border p-3.5">
        <div className="min-w-0">
          <p className="font-medium">{formatInZone(start, zone, { weekday: "long", day: "numeric", month: "long" })}</p>
          <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
            <span className="tabular-nums">
              {formatInZone(start, zone, { hour: "numeric", minute: "2-digit" })} –{" "}
              {formatInZone(end, zone, { hour: "numeric", minute: "2-digit" })}
            </span>
            , {zone.replace(/_/g, " ")} time
          </p>
        </div>
        <button
          type="button"
          onClick={() => setStart(null)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[0.8125rem] font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="size-3.5" aria-hidden />
          Change
        </button>
      </div>

      {viewer?.owner ? (
        <p role="status" className="rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
          This is your own page, as your {words.client}s see it. You can&apos;t book yourself: send them the link instead.
        </p>
      ) : guest ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="booking-name">Your name</Label>
            <Input
              id="booking-name"
              autoComplete="name"
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="booking-email">Email</Label>
            <Input
              id="booking-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              maxLength={254}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              aria-describedby="booking-email-help"
            />
            <p id="booking-email-help" className="text-[0.8125rem] leading-5 text-muted-foreground">
              {emails
                ? "We send the link to your booking here. No account is needed."
                : "No account is needed. The next page is your booking: keep its link."}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Booking as <span className="font-medium text-foreground">{viewer.name || viewer.email}</span>
        </p>
      )}

      {!viewer?.owner && (
        <>
          <div className="space-y-2">
            <Label htmlFor="booking-contact">
              Phone or messenger <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="booking-contact"
              maxLength={120}
              placeholder="Telegram, WhatsApp…"
              value={form.contact}
              onChange={(e) => setForm({ ...form, contact: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="booking-note">
              Anything {expert.name} should know <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="booking-note"
              rows={3}
              maxLength={2000}
              placeholder={words.topicExample}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </div>
          {/* Not for people: left empty by anyone who can see the page. */}
          <div className="hidden" aria-hidden>
            <label htmlFor="booking-website">Website</label>
            <input
              id="booking-website"
              tabIndex={-1}
              autoComplete="off"
              value={form.website}
              onChange={(e) => setForm({ ...form, website: e.target.value })}
            />
          </div>

          {service.price_cents > 0 && (
            <dl className="space-y-1.5 border-t pt-4 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">
                  {service.name}, {durationLabel(service.duration_minutes)}
                </dt>
                <dd className="type-figure">{formatCents(service.price_cents)}</dd>
              </div>
              {online ? (
                <>
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">Service fee</dt>
                    <dd className="type-figure">{formatCents(SERVICE_FEE_CENTS)}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 border-t pt-2">
                    <dt className="font-medium">Total</dt>
                    <dd className="type-figure text-lg">{formatCents(total)}</dd>
                  </div>
                </>
              ) : (
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  You pay {expert.name} directly. They tell you how once you are booked.
                </p>
              )}
            </dl>
          )}

          <Button type="submit" variant="pen" size="lg" className="w-full" disabled={!canSubmit}>
            {submitting && <LoaderCircle className="animate-spin" aria-hidden />}
            {submitting
              ? "One moment…"
              : online
                ? instant
                  ? `Pay ${formatCents(total)} and book`
                  : `Hold ${formatCents(total)} and send the request`
                : instant
                  ? "Book"
                  : "Send the request"}
          </Button>

          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            {online
              ? instant
                ? `You pay on Stripe's page. Cancel up to ${FREE_CANCEL_HOURS} hours before the start and the price comes back; the ${formatCents(SERVICE_FEE_CENTS)} service fee does not.`
                : `Your card is held on Stripe's page and charged only if ${expert.name} confirms. After that you can cancel up to ${FREE_CANCEL_HOURS} hours before the start and get the price back; the ${formatCents(SERVICE_FEE_CENTS)} service fee is not refunded.`
              : instant
                ? "Your time is confirmed as soon as you book."
                : `${expert.name} confirms each request. ${emails ? "You hear back by email." : "Their answer shows on your booking's page."}`}
          </p>
        </>
      )}
    </form>
  )
}
