"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Check, ChevronRight, Copy, LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useHandleState } from "@/hooks/use-handle-state"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SETUP_LATER_COOKIE, WISHED_HANDLE_COOKIE, handleFrom } from "@/lib/auth"
import { fieldArgs, offeredField, type ExpertField } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { MIN_PAID_SESSION_CENTS, formatCents } from "@/lib/payouts"
import { WEEKDAYS, browserTimeZone, looksLikeHandle, slugify, zoneLabel, type Service } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface SetupFlowProps {
  expert: { id: string; handle: string; field: string; title: string; timezone: string }
  /** The first session type, when one has been made already. */
  service: Service | null
  /** The hours set already, as minutes from midnight. Empty on a first run. */
  hours: { weekday: number; start: number; end: number }[]
  /** The link asked for before signing up. */
  wishedHandle: string | null
  /** "speakpick.com" */
  site: string
  /** Card payments can be taken on this site. */
  cards: boolean
}

/**
 * What a person can say they do. The name and hint of each are messages by
 * these values (`what.choice` in setup.json); so are the line it suggests and
 * the name of its first session type (`what.headline.example`, `session.name.first`).
 */
const CHOICES = ["languages", "tutoring", "coaching", "consulting", "other"] as const satisfies readonly ExpertField[]

/**
 * Hours to start from. Minutes from midnight; weekdays 1 to 7. The name is a
 * message by `key` (`hours.preset`); `span` says how its days are written
 * under it: a range ("Mon to Fri") or a pair ("Sat and Sun").
 */
const PRESETS: { key: "daytime" | "evenings" | "weekends"; span: "range" | "pair"; days: number[]; start: number; end: number }[] = [
  { key: "daytime", span: "range", days: [1, 2, 3, 4, 5], start: 540, end: 1020 },
  { key: "evenings", span: "range", days: [1, 2, 3, 4, 5], start: 1080, end: 1260 },
  { key: "weekends", span: "pair", days: [6, 7], start: 600, end: 960 },
]

const LENGTHS = [25, 30, 50, 60, 90]

const card = (on: boolean) =>
  cn(
    "w-full rounded-lg border-[1.5px] text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand",
  )

const hint = "text-[0.8125rem] leading-5"
/** A caption over a group of buttons, as tall as the label of a field beside it. */
const label = "text-sm font-medium leading-6"

function Dot({ on }: { on: boolean }) {
  return <span aria-hidden className={cn("block size-4 shrink-0 rounded-full bg-card", on ? "border-[5px] border-brand" : "border-[1.5px] border-input")} />
}

/**
 * The first run, in four steps. Each step is saved when it is left; nothing
 * here is new to the rest of the site, it only puts the first choices in order.
 *
 * Every step is kept short enough to show whole, button included, on a small
 * laptop screen: choices sit side by side and hints stay to one line.
 */
