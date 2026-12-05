"use client"

import type React from "react"
import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Check, CircleAlert, Copy, LoaderCircle, Minus, Plus } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Button, type ButtonProps } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { durationText } from "@/lib/i18n-format"
import { formatCents } from "@/lib/payouts"
import { addDays, dayKeyInZone, formatInZone, instantInZone, safeCallUrl, timeToMinutes } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

export interface AddSessionProps {
  field: string
  /** The expert's own time zone: the day and the time typed are in it. */
  timezone: string
  services: { id: string; name: string; duration_minutes: number; price_cents: number }[]
  clients: { id: string; name: string; email: string | null }[]
  /** Where sessions are held unless said otherwise: "Speak Pick room", "Zoom"... */
  usualPlace: string
  /** Emails about bookings are sent from this site. When they are not, the form must not offer one. */
  emails: boolean
  /** Open with this client picked. */
  clientId?: string
  /** Opened from outside (the week on the schedule) and not by its own button. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The day and the time to open on, in the expert's zone: "2026-12-10" and "18:00". */
  start?: { day: string; time: string } | null
  /** Without its own button, when something else opens it. */
  trigger?: boolean
  variant?: ButtonProps["variant"]
  size?: ButtonProps["size"]
  label?: string
}

type State = "free" | "past" | "far" | "taken" | "day-off"
interface Added {
  added: { id: string; startsAt: string; link: string }[]
  skipped: { startsAt: string; reason: Exclude<State, "free"> }[]
  emailed: boolean
}

/** Why a time is left out, as the name of its message. */
const REASON = { past: "past", far: "far", taken: "taken", "day-off": "dayOff" } as const satisfies Record<Exclude<State, "free">, string>

/** The `error` codes /api/sessions answers with that have no words of their own here. */
const REFUSALS = ["forbidden", "payment-unavailable", "slot-taken", "slot-invalid", "not-now", "changed", "limit", "hold-lost", "failed"]

/** Two choices side by side, one picked. */
function Switcher<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange: (value: T) => void
  options: readonly { value: T; label: string }[]
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "min-h-9 rounded-md px-3 text-[0.8125rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const cardClass = (on: boolean) =>
  cn(
    "min-h-[3.25rem] w-full rounded-lg border-[1.5px] px-3 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand",
  )

/**
 * "Add session": the expert puts a session in their own schedule, for a time
 * agreed by message. Once, or every week for a number of weeks. It is confirmed
 * at once and never goes through a card: it is paid to the expert directly, or
 * not charged for.
 */
