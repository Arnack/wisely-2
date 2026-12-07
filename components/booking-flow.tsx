"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, CalendarDays, ChevronLeft, Globe, LoaderCircle, RotateCcw, Video } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { BRAND } from "@/lib/brand"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { useCalendarLocale } from "@/lib/i18n-calendar"
import { durationText } from "@/lib/i18n-format"
import { PACKAGE_MONTHS, offPercent, packageLessonCents, readOffers } from "@/lib/packages"
import { FREE_CANCEL_HOURS, SERVICE_FEE_CENTS, formatCents } from "@/lib/payouts"
import {
  addDays,
  browserTimeZone,
  dayKeyInZone,
  formatInZone,
  timeZones,
  zoneLabel,
  type CallPlace,
  type ConfirmMode,
  type Service,
} from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface BookingFlowProps {
  expert: {
    id: string
    /** A first name, or "the tutor". */
    name: string
    /** The full name, for the summary. */
    fullName: string
    field: string
    confirmMode: ConfirmMode
    isAvailable: boolean
    horizonDays: number
    callPlace: CallPlace
  }
  services: Service[]
  /** The lesson type the link named, if it named one. */
  initialServiceId: string | null
  /** Card prices are charged here; otherwise a price is settled directly. */
  takesPayment: boolean
  viewer: { name: string; email: string; owner: boolean } | null
  /** Emails about bookings are sent here. When they are not, the page must not promise one. */
  emails: boolean
  /** The visitor's own packages with this expert: a lesson can be booked from one instead of paid for. */
  ownPackages?: { id: string; serviceId: string | null; left: number; expiresAt: string | null }[]
  /**
   * Booking the next lesson from a package, on the package's own page: its one
   * lesson type, its link, nothing to pay, and only times before it runs out.
   */
  fromPackage?: { token: string; left: number; expiresAt: string | null } | null
}

/** One of the ways to pay for the lesson picked: one row of a radio group. */
function Choice({
  on,
  onSelect,
  title,
  detail,
  figure,
}: {
  on: boolean
  onSelect: () => void
  title: string
  detail?: string
  figure: string
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onSelect}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-lg border-[1.5px] px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand hover:bg-brand-soft/40",
      )}
    >
      <span aria-hidden className={cn("size-4 shrink-0 rounded-full bg-card", on ? "border-[5px] border-brand" : "border-[1.5px] border-input")} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-5">{title}</span>
        {detail && <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>{detail}</span>}
      </span>
      <span className="type-figure shrink-0">{figure}</span>
    </button>
  )
}

const pad = (n: number) => String(n).padStart(2, "0")
/** A calendar cell as "2026-12-24". The cells are plain dates; which instants fall on them depends on the zone picked. */
const cellKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const monthKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
const cellDate = (key: string) => {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y, m - 1, d)
}

/** The heading of one of the three choices: its number, then what to pick. */
function StepHeading({ n, children, aside }: { n: number; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <h3 className="flex items-center gap-2.5 text-sm font-semibold leading-5">
        <span
          aria-hidden
          className="flex size-[1.375rem] items-center justify-center rounded-full bg-foreground text-xs tabular-nums text-background"
        >
          {n}
        </span>
        {children}
      </h3>
      {aside}
    </div>
  )
}

/**
 * Booking on one panel. What, which day and what time are picked side by side
 * and stay on screen together, so changing one never hides the others; the
 * person's details follow on a second step. Open times come from the database
 * for the month on screen and are shown in the visitor's zone.
 */