export function SetupFlow({ expert, service, hours, wishedHandle, site, cards }: SetupFlowProps) {
  const hasHours = hours.length > 0
  const supabase = createClient()
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("setup")
  const common = useTranslations("common")
  const locale = useLocale()

  // Weekdays, times of day and percentages as the page's language writes them: "Mon", "09:00", "12.5%" in English.
  const { dayName, clock, percent } = useMemo(() => {
    const tag = dateLocale(locale)
    const day = new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" })
    const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" })
    const share = new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1 })
    return {
      // 1 January 2024 was a Monday.
      dayName: (n: number) => day.format(new Date(Date.UTC(2024, 0, n))),
      clock: (minutes: number) => time.format(new Date(Date.UTC(2024, 0, 1, 0, minutes))),
      percent: (part: number) => share.format(part),
    }
  }, [locale])

  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)

  // 1. What you do.
  const [field, setField] = useState<ExpertField>(offeredField(expert.field))
  // A new page has the word the database starts every page with; the field shows empty instead.
  const [headline, setHeadline] = useState(expert.title === "Expert" ? "" : expert.title)
  const [handle, setHandle] = useState(wishedHandle ?? expert.handle)
  const [savedHandle, setSavedHandle] = useState(expert.handle)
  const choice = CHOICES.find((item) => item === field) ?? CHOICES[4]
  const { meeting, client } = fieldArgs(field)

  // 2. A first session.
  const [serviceId, setServiceId] = useState(service?.id ?? null)
  const [name, setName] = useState(service?.name ?? "")
  const [minutes, setMinutes] = useState(service?.duration_minutes ?? 50)
  const [pay, setPay] = useState<"card" | "direct" | "free">(service ? (service.price_cents === 0 ? "free" : service.pay_online && cards ? "card" : "direct") : "direct")
  const [price, setPrice] = useState(service && service.price_cents > 0 ? String(service.price_cents / 100) : "20")
  const priceCents = pay === "free" ? 0 : Math.round(Number(price.replace(",", ".")) * 100)
  const priceOk = pay === "free" || (Number.isFinite(priceCents) && priceCents > 0 && priceCents <= 100_000 && (pay !== "card" || priceCents >= MIN_PAID_SESSION_CENTS))

  // 3. Hours. With hours set already, the first choice is to keep them.
  const [preset, setPreset] = useState(hasHours ? -1 : 0)
  const [zone, setZone] = useState(expert.timezone)
  useEffect(() => {
    if (!hasHours) setZone(browserTimeZone())
  }, [hasHours])

  const [copied, setCopied] = useState<"link" | "message" | null>(null)
  const address = `${site}/${savedHandle}`
  const message = t("done.message.text", { meeting, link: `https://${address}` })

  // The link as typed: its shape is checked here, whether it can be had is asked of the database.
  const linkState = useHandleState(handle, savedHandle)
  const handleOk = looksLikeHandle(handle) && linkState !== "taken" && linkState !== "kept"
  // Left blank, the first session type takes the name its field suggests, as it is read on the page.
  const suggestedName = t("session.name.first", { field: choice })
  const sessionName = name.trim() || suggestedName

  const fail = (title: string, description = t("nothingChanged")) =>
    toast({ title, description, variant: "destructive" })

  const saveWhat = async () => {
    if (!handleOk) {
      fail(
        t("what.link.check"),
        linkState === "taken"
          ? t("what.link.state.taken")
          : linkState === "kept"
            ? t("what.link.state.kept")
            : t("what.link.state.shape"),
      )
      return false
    }
    // Left blank, the headline is not sent, so the page keeps the one it has rather than an empty line.
    const title = headline.trim()
    const { error } = await supabase
      .from("expert_profiles")
      .update({ field, handle, ...(title ? { title } : {}) })
      .eq("id", expert.id)
    if (error) {
      if (error.code === "23505") fail(t("what.link.taken.title"), t("what.link.taken.text"))
      else if (error.code === "23514" && error.message.includes("handle")) fail(t("what.link.kept.title"), t("what.link.kept.text"))
      else fail(t("what.failed"))
      return false
    }
    setSavedHandle(handle)
    // The wish is granted, or replaced by what was typed here.
    document.cookie = `${WISHED_HANDLE_COOKIE}=; path=/; max-age=0; samesite=lax`
    return true
  }

  const saveSession = async () => {
    if (!priceOk) {
      fail(t("session.price.check"), pay === "card" ? t("session.price.cardMinimum", { price: formatCents(MIN_PAID_SESSION_CENTS) }) : t("session.price.missing"))
      return false
    }
    const values = {
      name: sessionName.slice(0, 60),
      duration_minutes: minutes,
      price_cents: priceCents,
      pay_online: pay === "card",
    }
    if (serviceId) {
      const { error } = await supabase.from("services").update(values).eq("id", serviceId)
      if (error) {
        fail(t("session.failed", { meeting }))
        return false
      }
      return true
    }
    const { data, error } = await supabase
      .from("services")
      .insert({ ...values, expert_id: expert.id, slug: slugify(values.name) || "session", description: "", newcomers_only: false, is_active: true, position: 0 })
      .select("id")
      .single()
    if (error) {
      fail(t("session.failed", { meeting }))
      return false
    }
    setServiceId(data.id as string)
    return true
  }

  const saveHours = async () => {
    const chosen = PRESETS[preset]
    // "Keep what I have" and "I will mark my own" save nothing.
    if (!chosen) return true
    const { error } = await supabase.rpc("hours_save", {
      p_timezone: zone,
      p_rules: chosen.days.map((weekday) => ({ weekday, start: chosen.start, end: chosen.end })),
    })
    if (error) {
      fail(t("hours.failed"))
      return false
    }
    return true
  }

  const next = async () => {
    setSaving(true)
    const ok = step === 0 ? await saveWhat() : step === 1 ? await saveSession() : await saveHours()
    setSaving(false)
    if (!ok) return
    setStep(step + 1)
    window.scrollTo({ top: 0 })
  }

  const leave = () => {
    router.push("/")
    router.refresh()
  }

  const later = () => {
    document.cookie = `${SETUP_LATER_COOKIE}=1; path=/; max-age=2592000; samesite=lax`
    leave()
  }

  const copy = async (what: "link" | "message") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? `https://${address}` : message)
      setCopied(what)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      fail(t("done.copyFailed.title"), t("done.copyFailed.text"))
    }
  }

  // "I will mark my own": the link works, but no time is open until hours are painted.
  const noHours = !hasHours && preset === 3

  const steps = [t("steps.what"), t("steps.session", { meeting }), t("steps.hours"), t("steps.link")]
  const titles: [string, string][] = [
    [t("what.title"), t("what.text")],
    [t("session.title", { meeting }), t("session.text")],
    [t("hours.title"), t("hours.text")],
    noHours
      ? [t("done.noHours.title"), t("done.noHours.text", { client })]
      : [t("done.live.title"), t("done.live.text", { client })],
  ]

  // What the small week shows: the preset picked, or the hours being kept.
  const shown =
    preset === -1
      ? hours
      : (PRESETS[preset]?.days ?? []).map((weekday) => ({ weekday, start: PRESETS[preset].start, end: PRESETS[preset].end }))

  const hourChoices = [
    ...(hasHours ? [{ value: -1, name: t("hours.keep.name"), hint: t("hours.keep.hint") }] : []),
    ...PRESETS.map((item, index) => ({
      value: index,
      name: t(`hours.preset.${item.key}`),
      hint: t(`hours.preset.hint.${item.span}`, {
        firstDay: dayName(item.days[0]),
        lastDay: dayName(item.days[item.days.length - 1]),
        start: clock(item.start),
        end: clock(item.end),
      }),
    })),
    ...(hasHours ? [] : [{ value: 3, name: t("hours.own.name"), hint: t("hours.own.hint") }]),
  ]

  const payChoices: { value: "card" | "direct" | "free"; name: string; hint: string }[] = [
    ...(cards ? [{ value: "card" as const, name: t("session.pay.card.name"), hint: t("session.pay.card.hint", { low: percent(0.1), high: percent(0.125) }) }] : []),
    { value: "direct", name: t("session.pay.direct.name"), hint: t("session.pay.direct.hint") },
    { value: "free", name: common("price.free"), hint: t("session.pay.free.hint") },
  ]

  const afterwards = [
    { href: "/expert/profile", label: t("done.afterwards.profile") },
    { href: "/expert/hours", label: t("done.afterwards.hours") },
    ...(cards ? [{ href: "/expert/payouts", label: t("done.afterwards.payouts") }] : []),
    { href: "/expert/clients", label: t("done.afterwards.clients", { client }) },
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <ol aria-label={t("steps.label")} className="grid grid-cols-4 gap-2">
        {steps.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined}>
            <span aria-hidden className={cn("block h-1 rounded-full", index <= step ? "bg-brand" : "bg-border")} />
            <span className={cn("mt-1.5 block text-[0.8125rem] leading-[1.125rem]", index === step ? "font-semibold" : "text-muted-foreground")}>{label}</span>
          </li>
        ))}
      </ol>

      <section aria-labelledby="setup-title" className="panel-action space-y-4 p-5 sm:p-6">
        <div>
          <h1 id="setup-title" className="type-h2">
            {titles[step][0]}
          </h1>
          <p className="mt-1 text-muted-foreground">{titles[step][1]}</p>
        </div>

        {step === 0 && (
          <>
            <div role="radiogroup" aria-label={t("steps.what")} className="grid grid-cols-2 gap-2 lg:grid-cols-5">
              {CHOICES.map((item) => {
                const on = field === item
                return (
                  <button key={item} type="button" role="radio" aria-checked={on} onClick={() => setField(item)} className={cn(card(on), "flex flex-col justify-start gap-0.5 p-3")}>
                    <span className="block text-[0.9375rem] font-semibold leading-[1.375rem]">{t(`what.choice.${item}.name`)}</span>
                    <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>{t(`what.choice.${item}.hint`)}</span>
                  </button>
                )
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="setup-headline">{t("what.headline.label")}</Label>
                <Input id="setup-headline" maxLength={120} placeholder={t("what.headline.example", { field: choice })} value={headline} onChange={(e) => setHeadline(e.target.value)} />
                <p className={cn(hint, "text-muted-foreground")}>
                  {t.rich("what.headline.help", {
                    meeting,
                    b: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
                  })}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="setup-handle">{t("what.link.label")}</Label>
                <div
                  className={cn(
                    "flex h-10 items-center rounded-md border bg-card px-3 text-base shadow-xs focus-within:ring-2 focus-within:ring-ring md:text-sm [@media(pointer:coarse)]:h-11",
                    handleOk ? "border-input" : "border-destructive",
                  )}
                >
                  <span className="whitespace-nowrap text-muted-foreground">{site}/</span>
                  <input
                    id="setup-handle"
                    value={handle}
                    onChange={(e) => setHandle(handleFrom(e.target.value))}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!handleOk}
                    aria-describedby="setup-handle-help"
                    className="h-full min-w-0 flex-1 bg-transparent font-semibold outline-none"
                  />
                </div>
                <p
                  id="setup-handle-help"
                  aria-live="polite"
                  className={cn(hint, !handleOk ? "text-destructive" : linkState === "free" ? "text-success-soft-foreground" : "text-muted-foreground")}
                >
                  {t(`what.link.state.${linkState}`)}
                </p>
              </div>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_auto_7rem]">
              <div className="space-y-1.5">
                <Label htmlFor="setup-name">{t("session.name.label")}</Label>
                <Input id="setup-name" maxLength={60} placeholder={suggestedName} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div role="group" aria-labelledby="setup-length" className="min-w-0 space-y-1.5">
                <p id="setup-length" className={label}>
                  {t("session.length")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {LENGTHS.map((length) => (
                    <button
                      key={length}
                      type="button"
                      aria-pressed={minutes === length}
                      onClick={() => setMinutes(length)}
                      className={cn(card(minutes === length), "inline-flex h-10 w-auto items-center px-3 text-sm font-medium tabular-nums [@media(pointer:coarse)]:h-11")}
                    >
                      {common("duration.minutes", { count: length })}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-price">{t("session.price.label")}</Label>
                <div
                  className={cn(
                    "flex h-10 items-center rounded-md border bg-card px-3 text-base shadow-xs focus-within:ring-2 focus-within:ring-ring md:text-sm [@media(pointer:coarse)]:h-11",
                    priceOk ? "border-input" : "border-destructive",
                    pay === "free" && "bg-muted text-muted-foreground shadow-none",
                  )}
                >
                  <span className="text-muted-foreground">$</span>
                  <input
                    id="setup-price"
                    inputMode="decimal"
                    value={pay === "free" ? "0" : price}
                    disabled={pay === "free"}
                    onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, "").slice(0, 7))}
                    aria-invalid={!priceOk}
                    aria-describedby="setup-pay-note"
                    className="h-full min-w-0 flex-1 bg-transparent pl-1.5 font-medium tabular-nums outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <p id="setup-pay" className="text-sm font-medium leading-none">
                {t("session.pay.label")}
              </p>
              <div role="radiogroup" aria-labelledby="setup-pay" className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-3">
                {payChoices.map((option) => {
                  const on = pay === option.value
                  return (
                    <button key={option.value} type="button" role="radio" aria-checked={on} onClick={() => setPay(option.value)} className={cn(card(on), "flex flex-col justify-start p-3")}>
                      <span className="block text-[0.9375rem] font-semibold leading-[1.375rem]">{option.name}</span>
                      <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>{option.hint}</span>
                    </button>
                  )
                })}
              </div>
              <p id="setup-pay-note" className={cn(hint, "mt-2 text-muted-foreground")}>
                {pay === "card"
                  ? t("session.pay.card.note")
                  : pay === "direct"
                    ? t("session.pay.direct.note")
                    : t("session.pay.free.note")}
              </p>
            </div>
          </>
        )}

        {step === 2 && (
          <div className="grid grid-cols-1 gap-x-7 gap-y-4 md:grid-cols-2">
            <div role="radiogroup" aria-label={t("steps.hours")} className="space-y-2">
              {hourChoices.map((item) => {
                const on = preset === item.value
                return (
                  <button key={item.value} type="button" role="radio" aria-checked={on} onClick={() => setPreset(item.value)} className={cn(card(on), "flex min-h-12 items-center gap-3 px-3.5 py-1.5")}>
                    <Dot on={on} />
                    <span>
                      <span className="block text-[0.9375rem] font-medium leading-5">{item.name}</span>
                      <span className={cn("block text-[0.8125rem] leading-[1.125rem] tabular-nums", !on && "text-muted-foreground")}>{item.hint}</span>
                    </span>
                  </button>
                )
              })}
            </div>

            <div>
              {/* The week from 06:00 to 22:00: six pixels to the hour. */}
              <div aria-hidden className="grid grid-cols-7 gap-1.5 rounded-lg border bg-background p-3">
                {WEEKDAYS.map(({ n }) => (
                  <div key={n}>
                    <span className="block text-center text-[0.625rem] font-medium uppercase leading-[0.875rem] text-muted-foreground">{dayName(n)}</span>
                    <span className="relative mt-1 block h-24 overflow-hidden rounded-[5px] border bg-card">
                      {shown
                        .filter((range) => range.weekday === n)
                        .map((range) => {
                          // Hours before 06:00 or after 22:00 are cut at the edge of the picture.
                          const from = Math.max(range.start, 360)
                          const to = Math.min(range.end, 1320)
                          return to > from ? (
                            <span
                              key={range.start}
                              className="absolute inset-x-0 rounded-[3px] bg-brand-soft shadow-[inset_3px_0_0_0_oklch(var(--brand))]"
                              style={{ top: ((from - 360) / 60) * 6, height: ((to - from) / 60) * 6 }}
                            />
                          ) : null
                        })}
                    </span>
                  </div>
                ))}
              </div>
              <p className={cn(hint, "mt-2 text-muted-foreground")}>
                {t("hours.note")}
              </p>
              {preset >= 0 && preset < PRESETS.length && (
                <p className="mt-1.5 text-sm">
                  {t.rich("hours.zone", {
                    zone: zoneLabel(zone),
                    label: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
                    b: (chunks) => <span className="font-medium">{chunks}</span>,
                  })}
                </p>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <>
            <div className="flex flex-wrap items-center gap-2.5 rounded-lg bg-brand-soft px-4 py-3">
              <p className="min-w-0 flex-1 basis-64 select-all break-all font-heading text-[1.375rem] leading-tight text-brand-soft-foreground sm:text-[1.625rem]">{address}</p>
              <Button type="button" onClick={() => copy("link")}>
                {copied === "link" ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied === "link" ? common("actions.copied") : common("actions.copyLink")}
              </Button>
              <Button variant="outline" className="bg-card" asChild>
                <a href={`/${savedHandle}`} target="_blank" rel="noreferrer">
                  {t("done.seePage")}
                </a>
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-x-7 gap-y-4 md:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <p id="setup-message" className="text-sm font-medium">
                    {t("done.message.label")}
                  </p>
                  <button
                    type="button"
                    onClick={() => copy("message")}
                    className="inline-flex min-h-6 items-center gap-1.5 rounded-sm text-[0.8125rem] font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {copied === "message" ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    {copied === "message" ? common("actions.copied") : t("done.message.copy")}
                  </button>
                </div>
                <p aria-labelledby="setup-message" className="mt-1.5 select-all rounded-lg border bg-background p-3 text-sm leading-[1.375rem]">
                  {message}
                </p>
              </div>

              <div>
                <p className="text-sm font-medium">{t("done.afterwards.title")}</p>
                <ul className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {afterwards.map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className="flex min-h-10 items-center justify-between gap-2 rounded-lg border bg-card px-3 text-sm transition-colors hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
                      >
                        {item.label}
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </>
        )}

        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <div className="flex items-center gap-1">
            {step > 0 && step < 3 && (
              <Button type="button" variant="ghost" className="-ml-3" onClick={() => setStep(step - 1)} disabled={saving}>
                {common("actions.back")}
              </Button>
            )}
            {step < 3 && (
              <Button type="button" variant="ghost" className={cn("text-muted-foreground", step === 0 && "-ml-3")} onClick={later} disabled={saving}>
                {t("actions.finishLater")}
              </Button>
            )}
          </div>
          {step < 3 ? (
            <Button type="button" variant="pen" size="lg" onClick={next} disabled={saving}>
              {saving && <LoaderCircle className="animate-spin" aria-hidden />}
              {saving ? common("actions.saving") : t("actions.continue")}
              {!saving && <ArrowRight aria-hidden />}
            </Button>
          ) : noHours ? (
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" className="text-muted-foreground" onClick={leave}>
                {t("actions.later")}
              </Button>
              <Button variant="pen" size="lg" asChild>
                <Link href="/expert/hours">
                  {t("actions.markHours")}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
          ) : (
            <Button variant="pen" size="lg" onClick={leave}>
              {t("actions.schedule")}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
