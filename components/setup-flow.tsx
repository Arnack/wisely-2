"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowRight, Check, ChevronRight, Copy, LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useHandleState } from "@/hooks/use-handle-state"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SETUP_LATER_COOKIE, WISHED_HANDLE_COOKIE, handleFrom } from "@/lib/auth"
import { fieldWords, offeredField, type ExpertField } from "@/lib/expert-field"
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

/** What a person can say they do. `first` names their first session type. */
const CHOICES: { value: ExpertField; name: string; hint: string; example: string; first: string }[] = [
  { value: "languages", name: "Language tutor", hint: "English, Spanish, exam prep.", example: "English for IELTS and job interviews", first: "Lesson" },
  { value: "tutoring", name: "Subject tutor", hint: "Maths, sciences, music.", example: "Maths for GCSE and A-level", first: "Lesson" },
  { value: "coaching", name: "Coach or mentor", hint: "Careers, skills, sport.", example: "Career coaching for product people", first: "Coaching session" },
  { value: "consulting", name: "Consultant", hint: "IT, business, law, money.", example: "Cloud architecture and cost reviews", first: "Consultation" },
  { value: "other", name: "Something else", hint: "Any time people book.", example: "Portfolio reviews for illustrators", first: "Session" },
]

/** Hours to start from. Minutes from midnight; weekdays 1 to 7. */
const PRESETS: { name: string; hint: string; days: number[]; start: number; end: number }[] = [
  { name: "Weekdays, daytime", hint: "Mon to Fri, 09:00 – 17:00", days: [1, 2, 3, 4, 5], start: 540, end: 1020 },
  { name: "Weekday evenings", hint: "Mon to Fri, 18:00 – 21:00", days: [1, 2, 3, 4, 5], start: 1080, end: 1260 },
  { name: "Weekends", hint: "Sat and Sun, 10:00 – 16:00", days: [6, 7], start: 600, end: 960 },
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

  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)

  // 1. What you do.
  const [field, setField] = useState<ExpertField>(offeredField(expert.field))
  // A new page has the word the database starts every page with; the field shows empty instead.
  const [headline, setHeadline] = useState(expert.title === "Expert" ? "" : expert.title)
  const [handle, setHandle] = useState(wishedHandle ?? expert.handle)
  const [savedHandle, setSavedHandle] = useState(expert.handle)
  const choice = CHOICES.find((item) => item.value === field) ?? CHOICES[4]
  const words = fieldWords(field)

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
  const message = `Hi! You can now book ${words.meeting}s with me here: https://${address}. Pick any time that suits you.`

  // The link as typed: its shape is checked here, whether it can be had is asked of the database.
  const linkState = useHandleState(handle, savedHandle)
  const handleOk = looksLikeHandle(handle) && linkState !== "taken" && linkState !== "kept"
  const sessionName = name.trim() || choice.first

  const fail = (title: string, description = "Nothing changed. Try again in a moment.") =>
    toast({ title, description, variant: "destructive" })

  const saveWhat = async () => {
    if (!handleOk) {
      fail(
        "Check your link",
        linkState === "taken"
          ? "Someone has that link. Pick another one."
          : linkState === "kept"
            ? "The site keeps that word for its own pages. Pick another one."
            : "Use 3 to 30 lowercase letters, numbers or hyphens.",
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
      if (error.code === "23505") fail("That link is taken", "Pick another one.")
      else if (error.code === "23514" && error.message.includes("handle")) fail("That link can't be used", "The site keeps that word for itself. Pick another one.")
      else fail("Couldn't save that")
      return false
    }
    setSavedHandle(handle)
    // The wish is granted, or replaced by what was typed here.
    document.cookie = `${WISHED_HANDLE_COOKIE}=; path=/; max-age=0; samesite=lax`
    return true
  }

  const saveSession = async () => {
    if (!priceOk) {
      fail("Check the price", pay === "card" ? `A price paid by card is ${formatCents(MIN_PAID_SESSION_CENTS)} or more.` : "Give a price, or make it free.")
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
        fail(`Couldn't save this ${words.meeting}`)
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
      fail(`Couldn't save this ${words.meeting}`)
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
      fail("Couldn't save your hours")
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
      fail("Couldn't copy", "Select the text and copy it by hand.")
    }
  }

  // "I will mark my own": the link works, but no time is open until hours are painted.
  const noHours = !hasHours && preset === 3

  const steps = ["What you do", `First ${words.meeting}`, "Your hours", "Your link"]
  const titles: [string, string][] = [
    ["What do you do?", "It sets the words on your page. You can change it whenever you like."],
    [`Your first ${words.meeting}`, "One is enough to start. Add other kinds, with their own prices, later."],
    ["When can people book you?", "Pick the closest fit. Open times on your page follow these hours."],
    noHours
      ? ["Your link is ready", `No time is open on it yet. Mark your hours, then send it to your ${words.client}s.`]
      : ["Your page is live", `Send the link to your ${words.client}s. They pick a time and book, with no account.`],
  ]

  // What the small week shows: the preset picked, or the hours being kept.
  const shown =
    preset === -1
      ? hours
      : (PRESETS[preset]?.days ?? []).map((weekday) => ({ weekday, start: PRESETS[preset].start, end: PRESETS[preset].end }))

  const hourChoices = [
    ...(hasHours ? [{ value: -1, name: "Keep the hours I have", hint: "Change them on the Hours page" }] : []),
    ...PRESETS.map((item, index) => ({ value: index, name: item.name, hint: item.hint })),
    ...(hasHours ? [] : [{ value: 3, name: "I will mark my own", hint: "Start empty and paint the hours yourself" }]),
  ]

  const payChoices: { value: "card" | "direct" | "free"; name: string; hint: string }[] = [
    ...(cards ? [{ value: "card" as const, name: "By card, when booking", hint: "A fee of 10% to 12.5%. To your bank weekly." }] : []),
    { value: "direct", name: "Directly to you", hint: "No fee. Transfer, PayPal, cash: your way." },
    { value: "free", name: "Free", hint: "Nothing to pay." },
  ]

  const afterwards = [
    { href: "/expert/profile", label: "About you and a video" },
    { href: "/expert/hours", label: "Hours and days off" },
    ...(cards ? [{ href: "/expert/payouts", label: "Payouts, to take cards" }] : []),
    { href: "/expert/clients", label: `The ${words.client}s you have` },
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <ol aria-label="Set up your page" className="grid grid-cols-4 gap-2">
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
            <div role="radiogroup" aria-label="What you do" className="grid grid-cols-2 gap-2 lg:grid-cols-5">
              {CHOICES.map((item) => {
                const on = field === item.value
                return (
                  <button key={item.value} type="button" role="radio" aria-checked={on} onClick={() => setField(item.value)} className={cn(card(on), "flex flex-col justify-start gap-0.5 p-3")}>
                    <span className="block text-[0.9375rem] font-semibold leading-[1.375rem]">{item.name}</span>
                    <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>{item.hint}</span>
                  </button>
                )
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="setup-headline">One line about what you do</Label>
                <Input id="setup-headline" maxLength={120} placeholder={choice.example} value={headline} onChange={(e) => setHeadline(e.target.value)} />
                <p className={cn(hint, "text-muted-foreground")}>
                  Shown under your name. Your page will say{" "}
                  <span className="font-medium text-foreground">
                    {words.meeting}s and {words.client}s
                  </span>
                  .
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="setup-handle">Your link</Label>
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
                  {
                    {
                      empty: "Use 3 to 30 lowercase letters, numbers or hyphens.",
                      shape: "Use 3 to 30 lowercase letters, numbers or hyphens.",
                      own: "The address you send to people.",
                      checking: "Checking…",
                      free: "This link is free.",
                      taken: "Someone has that link. Pick another one.",
                      kept: "The site keeps that word for its own pages. Pick another one.",
                      unknown: "The address you send to people.",
                    }[linkState]
                  }
                </p>
              </div>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_auto_7rem]">
              <div className="space-y-1.5">
                <Label htmlFor="setup-name">Name</Label>
                <Input id="setup-name" maxLength={60} placeholder={choice.first} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div role="group" aria-labelledby="setup-length" className="min-w-0 space-y-1.5">
                <p id="setup-length" className={label}>
                  Length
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
                      {length} min
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-price">Price</Label>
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
                How it is paid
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
                  ? "Before the first card payment you add a bank account on Stripe, from Payouts. Until then this is paid to you directly."
                  : pay === "direct"
                    ? "The price is shown on your page. Nothing is taken from it."
                    : "Nothing to pay, for them or for you."}
              </p>
            </div>
          </>
        )}

        {step === 2 && (
          <div className="grid grid-cols-1 gap-x-7 gap-y-4 md:grid-cols-2">
            <div role="radiogroup" aria-label="Your hours" className="space-y-2">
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
                {WEEKDAYS.map(({ n, short }) => (
                  <div key={n}>
                    <span className="block text-center text-[0.625rem] font-medium uppercase leading-[0.875rem] text-muted-foreground">{short}</span>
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
                A start, not a promise: afterwards you paint the exact hours onto a week and add days off.
              </p>
              {preset >= 0 && preset < PRESETS.length && (
                <p className="mt-1.5 text-sm">
                  <span className="text-muted-foreground">In your time zone:</span> <span className="font-medium">{zoneLabel(zone)}</span>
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
                {copied === "link" ? "Copied" : "Copy link"}
              </Button>
              <Button variant="outline" className="bg-card" asChild>
                <a href={`/${savedHandle}`} target="_blank" rel="noreferrer">
                  See my page
                </a>
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-x-7 gap-y-4 md:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-3">
                  <p id="setup-message" className="text-sm font-medium">
                    A message you can send as it is
                  </p>
                  <button
                    type="button"
                    onClick={() => copy("message")}
                    className="inline-flex min-h-6 items-center gap-1.5 rounded-sm text-[0.8125rem] font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {copied === "message" ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    {copied === "message" ? "Copied" : "Copy"}
                  </button>
                </div>
                <p aria-labelledby="setup-message" className="mt-1.5 select-all rounded-lg border bg-background p-3 text-sm leading-[1.375rem]">
                  {message}
                </p>
              </div>

              <div>
                <p className="text-sm font-medium">When you have a minute</p>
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
                Back
              </Button>
            )}
            {step < 3 && (
              <Button type="button" variant="ghost" className={cn("text-muted-foreground", step === 0 && "-ml-3")} onClick={later} disabled={saving}>
                Finish later
              </Button>
            )}
          </div>
          {step < 3 ? (
            <Button type="button" variant="pen" size="lg" onClick={next} disabled={saving}>
              {saving && <LoaderCircle className="animate-spin" aria-hidden />}
              {saving ? "Saving…" : "Continue"}
              {!saving && <ArrowRight aria-hidden />}
            </Button>
          ) : noHours ? (
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" className="text-muted-foreground" onClick={leave}>
                Later
              </Button>
              <Button variant="pen" size="lg" asChild>
                <Link href="/expert/hours">
                  Mark my hours
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
          ) : (
            <Button variant="pen" size="lg" onClick={leave}>
              Go to my schedule
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