export function BookingFlow({
  expert,
  services,
  initialServiceId,
  takesPayment,
  viewer,
  emails,
  ownPackages = [],
  fromPackage = null,
}: BookingFlowProps) {
  const router = useRouter()
  const { toast } = useToast()
  const supabase = useMemo(() => createClient(), [])
  const t = useTranslations("booking.flow")
  const common = useTranslations("common")
  const locale = useLocale()
  const field = fieldArgs(expert.field)
  // English is written the browser's own way, as before; another language, that language's way.
  const written = locale === "en" ? undefined : dateLocale(locale)
  const calendarLocale = useCalendarLocale(locale)

  const [mounted, setMounted] = useState(false)
  const [zone, setZone] = useState("UTC")
  const [zones, setZones] = useState<string[]>([])
  /** Whether the visitor's own language writes times as 4:00 pm; they can switch. */
  const [twelveHour, setTwelveHour] = useState(false)
  const [serviceId, setServiceId] = useState<string | null>(initialServiceId ?? services[0]?.id ?? null)
  const [month, setMonth] = useState<Date>(() => new Date())
  /** Open times by "<service>:<month>", as instants. */
  const [loaded, setLoaded] = useState<Record<string, string[]>>({})
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [step, setStep] = useState<"pick" | "details">("pick")
  const [form, setForm] = useState({ name: "", email: "", contact: "", note: "", website: "" })
  const [submitting, setSubmitting] = useState(false)
  const skippedEmptyMonth = useRef(false)

  const service = services.find((s) => s.id === serviceId) ?? null
  const online = service !== null && service.pay_online && service.price_cents > 0 && takesPayment && !fromPackage
  const instant = expert.confirmMode === "instant"

  // How the lesson is paid for: one lesson (1), a package of that many, or a lesson from the visitor's own package.
  const [choice, setChoice] = useState<number | "own">(1)
  const offers = service && online && !service.newcomers_only ? readOffers(service.packages) : []
  const own = service
    ? ownPackages.find(
        (pack) => pack.serviceId === service.id && pack.left > 0 && (!pack.expiresAt || !start || start < pack.expiresAt),
      )
    : undefined
  const offer = typeof choice === "number" ? (offers.find((o) => o.lessons === choice) ?? null) : null
  const usingOwn = choice === "own" && own !== undefined
  // Nothing to pay: the lesson comes out of a package.
  const prepaid = fromPackage !== null || usingOwn
  // A package of their own is offered first; otherwise one lesson.
  useEffect(() => {
    setChoice(own ? "own" : 1)
    // Only when the lesson type changes, or a package of their own becomes usable or not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, own?.id])

  useEffect(() => {
    const own = browserTimeZone()
    setZone(own)
    setZones([...new Set([own, ...timeZones()])].sort())
    try {
      setTwelveHour(new Intl.DateTimeFormat(written, { hour: "numeric" }).resolvedOptions().hour12 === true)
    } catch {
      // The default stays.
    }
    setMounted(true)
    // Once, on arrival: the language of a page does not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const clock = useCallback(
    (iso: string) =>
      formatInZone(iso, zone, twelveHour ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, written),
    [twelveHour, zone, written],
  )
  /** A day, written out: "Monday, 7 December" or "Mon, 7 Dec". */
  const dayText = (iso: string, inZone: string, length: "long" | "short") =>
    formatInZone(iso, inZone, { weekday: length, day: "numeric", month: length }, written)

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
        // A package's lessons are booked before it runs out.
        if (fromPackage?.expiresAt && iso >= new Date(fromPackage.expiresAt).toISOString()) continue
        seen.add(iso)
        const dayKey = dayKeyInZone(iso, zone)
        days.set(dayKey, [...(days.get(dayKey) ?? []), iso])
      }
    }
    for (const times of days.values()) times.sort()
    return days
  }, [loaded, serviceId, zone, fromPackage?.expiresAt])

  const monthLoaded = serviceId ? loaded[`${serviceId}:${monthKey(month)}`] : undefined

  // Keep what is picked true to what is open. A time picked for one lesson may not be open for
  // another, which can be longer; then it is let go. With no day picked, land on the first that
  // has a time, and if this month has none left, look at the next once.
  useEffect(() => {
    if (!serviceId || !monthLoaded) return
    if (start) {
      const startDay = dayKeyInZone(start, zone)
      if (byDay.get(startDay)?.includes(start)) {
        if (day !== startDay) setDay(startDay)
        return
      }
      setStart(null)
      setStep("pick")
    }
    if (day && byDay.has(day)) return
    const inMonth = [...byDay.keys()].filter((key) => key.startsWith(monthKey(month))).sort()
    if (inMonth.length > 0) {
      setDay(inMonth[0])
    } else if (!skippedEmptyMonth.current && monthKey(month) === monthKey(new Date()) && monthKey(lastMonth) !== monthKey(month)) {
      skippedEmptyMonth.current = true
      setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
    } else {
      setDay(null)
    }
  }, [byDay, day, lastMonth, month, monthLoaded, serviceId, start, zone])

  // The details replace the three choices in the same panel; bring its top back into view when it is off screen.
  const firstStep = useRef(true)
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    const panel = document.getElementById("book")
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [step])

  const chooseService = (id: string) => {
    if (id === serviceId) return
    // The day and the time stay picked while the new lesson's times load; the check above drops them if they are not open for it.
    skippedEmptyMonth.current = false
    setServiceId(id)
  }

  const chooseDay = (key: string) => {
    setDay(key)
    if (start && dayKeyInZone(start, zone) !== key) setStart(null)
  }

  const priceText = (s: Service) =>
    s.price_cents === 0
      ? common("price.free")
      : s.pay_online && takesPayment
        ? formatCents(s.price_cents)
        : t("paidDirectly", { price: formatCents(s.price_cents) })

  // From a package's own page the package knows who it is: no name or address to give.
  const guest = viewer === null && !fromPackage
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())
  const canSubmit = !submitting && !viewer?.owner && (guest ? form.name.trim().length > 0 && emailOk : true)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!service || !start || !canSubmit) return
    setSubmitting(true)
    try {
      const response = prepaid
        ? await fetch("/api/packages/book", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...(fromPackage ? { token: fromPackage.token } : { packageId: own?.id }),
              start,
              note: form.note,
            }),
          })
        : await fetch("/api/bookings", {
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
              lessons: offer?.lessons ?? null,
            }),
          })
      const result = await response.json().catch(() => null)

      if (!response.ok) {
        if (result?.error === "slot-taken") {
          toast({ title: t("toast.takenTitle"), description: t("toast.takenText"), variant: "destructive" })
          setStart(null)
          setStep("pick")
          void load(service.id, month, true)
        } else if (
          result?.error === "limit" ||
          result?.error === "slot-invalid" ||
          result?.error === "invalid" ||
          result?.error === "not-now"
        ) {
          toast({
            title: t("toast.failedTitle"),
            // What the server says is in English; in another language the plain advice is clearer than that.
            description: (locale === "en" && result.detail) || t("toast.checkEntered"),
            variant: "destructive",
          })
        } else if (result?.error === "payment-unavailable") {
          toast({ title: t("toast.cardsTitle"), description: t("toast.cardsText"), variant: "destructive" })
        } else {
          toast({ title: t("toast.failedTitle"), description: t("toast.nothingBooked"), variant: "destructive" })
        }
        setSubmitting(false)
        return
      }

      // Paid by card: on to Stripe. Otherwise straight to the booking's own page.
      if (result.checkoutUrl) window.location.href = result.checkoutUrl
      else router.push(`/b/${result.token}`)
    } catch {
      toast({ title: t("toast.failedTitle"), description: t("toast.connection"), variant: "destructive" })
      setSubmitting(false)
    }
  }

  /* ───────── nothing to book ───────── */
  if (!expert.isAvailable || services.length === 0) {
    return (
      <p className="p-5 text-sm text-muted-foreground sm:p-6">
        {t("closed", { name: expert.name })}
      </p>
    )
  }

  if (!mounted) {
    return (
      <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-3" aria-hidden>
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    )
  }

  const end = service && start ? new Date(new Date(start).getTime() + service.duration_minutes * 60_000).toISOString() : null
  const each = service && offer ? packageLessonCents(service.price_cents, offer.off_bps) : 0
  const total = service ? (offer ? each * offer.lessons : service.price_cents) + SERVICE_FEE_CENTS : 0
  const left = fromPackage?.left ?? own?.left ?? 0
  const zoneName = zone.replace(/_/g, " ").split("/").pop() ?? zone

  /* ───────── 2. who: the summary on one side, the form on the other ───────── */
  if (step === "details" && service && start && end) {
    const refundBy = new Date(new Date(start).getTime() - FREE_CANCEL_HOURS * 3_600_000).toISOString()
    const refundOpen = new Date(refundBy).getTime() > Date.now()

    return (
      <div className="grid grid-cols-1 gap-px bg-border md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="min-w-0 bg-background p-5 sm:p-6">
          <button
            type="button"
            onClick={() => setStep("pick")}
            className="-ml-1 inline-flex min-h-9 items-center gap-0.5 rounded-sm text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {t("change", { meeting: field.meeting })}
          </button>

          <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">{t("youAreBooking", { name: expert.fullName || expert.name })}</p>
          <h3 className="type-h2 mt-1">
            {t("serviceLine", { service: service.name, duration: durationText(common, service.duration_minutes) })}
          </h3>

          <dl className="mt-4 space-y-3.5 text-sm">
            <div className="flex gap-3">
              <dt className="mt-0.5 shrink-0 text-brand">
                <CalendarDays className="size-4" aria-hidden />
                <span className="sr-only">{t("when")}</span>
              </dt>
              <dd>
                {/* Some languages write a weekday small; alone on a line it starts with a capital all the same. */}
                <span className="block font-medium first-letter:uppercase">{dayText(start, zone, "long")}</span>
                <span className="block tabular-nums text-muted-foreground">{t("timeRange", { start: clock(start), end: clock(end), zone: zoneName })}</span>
              </dd>
            </div>
            <div className="flex gap-3">
              <dt className="mt-0.5 shrink-0 text-brand">
                <Video className="size-4" aria-hidden />
                <span className="sr-only">{t("where")}</span>
              </dt>
              <dd>
                {expert.callPlace === "room" ? (
                  <>
                    <span className="block font-medium">{t("room", { brand: BRAND.name })}</span>
                    <span className="block text-muted-foreground">{t("roomText")}</span>
                  </>
                ) : (
                  <>
                    <span className="block font-medium">{t("ownLink", { name: expert.name })}</span>
                    <span className="block text-muted-foreground">{t("ownLinkText")}</span>
                  </>
                )}
              </dd>
            </div>
          </dl>

          {!fromPackage && (offers.length > 0 || own) && (
            <div role="radiogroup" aria-label={t("package.choose", { meeting: field.meeting })} className="mt-5 space-y-2 border-t pt-4">
              <p className="text-sm font-medium">{t("package.choose", { meeting: field.meeting })}</p>
              {own && (
                <Choice
                  on={choice === "own"}
                  onSelect={() => setChoice("own")}
                  title={t("package.useOwn")}
                  detail={t("package.ownLeft", { meeting: field.meeting, left: own.left })}
                  figure={t("package.nothingToPay")}
                />
              )}
              <Choice on={choice === 1} onSelect={() => setChoice(1)} title={t("package.single", { meeting: field.meeting })} figure={formatCents(service.price_cents)} />
              {offers.map((o) => {
                const price = packageLessonCents(service.price_cents, o.off_bps)
                return (
                  <Choice
                    key={o.lessons}
                    on={choice === o.lessons}
                    onSelect={() => setChoice(o.lessons)}
                    title={t("package.size", { meeting: field.meeting, lessons: o.lessons })}
                    detail={
                      o.off_bps > 0
                        ? t("package.eachOff", { price: formatCents(price), off: offPercent(o.off_bps) })
                        : t("package.each", { price: formatCents(price) })
                    }
                    figure={formatCents(price * o.lessons)}
                  />
                )
              })}
            </div>
          )}

          {prepaid ? (
            <dl className="mt-5 space-y-2 border-t pt-4 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">{t("package.fromYours")}</dt>
                <dd className="type-figure">{t("package.nothingToPay")}</dd>
              </div>
              <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                {t("package.leftAfter", { meeting: field.meeting, left: Math.max(left - 1, 0) })}
              </p>
            </dl>
          ) : service.price_cents > 0 ? (
            <dl className="mt-5 space-y-2 border-t pt-4 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-muted-foreground">
                  {offer ? t("package.lines", { lessons: offer.lessons, name: service.name }) : service.name}
                </dt>
                <dd className="type-figure">{formatCents(offer ? each * offer.lessons : service.price_cents)}</dd>
              </div>
              {online ? (
                <>
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">{t("serviceFee")}</dt>
                    <dd className="type-figure">{formatCents(SERVICE_FEE_CENTS)}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 border-t pt-2.5">
                    <dt className="font-medium">{t("total")}</dt>
                    <dd className="type-figure text-[1.375rem] leading-7">{formatCents(total)}</dd>
                  </div>
                </>
              ) : (
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {t("payDirect", { name: expert.name })}
                </p>
              )}
            </dl>
          ) : (
            <p className="mt-5 border-t pt-4 text-sm">
              <span className="type-figure">{common("price.free")}</span>
            </p>
          )}

          {(online || prepaid) && (
            <p className="mt-4 flex items-start gap-2 rounded-lg bg-brand-soft p-3 text-[0.8125rem] leading-5 text-brand-soft-foreground">
              <RotateCcw className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {prepaid
                  ? refundOpen
                    ? t("package.cancelNote", { meeting: field.meeting, hours: FREE_CANCEL_HOURS })
                    : t("package.cancelLate", { meeting: field.meeting, hours: FREE_CANCEL_HOURS })
                  : offer
                    ? t("package.refundNote", { meeting: field.meeting, price: formatCents(each), months: PACKAGE_MONTHS, hours: FREE_CANCEL_HOURS })
                    : refundOpen
                      ? t("refund", { day: dayText(refundBy, zone, "long"), time: clock(refundBy), amount: formatCents(service.price_cents) })
                      : t("noRefund", { hours: FREE_CANCEL_HOURS })}
              </span>
            </p>
          )}
        </div>

        <form onSubmit={submit} className="min-w-0 space-y-4 bg-card p-5 sm:p-6">
          <h3 className="type-h2">{t("details")}</h3>

          {viewer?.owner ? (
            <p role="status" className="rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
              {t("ownPage", { client: field.client })}
            </p>
          ) : fromPackage ? null : guest ? (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="booking-name">{t("name")}</Label>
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
                <Label htmlFor="booking-email">{t("email")}</Label>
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
                  {emails ? t("emailHelpSent") : t("emailHelpKeep")}
                </p>
              </div>
            </div>
          ) : viewer ? (
            <p className="text-sm text-muted-foreground">
              {t.rich("bookingAs", { who: () => <span className="font-medium text-foreground">{viewer.name || viewer.email}</span> })}
            </p>
          ) : null}

          {!viewer?.owner && (
            <>
              {!prepaid && <div className="space-y-2">
                <Label htmlFor="booking-contact">
                  {t.rich("contact", { optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}
                </Label>
                <Input
                  id="booking-contact"
                  maxLength={120}
                  placeholder={t("contactPlaceholder")}
                  value={form.contact}
                  onChange={(e) => setForm({ ...form, contact: e.target.value })}
                />
              </div>}
              <div className="space-y-2">
                <Label htmlFor="booking-note">
                  {t.rich("note", { name: expert.name, optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}
                </Label>
                <Textarea
                  id="booking-note"
                  rows={3}
                  maxLength={2000}
                  placeholder={t("notePlaceholder", { field: expert.field })}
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

              <Button type="submit" variant="pen" size="lg" className="w-full" disabled={!canSubmit}>
                {submitting && <LoaderCircle className="animate-spin" aria-hidden />}
                {submitting
                  ? t("wait")
                  : online && !prepaid
                    ? instant
                      ? t("payAndBook", { amount: formatCents(total) })
                      : t("holdAndRequest", { amount: formatCents(total) })
                    : instant
                      ? t("book")
                      : t("sendRequest")}
              </Button>

              <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                {offer && <span className="mb-1 block">{t("package.afterPay", { meeting: field.meeting })}</span>}
                {online && !prepaid
                  ? instant
                    ? t("afterPayInstant")
                    : t("afterPayRequest", { name: expert.name })
                  : instant
                    ? t("afterInstant")
                    : emails
                      ? t("afterRequestEmail", { name: expert.name })
                      : t("afterRequestPage", { name: expert.name })}
              </p>
            </>
          )}
        </form>
      </div>
    )
  }

  /* ───────── 1. what, which day, what time ───────── */
  const times = day ? (byDay.get(day) ?? []) : []
  const nothingAtAll = monthLoaded !== undefined && byDay.size === 0 && !loading

  return (
    <div className="flex flex-col gap-px bg-border">
      <div className="grid grid-cols-1 gap-px md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,0.9fr)]">
        {/* What */}
        <div className="min-w-0 bg-card p-5 md:col-span-2 lg:col-span-1">
          <StepHeading n={1}>{t("pickMeeting", { meeting: field.meeting })}</StepHeading>
          <div role="radiogroup" aria-label={t("pickMeeting", { meeting: field.meeting })} className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-1">
            {services.map((s) => {
              const on = s.id === serviceId
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => chooseService(s.id)}
                  className={cn(
                    "flex min-h-[3.75rem] w-full items-start gap-3 rounded-lg border-[1.5px] p-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand hover:bg-brand-soft/40",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1 size-4 shrink-0 rounded-full bg-card",
                      on ? "border-[5px] border-brand" : "border-[1.5px] border-input",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium leading-[1.375rem]">
                      {s.name}
                      {s.newcomers_only && <Badge variant="brand">{t("firstBooking")}</Badge>}
                    </span>
                    <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>
                      {durationText(common, s.duration_minutes)}
                      {s.description ? ` · ${s.description}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="type-figure block leading-[1.375rem]">
                      {fromPackage ? t("package.fromYours") : s.price_cents === 0 ? common("price.free") : formatCents(s.price_cents)}
                    </span>
                    {s.price_cents > 0 && !fromPackage && (
                      <span className={cn("block text-xs leading-[1.125rem]", !on && "text-muted-foreground")}>
                        {s.pay_online && takesPayment ? t("byCard") : t("paidTo", { name: expert.name })}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Which day */}
        <div className="min-w-0 bg-card p-5">
          <StepHeading n={2}>{t("pickDay")}</StepHeading>
          <Calendar
            mode="single"
            locale={calendarLocale}
            labels={{ labelPrevious: () => t("prevMonth"), labelNext: () => t("nextMonth") }}
            month={month}
            onMonthChange={setMonth}
            fromMonth={new Date()}
            toMonth={lastMonth}
            selected={day ? cellDate(day) : undefined}
            onSelect={(date) => date && chooseDay(cellKey(date))}
            disabled={(date) => !byDay.has(cellKey(date))}
            modifiers={{ open: (date) => byDay.has(cellKey(date)) }}
            modifiersClassNames={{ open: "bg-brand-soft font-semibold text-brand-soft-foreground" }}
            showOutsideDays={false}
            weekStartsOn={1}
            className="mx-auto mt-2 w-fit p-0"
            classNames={{
              caption_label: "text-sm font-medium",
              head_cell: "w-11 rounded-md text-xs font-medium uppercase tracking-[0.04em] text-muted-foreground",
              row: "mt-1.5 flex w-full gap-0",
              cell: "relative size-11 p-0.5 text-center text-sm",
              day: "size-10 rounded-lg p-0 font-normal tabular-nums transition-colors hover:ring-2 hover:ring-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:opacity-100",
              day_selected: "!bg-brand font-semibold !text-brand-foreground hover:ring-0",
              day_today: "ring-1 ring-input",
              day_disabled: "text-muted-foreground/60 hover:ring-0",
            }}
          />
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] leading-5 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-3 rounded bg-brand-soft" />
              {t("hasOpenTimes")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-3 rounded bg-brand" />
              {t("picked")}
            </span>
          </p>
        </div>

        {/* What time */}
        <div className="flex min-w-0 flex-col bg-card p-5">
          <StepHeading
            n={3}
            aside={
              <div role="group" aria-label={t("timesWritten")} className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium">
                {[
                  { label: "12h", value: true },
                  { label: "24h", value: false },
                ].map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={twelveHour === option.value}
                    onClick={() => setTwelveHour(option.value)}
                    className={cn(
                      "min-h-8 rounded-md px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      twelveHour === option.value ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            }
          >
            {t("pickTime")}
          </StepHeading>

          <p className="type-h3 mt-3 flex items-center gap-2" aria-live="polite">
            <span className="first-letter:uppercase">{day ? dayText(`${day}T12:00:00Z`, "UTC", "long") : t("openTimes")}</span>
            {loading && <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
          </p>

          {times.length > 0 ? (
            <ul className="mt-2.5 grid grid-cols-3 gap-2 md:grid-cols-2 xl:grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))]">
              {times.map((iso) => {
                const on = iso === start
                return (
                  <li key={iso}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setStart(iso)}
                      className={cn(
                        "h-11 w-full rounded-lg border-[1.5px] text-sm font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "border-brand bg-brand text-brand-foreground" : "border-input bg-card hover:border-brand hover:bg-brand-soft",
                      )}
                    >
                      {clock(iso)}
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="mt-2.5 text-sm text-muted-foreground">
              {loadFailed ? (
                t.rich("notLoaded", {
                  retry: (chunks) => (
                    <button
                      type="button"
                      onClick={() => service && load(service.id, month, true)}
                      className="font-medium text-brand underline-offset-4 hover:underline"
                    >
                      {chunks}
                    </button>
                  ),
                })
              ) : loading || monthLoaded === undefined ? (
                t("looking")
              ) : nothingAtAll ? (
                t("noneAtAll", { name: expert.name })
              ) : (
                t("noneThisMonth")
              )}
            </p>
          )}

          <div className="mt-auto flex items-center gap-2 pt-4 text-[0.8125rem] leading-5 text-brand-soft-foreground">
            <Globe className="size-3.5 shrink-0" aria-hidden />
            <label htmlFor="booking-zone" className="shrink-0">
              {t("timesIn")}
            </label>
            <select
              id="booking-zone"
              value={zone}
              onChange={(e) => {
                const next = e.target.value
                setZone(next)
                // The same instant can fall on another day there.
                setDay(start ? dayKeyInZone(start, next) : null)
              }}
              className="min-h-9 min-w-0 flex-1 truncate rounded-sm bg-transparent font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {zones.map((name) => (
                <option key={name} value={name}>
                  {zoneLabel(name)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* What is picked so far, and the way on */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 bg-background px-5 py-3.5">
        <div className="min-w-0">
          {service ? (
            <>
              <p className="font-medium">
                {service.name} · {durationText(common, service.duration_minutes)}
              </p>
              <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                {start && end ? t("pickedLine", { day: dayText(start, zone, "short"), start: clock(start), end: clock(end) }) : t("pickDayTime")} ·{" "}
                {fromPackage
                  ? t("package.leftNow", { meeting: field.meeting, left: fromPackage.left })
                  : online
                    ? t("priceWithFee", { price: formatCents(service.price_cents), fee: formatCents(SERVICE_FEE_CENTS) })
                    : priceText(service)}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t("pickToSee", { meeting: field.meeting })}</p>
          )}
        </div>
        <Button type="button" size="lg" className="w-full sm:w-auto" disabled={!service || !start} onClick={() => setStep("details")}>
          {t("continue")}
          <ArrowRight aria-hidden />
        </Button>
      </div>
    </div>
  )
}