export function AddSession({
  field,
  timezone,
  services,
  clients,
  usualPlace,
  emails,
  clientId,
  open: openFromOutside,
  onOpenChange,
  start,
  trigger = true,
  variant = "pen",
  size,
  label,
}: AddSessionProps) {
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("schedule")
  const common = useTranslations("common")
  const locale = useLocale()
  // English is written the browser's own way, as before; another language, that language's way.
  const tag = locale === "en" ? undefined : dateLocale(locale)
  const words = fieldArgs(field)

  const [openInside, setOpenInside] = useState(false)
  const open = openFromOutside ?? openInside
  const setOpen = (next: boolean) => {
    onOpenChange?.(next)
    if (openFromOutside === undefined) setOpenInside(next)
  }
  const [who, setWho] = useState<"client" | "new">(clientId || clients.length > 0 ? "client" : "new")
  const [client, setClient] = useState(clientId ?? clients[0]?.id ?? "")
  const [person, setPerson] = useState({ name: "", email: "" })
  /** A lesson type's id, or "" for a one-off with a name and a length of its own. */
  const [what, setWhat] = useState(services[0]?.id ?? "")
  const [own, setOwn] = useState({ title: "", minutes: "60" })
  const [day, setDay] = useState("")
  const [time, setTime] = useState("18:00")
  const [repeat, setRepeat] = useState<"once" | "weekly">("once")
  const [weeks, setWeeks] = useState(8)
  const [place, setPlace] = useState<"usual" | "link">("usual")
  const [link, setLink] = useState("")
  const [pay, setPay] = useState<"direct" | "free">("direct")
  const [price, setPrice] = useState("")
  const [emailLink, setEmailLink] = useState(true)
  const [states, setStates] = useState<Record<string, State> | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<Added | null>(null)
  const [copied, setCopied] = useState(false)

  // Tomorrow in the expert's zone, once the dialog is open: the server and the browser may be a day apart.
  useEffect(() => {
    if (open && !day) setDay(addDays(dayKeyInZone(new Date(), timezone), 1))
  }, [day, open, timezone])
  // Opened on a time picked in the week: start from it.
  useEffect(() => {
    if (open && start) {
      setDay(start.day)
      setTime(start.time)
      setRepeat("once")
    }
  }, [open, start])

  const service = services.find((s) => s.id === what) ?? null
  const minutes = service ? service.duration_minutes : Number(own.minutes)
  const minutesOk = Number.isInteger(minutes) && minutes >= 10 && minutes <= 480 && minutes % 5 === 0
  const startMinute = timeToMinutes(time)

  // The price follows the lesson type until it is typed over.
  useEffect(() => {
    setPrice(service && service.price_cents > 0 ? String(service.price_cents / 100) : "")
    setPay(service && service.price_cents === 0 ? "free" : "direct")
  }, [service])

  const starts = useMemo(() => {
    if (!day || startMinute === null) return []
    const count = repeat === "weekly" ? weeks : 1
    return Array.from({ length: count }, (_, week) => instantInZone(addDays(day, week * 7), startMinute, timezone))
  }, [day, repeat, startMinute, timezone, weeks])

  // Ask what stands in the way of these times, a moment after the last change.
  useEffect(() => {
    if (!open || done || starts.length === 0 || !minutesOk) {
      setStates(null)
      return
    }
    let stale = false
    setChecking(true)
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/sessions/check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ starts, minutes }),
        })
        const result = await response.json().catch(() => null)
        if (stale) return
        if (response.ok && Array.isArray(result?.times)) {
          setStates(Object.fromEntries(result.times.map((one: { startsAt: string; state: State }) => [new Date(one.startsAt).toISOString(), one.state])))
        } else {
          setStates(null)
        }
      } catch {
        if (!stale) setStates(null)
      } finally {
        if (!stale) setChecking(false)
      }
    }, 350)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [done, minutes, minutesOk, open, starts])

  const free = states ? starts.filter((start) => states[start] === "free") : starts
  const left = states ? starts.filter((start) => states[start] && states[start] !== "free") : []
  const picked = clients.find((c) => c.id === client) ?? null
  const personName = who === "client" ? picked?.name ?? "" : person.name.trim()
  /** The person's first name. Empty until there is one: the sentences then speak of "the student" or "the client". */
  const firstName = personName.split(/\s+/)[0]
  const hasEmail = who === "client" ? Boolean(picked?.email) : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(person.email.trim())
  const priceCents = pay === "free" ? 0 : Math.round(Number(price.replace(",", ".")) * 100)
  const priceOk = pay === "free" || (Number.isFinite(priceCents) && priceCents > 0 && priceCents <= 100_000)
  const linkOk = place === "usual" || safeCallUrl(link) !== null

  const canSave =
    !saving &&
    (who === "client" ? Boolean(picked) : person.name.trim().length > 0 && (person.email.trim() === "" || hasEmail)) &&
    (service !== null || (own.title.trim().length > 0 && minutesOk)) &&
    starts.length > 0 &&
    free.length > 0 &&
    priceOk &&
    linkOk

  const at = (iso: string, options: Intl.DateTimeFormatOptions) => formatInZone(iso, timezone, options, tag)
  const clock = (iso: string) => at(iso, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  const dateOf = (iso: string) => at(iso, { weekday: "short", day: "numeric", month: "short" })
  const endOf = (iso: string) => new Date(new Date(iso).getTime() + minutes * 60_000).toISOString()
  /** "Thu 10 Dec (you have a booking then)": a time that is left out, and why. */
  const leftOut = (iso: string, reason: Exclude<State, "free">) => t(`add.times.reason.${REASON[reason]}`, { date: dateOf(iso) })

  // Why the server refused. Its own words (`detail`) are in English: they stay for an English reader, and for a
  // reason this form does not know; in another language a known reason is said in that language.
  const refusal = (result: { error?: unknown; detail?: unknown } | null): string => {
    const detail = typeof result?.detail === "string" ? result.detail : ""
    if (locale === "en" && detail) return detail
    if (result?.error === "missing") return t("add.error.missing")
    if (result?.error === "price") return t("add.error.price", { max: "$1,000" })
    if (result?.error === "link") return t("add.error.link")
    if (typeof result?.error === "string" && REFUSALS.includes(result.error)) return t("add.error.failed")
    return detail || t("add.error.failed")
  }

  const reset = () => {
    setDone(null)
    setStates(null)
    setCopied(false)
    setPerson({ name: "", email: "" })
    setOwn({ title: "", minutes: "60" })
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    try {
      const response = await fetch("/api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientId: who === "client" ? client : null,
          name: who === "new" ? person.name : null,
          email: who === "new" ? person.email : null,
          serviceId: service?.id ?? null,
          title: service ? null : own.title,
          minutes: service ? null : minutes,
          starts,
          priceCents,
          callUrl: place === "link" ? link : null,
          emailLink: emails && hasEmail && emailLink,
        }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        toast({
          title: t("add.error.title"),
          description: refusal(result),
          variant: "destructive",
        })
        return
      }
      setDone(result as Added)
      router.refresh()
    } catch {
      toast({ title: t("add.error.title"), description: t("add.error.connection"), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  /** The sessions and the client's link to each, as lines to paste into a message. */
  const copyLinks = async () => {
    if (!done) return
    const lines = done.added.map((one) => t("add.done.copyLine", { date: dateOf(one.startsAt), time: clock(one.startsAt), link: one.link }))
    try {
      await navigator.clipboard.writeText(lines.join("\n"))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast({ title: t("add.error.copyTitle"), description: t("add.error.copyText"), variant: "destructive" })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) reset()
      }}
    >
      {trigger && (
        <DialogTrigger asChild>
          <Button variant={variant} size={size}>
            <Plus aria-hidden />
            {label ?? t("add.open")}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-5 py-4 text-left sm:px-6">
          <DialogTitle className="type-h2">
            {done ? t("add.done.title", { count: done.added.length }) : t("add.title", { meeting: words.meeting })}
          </DialogTitle>
          <DialogDescription>
            {done
              ? firstName
                ? t("add.done.text", { name: firstName })
                : t("add.done.textNoName", { client: words.client })
              : t("add.description")}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-4 px-5 py-5 sm:px-6">
            <ul className="row-list">
              {done.added.map((one) => (
                <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                  <span className="font-medium tabular-nums">
                    {t("add.done.when", { date: dateOf(one.startsAt), start: clock(one.startsAt), end: clock(endOf(one.startsAt)) })}
                  </span>
                  <span className="max-w-full truncate text-[0.8125rem] text-muted-foreground">{one.link.replace(/^https?:\/\//, "").slice(0, 34)}…</span>
                </li>
              ))}
            </ul>
            {done.skipped.length > 0 && (
              <p role="status" className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{t("add.times.leftOut", { times: done.skipped.map((one) => leftOut(one.startsAt, one.reason)).join("; ") })}</span>
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {done.emailed
                ? firstName
                  ? t("add.done.emailed", { name: firstName })
                  : t("add.done.emailedNoName", { client: words.client })
                : firstName
                  ? t("add.done.notEmailed", { count: done.added.length, name: firstName })
                  : t("add.done.notEmailedNoName", { count: done.added.length, client: words.client })}
            </p>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button type="button" variant="outline" onClick={copyLinks}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied
                  ? common("actions.copied")
                  : firstName
                    ? t("add.done.copy", { count: done.added.length, name: firstName })
                    : t("add.done.copyNoName", { count: done.added.length, client: words.client })}
              </Button>
              <Button type="button" onClick={() => setOpen(false)}>
                {common("actions.done")}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="space-y-5 px-5 py-5 sm:px-6">
              {/* Who */}
              <fieldset className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <legend className="float-left text-sm font-semibold">{t("add.who.legend")}</legend>
                  {clients.length > 0 && (
                    <Switcher
                      label={t("add.who.switch")}
                      value={who}
                      onChange={setWho}
                      options={[
                        { value: "client", label: t("add.who.client", { client: words.client }) },
                        { value: "new", label: t("add.who.new") },
                      ]}
                    />
                  )}
                </div>
                {who === "client" ? (
                  <select
                    aria-label={t("add.who.select", { client: words.client })}
                    value={client}
                    onChange={(e) => setClient(e.target.value)}
                    className="flex h-11 w-full rounded-md border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.email ? ` · ${c.email}` : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="add-name">{t("add.who.name")}</Label>
                        <Input id="add-name" maxLength={120} value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="add-email">
                          {t.rich("add.who.email", { optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}
                        </Label>
                        <Input
                          id="add-email"
                          type="email"
                          inputMode="email"
                          maxLength={254}
                          value={person.email}
                          onChange={(e) => setPerson({ ...person, email: e.target.value })}
                        />
                      </div>
                    </div>
                    <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("add.who.added", { client: words.client })}</p>
                  </>
                )}
              </fieldset>

              {/* What */}
              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold">{t("add.what.legend")}</legend>
                <div role="radiogroup" aria-label={t("add.what.group", { meeting: words.meeting })} className="grid gap-2 sm:grid-cols-2">
                  {services.map((s) => (
                    <button key={s.id} type="button" role="radio" aria-checked={what === s.id} onClick={() => setWhat(s.id)} className={cardClass(what === s.id)}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{s.name}</span>
                        <span className="type-figure shrink-0 text-sm">{s.price_cents > 0 ? formatCents(s.price_cents) : ""}</span>
                      </span>
                      <span className={cn("block text-xs leading-[1.125rem]", what !== s.id && "text-muted-foreground")}>
                        {durationText(common, s.duration_minutes)}
                      </span>
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={what === ""} onClick={() => setWhat("")} className={cardClass(what === "")}>
                    <span className="block text-sm font-medium">{t("add.what.other")}</span>
                    <span className={cn("block text-xs leading-[1.125rem]", what !== "" && "text-muted-foreground")}>{t("add.what.otherHint")}</span>
                  </button>
                </div>
                {what === "" && (
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <div className="space-y-1.5">
                      <Label htmlFor="add-title">{t("add.what.name")}</Label>
                      <Input id="add-title" maxLength={120} placeholder={t("add.what.namePlaceholder")} value={own.title} onChange={(e) => setOwn({ ...own, title: e.target.value })} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="add-minutes">{t("add.what.minutes")}</Label>
                      <Input
                        id="add-minutes"
                        inputMode="numeric"
                        value={own.minutes}
                        onChange={(e) => setOwn({ ...own, minutes: e.target.value.replace(/\D/g, "").slice(0, 3) })}
                        aria-invalid={!minutesOk}
                        className="tabular-nums"
                      />
                    </div>
                    {!minutesOk && <p className="text-[0.8125rem] leading-5 text-destructive sm:col-span-2">{t("add.what.minutesError")}</p>}
                  </div>
                )}
              </fieldset>

              {/* When */}
              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold">{t("add.when.legend")}</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-0 flex-[2_1_11rem] space-y-1.5">
                    <Label htmlFor="add-day">{t("add.when.day")}</Label>
                    <Input id="add-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} className="tabular-nums" />
                  </div>
                  <div className="min-w-0 flex-[1_1_7rem] space-y-1.5">
                    <Label htmlFor="add-time">{t("add.when.starts")}</Label>
                    <Input id="add-time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} className="tabular-nums" />
                  </div>
                  <p className="flex h-10 flex-[1_1_5rem] items-center text-sm tabular-nums text-muted-foreground">
                    {starts[0] && minutesOk ? t("add.when.ends", { time: clock(endOf(starts[0])) }) : ""}
                  </p>
                </div>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("add.when.zone", { zone: timezone.replace(/_/g, " ") })}</p>

                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 pt-1">
                  <Switcher
                    label={t("add.when.repeat.label")}
                    value={repeat}
                    onChange={setRepeat}
                    options={[
                      { value: "once", label: t("add.when.repeat.once") },
                      { value: "weekly", label: t("add.when.repeat.weekly") },
                    ]}
                  />
                  {repeat === "weekly" && (
                    <div className="flex items-center gap-2 text-sm">
                      {/* "for [8] weeks": one sentence around the buttons, so that another language can order it its own way. */}
                      {t.rich("add.when.weeks", {
                        count: weeks,
                        word: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
                        stepper: () => (
                          <div className="inline-flex items-center overflow-hidden rounded-md border border-input">
                            <button type="button" aria-label={t("add.when.fewer")} onClick={() => setWeeks((n) => Math.max(2, n - 1))} className="flex size-10 items-center justify-center bg-card hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                              <Minus className="size-4" aria-hidden />
                            </button>
                            <span aria-live="polite" className="min-w-8 text-center font-semibold tabular-nums">
                              {weeks}
                            </span>
                            <button type="button" aria-label={t("add.when.more")} onClick={() => setWeeks((n) => Math.min(26, n + 1))} className="flex size-10 items-center justify-center bg-card hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                              <Plus className="size-4" aria-hidden />
                            </button>
                          </div>
                        ),
                      })}
                    </div>
                  )}
                </div>

                {starts.length > 0 && minutesOk && (
                  <div aria-live="polite" className="space-y-2 text-[0.8125rem] leading-5">
                    {repeat === "weekly" && (
                      <p className="text-sm tabular-nums">
                        {t("add.when.series", {
                          weekday: at(starts[0], { weekday: "long" }),
                          time: clock(starts[0]),
                          date: at(starts[starts.length - 1], { day: "numeric", month: "long", year: "numeric" }),
                        })}
                      </p>
                    )}
                    {checking && !states ? (
                      <p className="flex items-center gap-2 text-muted-foreground">
                        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                        {t("add.when.checking")}
                      </p>
                    ) : states && left.length === 0 ? (
                      <p className="flex items-start gap-2 text-success-soft-foreground">
                        <Check className="mt-0.5 size-3.5 shrink-0" strokeWidth={2.5} aria-hidden />
                        {repeat === "weekly" ? t("add.when.freeWeekly") : t("add.when.free")}
                      </p>
                    ) : states && left.length > 0 ? (
                      <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-2.5 text-warning-soft-foreground">
                        <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>
                          {t(free.length === 0 ? (repeat === "weekly" ? "add.times.noneWeekly" : "add.times.none") : "add.times.leftOut", {
                            times: left.map((start) => leftOut(start, states[start] as Exclude<State, "free">)).join("; "),
                          })}
                        </span>
                      </p>
                    ) : null}
                  </div>
                )}
              </fieldset>

              {/* Where */}
              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold">{t("add.where.legend")}</legend>
                <div role="radiogroup" aria-label={t("add.where.group")} className="grid gap-2 sm:grid-cols-2">
                  <button type="button" role="radio" aria-checked={place === "usual"} onClick={() => setPlace("usual")} className={cardClass(place === "usual")}>
                    <span className="block text-sm font-medium">{usualPlace}</span>
                    <span className={cn("block text-xs leading-[1.125rem]", place !== "usual" && "text-muted-foreground")}>{t("add.where.usual")}</span>
                  </button>
                  <button type="button" role="radio" aria-checked={place === "link"} onClick={() => setPlace("link")} className={cardClass(place === "link")}>
                    <span className="block text-sm font-medium">{t("add.where.link")}</span>
                    <span className={cn("block text-xs leading-[1.125rem]", place !== "link" && "text-muted-foreground")}>{t("add.where.linkHint")}</span>
                  </button>
                </div>
                {place === "link" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="add-link" className="sr-only">
                      {t("add.where.linkLabel")}
                    </Label>
                    <Input id="add-link" type="url" inputMode="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={link !== "" && !linkOk} />
                    {link !== "" && !linkOk && <p className="text-[0.8125rem] leading-5 text-destructive">{t("add.where.linkError")}</p>}
                  </div>
                )}
              </fieldset>

              {/* Payment */}
              <fieldset className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <legend className="float-left text-sm font-semibold">{t("add.pay.legend")}</legend>
                  <Switcher
                    label={t("add.pay.legend")}
                    value={pay}
                    onChange={setPay}
                    options={[
                      { value: "direct", label: t("add.pay.direct") },
                      { value: "free", label: t("add.pay.free") },
                    ]}
                  />
                </div>
                {pay === "direct" ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div className="flex h-11 w-32 items-center rounded-md border border-input bg-card px-3 text-base focus-within:ring-2 focus-within:ring-ring">
                      <label htmlFor="add-price" className="text-muted-foreground">
                        $
                      </label>
                      <input
                        id="add-price"
                        inputMode="decimal"
                        value={price}
                        onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, "").slice(0, 7))}
                        aria-invalid={!priceOk}
                        className="h-full min-w-0 flex-1 bg-transparent pl-1.5 font-medium tabular-nums outline-none"
                      />
                    </div>
                    {/* Carries on from the price before it: "$50 a lesson." */}
                    <p className="min-w-0 flex-1 basis-56 text-[0.8125rem] leading-5 text-muted-foreground">
                      {firstName
                        ? t("add.pay.afterPrice", { meeting: words.meeting, name: firstName })
                        : t("add.pay.afterPriceNoName", { meeting: words.meeting, client: words.client })}
                    </p>
                  </div>
                ) : (
                  <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                    {firstName ? t("add.pay.freeText", { name: firstName }) : t("add.pay.freeTextNoName", { client: words.client })}
                  </p>
                )}
              </fieldset>

              {/* The client's link */}
              {emails && hasEmail ? (
                <label className="flex cursor-pointer items-start gap-3 border-t pt-4">
                  <input type="checkbox" checked={emailLink} onChange={(e) => setEmailLink(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" />
                  <span>
                    <span className="block text-sm font-medium">
                      {firstName ? t("add.link.email", { name: firstName }) : t("add.link.emailNoName", { client: words.client })}
                    </span>
                    <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{t("add.link.emailHint")}</span>
                  </span>
                </label>
              ) : (
                <p className="border-t pt-4 text-[0.8125rem] leading-5 text-muted-foreground">
                  {firstName ? t("add.link.later", { name: firstName }) : t("add.link.laterNoName", { client: words.client })}
                </p>
              )}
            </div>

            <DialogFooter className="gap-2 border-t bg-background px-5 py-3.5 sm:px-6">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                {common("actions.cancel")}
              </Button>
              <Button type="submit" variant="pen" disabled={!canSave}>
                {saving && <LoaderCircle className="animate-spin" aria-hidden />}
                {saving ? t("add.submit.adding") : t("add.submit.add", { count: free.length, meeting: words.meeting })}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
