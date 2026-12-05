import type React from "react"
import Link from "next/link"
import { getLocale, getTranslations } from "next-intl/server"
import {
  ArrowRight,
  CalendarCheck,
  CalendarPlus,
  Check,
  CreditCard,
  Info,
  Link2,
  MessageCircle,
  MessageSquare,
  Mic,
  MonitorUp,
  PenLine,
  PhoneOff,
  Puzzle,
  RotateCcw,
  ShieldCheck,
  Tag,
  UserRound,
  Users,
  Video,
  Wallet,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { LandingHero } from "@/components/landing-hero"
import { FeeCalculator, type PublicFees } from "@/components/fee-calculator"
import { createClient } from "@/lib/supabase/server"
import { billingConfigured } from "@/lib/billing-server"
import { emailConfigured } from "@/lib/email"
import { FREE_CANCEL_HOURS, countryName, formatCents, formatPercent } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"
import { PRO_FEATURES, PRO_PRICE_USD, freeFeatureLines } from "@/lib/billing"
import { CALL_OPENS_BEFORE_MIN } from "@/lib/call-window"
import { FEE_COMPARISON_CHECKED, MARKETPLACE_FEES, SHOW_FEE_COMPARISON } from "@/lib/fee-comparison"
import { dateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** What the database charges, for the page to quote. Null when it cannot be read. */
interface Schedule extends PublicFees {
  record_bps: number
  record_sessions: number
  rating_bps: number
  rating_min: number
  rating_reviews: number
  payout_fee_min_cents: number | null
  payout_fee_max_cents: number | null
}

async function readFacts() {
  const supabase = await createClient()
  const [{ data: schedule }, { data: countries }] = await Promise.all([
    supabase.rpc("fee_schedule"),
    supabase.from("payout_countries").select("code").eq("live_enabled", true),
  ])
  const codes = ((countries ?? []) as { code: string }[]).map((c) => c.code)
  return { schedule: (schedule as Schedule | null) ?? null, countries: codes }
}

/** Countries by name in the page's language, in that language's order. English keeps the names it always had. */
function countryNames(codes: string[], locale: string): string[] {
  if (locale === "en") return codes.map((code) => countryName(code)).sort((a, b) => a.localeCompare(b))
  const tag = dateLocale(locale)
  const names = new Intl.DisplayNames([tag], { type: "region" })
  const name = (code: string) => {
    try {
      return names.of(code.toUpperCase()) ?? code.toUpperCase()
    } catch {
      return code.toUpperCase()
    }
  }
  return codes.map(name).sort((a, b) => a.localeCompare(b, tag))
}

function Kicker({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={className ?? "type-kicker"}>{children}</p>
}

/** A line that opens with its name: the name stands out, the rest is quieter. The tags of those messages. */
const lead = (chunks: React.ReactNode) => <span className="font-medium">{chunks}</span>
const rest = (chunks: React.ReactNode) => <span className="text-muted-foreground">{chunks}</span>

/** Small pictures for the three steps: hours on a week, a link in a message, bookings in a list. */
async function StepPicture({ kind }: { kind: "hours" | "link" | "bookings" }) {
  const [t, locale] = await Promise.all([getTranslations("landing.how"), getLocale()])
  if (kind === "hours") {
    // Each column is a weekday, Monday first; the numbers are the share of the day each block takes.
    const week = [
      [3, -1, 2],
      [3, -3],
      [-1, 5],
      [3, -1, 2],
      [2, -4],
    ] as const
    // 1 January 2024 was a Monday.
    const weekday = new Intl.DateTimeFormat(dateLocale(locale), { weekday: "short", timeZone: "UTC" })
    return (
      <div aria-hidden className="grid h-[8.25rem] grid-cols-5 gap-1.5 rounded-lg border bg-card p-2.5">
        {week.map((blocks, day) => (
          <div key={day} className="flex flex-col gap-1">
            <span className="text-center text-[0.625rem] font-medium uppercase leading-3 text-muted-foreground">
              {weekday.format(new Date(Date.UTC(2024, 0, 1 + day)))}
            </span>
            {blocks.map((size, index) => (
              <span
                key={index}
                style={{ flex: `${Math.abs(size)} 1 0` }}
                className={size > 0 ? "rounded-[5px] border border-brand bg-brand-soft" : undefined}
              />
            ))}
          </div>
        ))}
      </div>
    )
  }
  if (kind === "link") {
    return (
      <div aria-hidden className="flex h-[8.25rem] flex-col justify-center gap-2.5 rounded-lg border bg-card p-3.5 text-[0.8125rem] leading-[1.125rem]">
        <p className="max-w-[85%] self-end rounded-xl rounded-br-sm bg-brand-soft px-3 py-2 text-brand-soft-foreground">
          {t.rich("link.picture.message", {
            address: `${BRAND.url.replace(/^https?:\/\/(www\.)?/, "")}/amelia`,
            b: (chunks) => <span className="font-semibold">{chunks}</span>,
          })}
        </p>
        <p className="self-start rounded-xl rounded-bl-sm bg-muted px-3 py-2">{t("link.picture.reply")}</p>
      </div>
    )
  }
  const rows = [
    { time: "16:00", who: t("bookings.picture.lesson"), done: true },
    { time: "18:00", who: t("bookings.picture.conversation"), done: true },
    { time: "19:00", who: t("bookings.picture.trial"), done: false },
  ]
  return (
    <div aria-hidden className="flex h-[8.25rem] flex-col justify-center divide-y rounded-lg border bg-card text-[0.8125rem] leading-[1.125rem]">
      {rows.map(({ time, who, done }) => (
        <div key={time} className="flex items-center gap-2.5 px-3 py-2">
          <span className="w-11 font-semibold tabular-nums">{time}</span>
          <span className="min-w-0 flex-1 truncate">{who}</span>
          <span
            className={
              done
                ? "rounded-md bg-success-soft px-1.5 py-px text-[0.6875rem] font-medium text-success-soft-foreground"
                : "rounded-md bg-warning-soft px-1.5 py-px text-[0.6875rem] font-medium text-warning-soft-foreground"
            }
          >
            {done ? t("bookings.picture.confirmed") : t("bookings.picture.toConfirm")}
          </span>
        </div>
      ))}
    </div>
  )
}

/** The signed-out home page. Rendered by app/page.tsx, which owns "/". */
export async function MarketingPage() {
  const [t, common, locale] = await Promise.all([getTranslations("landing"), getTranslations("common"), getLocale()])
  const paid = billingConfigured()
  const emails = emailConfigured()
  const { schedule, countries: countryCodes } = await readFacts()
  const countries = countryNames(countryCodes, locale)
  // Fees are quoted only where this site takes payments and the numbers could be read.
  const fees = paid ? schedule : null
  const site = BRAND.url.replace(/^https?:\/\/(www\.)?/, "")
  const brand = BRAND.name
  const hours = FREE_CANCEL_HOURS
  /** "25 min": a length as the session lists show it, always in minutes. */
  const minutes = (count: number) => common("duration.minutes", { count })

  const freedoms = [
    {
      key: "pay",
      icon: Wallet,
      title: t("freedom.pay.title"),
      text: paid ? t("freedom.pay.textCard", { brand }) : t("freedom.pay.textDirect"),
      mark: t("freedom.pay.mark", { percent: formatPercent(0) }),
    },
    {
      key: "meet",
      icon: Video,
      title: t("freedom.meet.title"),
      text: t("freedom.meet.text", { brand }),
      mark: t("freedom.meet.mark"),
    },
    {
      key: "talk",
      icon: MessageCircle,
      title: t("freedom.talk.title"),
      text: t("freedom.talk.text"),
      mark: t("freedom.talk.mark"),
    },
  ]

  const steps = [
    { picture: "hours" as const, title: t("how.hours.title"), text: t("how.hours.text") },
    { picture: "link" as const, title: t("how.link.title"), text: t("how.link.text") },
    { picture: "bookings" as const, title: t("how.bookings.title"), text: t("how.bookings.text") },
  ]

  const roomItems = [
    { key: "video", icon: Video, line: t.rich("room.items.video", { minutes: CALL_OPENS_BEFORE_MIN, b: lead, rest }) },
    { key: "screen", icon: MonitorUp, line: t.rich("room.items.screen", { b: lead, rest }) },
    { key: "chat", icon: MessageSquare, line: t.rich("room.items.chat", { b: lead, rest }) },
    { key: "board", icon: PenLine, line: t.rich("room.items.board", { b: lead, rest }) },
    ...(paid ? [{ key: "exercises", icon: Puzzle, line: t.rich("room.items.exercises", { b: lead, rest }) }] : []),
  ]

  const features = [
    { key: "page", icon: Link2, title: t("features.page.title"), text: t("features.page.text") },
    { key: "schedule", icon: CalendarCheck, title: t("features.schedule.title"), text: t("features.schedule.text") },
    { key: "clients", icon: Users, title: t("features.clients.title"), text: t("features.clients.text") },
    { key: "added", icon: CalendarPlus, title: t("features.added.title"), text: t("features.added.text") },
    ...(paid
      ? [
          { key: "paid", icon: CreditCard, title: t("features.paid.title"), text: t("features.paid.text") },
          { key: "protected", icon: ShieldCheck, title: t("features.protected.title"), text: t("features.protected.text", { hours }) },
        ]
      : []),
  ]

  const trades = [
    {
      key: "language",
      name: t("who.language.name"),
      line: t("who.language.line"),
      sessions: [
        { key: "trial", name: t("who.language.sessions.trial"), length: minutes(25) },
        { key: "lesson", name: t("who.language.sessions.lesson"), length: minutes(50) },
        { key: "conversation", name: t("who.language.sessions.conversation"), length: minutes(25) },
      ],
    },
    {
      key: "exam",
      name: t("who.exam.name"),
      line: t("who.exam.line"),
      sessions: [
        { key: "mock", name: t("who.exam.sessions.mock"), length: minutes(50) },
        { key: "maths", name: t("who.exam.sessions.maths"), length: minutes(60) },
        { key: "essay", name: t("who.exam.sessions.essay"), length: minutes(30) },
      ],
    },
    {
      key: "coaches",
      name: t("who.coaches.name"),
      line: t("who.coaches.line"),
      sessions: [
        { key: "intro", name: t("who.coaches.sessions.intro"), length: minutes(20) },
        { key: "coaching", name: t("who.coaches.sessions.coaching"), length: minutes(60) },
        { key: "cv", name: t("who.coaches.sessions.cv"), length: minutes(45) },
      ],
    },
    {
      key: "consultants",
      name: t("who.consultants.name"),
      line: t("who.consultants.line"),
      sessions: [
        { key: "discovery", name: t("who.consultants.sessions.discovery"), length: minutes(30) },
        { key: "consultation", name: t("who.consultants.sessions.consultation"), length: minutes(60) },
        { key: "code", name: t("who.consultants.sessions.code"), length: minutes(90) },
      ],
    },
  ]

  const forBookers = [
    {
      key: "price",
      icon: Tag,
      line: paid ? t.rich("bookers.priceWithFee", { b: lead, rest }) : t.rich("bookers.price", { b: lead, rest }),
    },
    {
      key: "account",
      icon: UserRound,
      line: emails ? t.rich("bookers.accountEmail", { b: lead, rest }) : t.rich("bookers.account", { b: lead, rest }),
    },
    paid
      ? { key: "refund", icon: RotateCcw, line: t.rich("bookers.refund", { hours, b: lead, rest }) }
      : { key: "install", icon: Video, line: t.rich("bookers.install", { b: lead, rest }) },
  ]

  const faq: { key: string; q: string; a: string; id?: string }[] = [
    { key: "pay", q: t("faq.pay.q"), a: paid ? t("faq.pay.aCard") : t("faq.pay.a") },
    { key: "ownLink", q: t("faq.ownLink.q"), a: t("faq.ownLink.a", { minutes: CALL_OPENS_BEFORE_MIN }) },
    { key: "bring", q: t("faq.bring.q"), a: t("faq.bring.a") },
    { key: "notTutor", q: t("faq.notTutor.q"), a: t("faq.notTutor.a") },
    ...(fees
      ? [
          {
            key: "fee",
            q: t("faq.fee.q", { brand }),
            a: t("faq.fee.a", {
              brand,
              floor: formatPercent(fees.floor_bps),
              base: formatPercent(fees.base_bps),
              recordDrop: formatPercent(fees.record_bps),
              sessions: fees.record_sessions,
              ratingDrop: formatPercent(fees.rating_bps),
              rating: String(fees.rating_min),
              reviews: fees.rating_reviews,
              serviceFee: formatCents(fees.service_fee_cents),
            }),
          },
          {
            key: "payout",
            q: t("faq.payout.q"),
            a:
              fees.payout_fee_min_cents && fees.payout_fee_max_cents
                ? t("faq.payout.aWithCost", { min: formatCents(fees.payout_fee_min_cents), max: formatCents(fees.payout_fee_max_cents) })
                : t("faq.payout.a"),
          },
          ...(countries.length > 0
            ? [
                {
                  key: "where",
                  id: "where",
                  q: t("faq.where.q"),
                  a: t("faq.where.a", {
                    count: countries.length,
                    // "a, b and c", joined the way the language joins a list.
                    countries: new Intl.ListFormat(dateLocale(locale), { style: "long", type: "conjunction" }).format(countries),
                  }),
                },
              ]
            : []),
          { key: "late", q: t("faq.late.q"), a: t("faq.late.a", { hours }) },
        ]
      : []),
    { key: "account", q: t("faq.account.q"), a: t("faq.account.a") },
    { key: "found", q: t("faq.found.q"), a: t("faq.found.a", { brand }) },
  ]

  const range = fees ? t("pricing.card.range", { low: formatPercent(fees.floor_bps).replace("%", ""), high: formatPercent(fees.base_bps) }) : ""

  return (
    <div className="min-h-screen">
      <SiteHeader localeSwitch phoneKeeps="create" />
      <main>
        <LandingHero site={site} />

        {/* Nothing is locked in */}
        <section id="freedom" className="scroll-mt-16 bg-primary text-primary-foreground">
          <div className="container py-14 md:py-20">
            <Kicker className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-primary-foreground/70">{t("freedom.kicker")}</Kicker>
            <h2 className="mt-3 max-w-[17em] text-balance font-heading text-[1.875rem] font-normal leading-[1.1] md:text-[2.75rem]">
              {t("freedom.title")}
            </h2>
            <p className="mt-4 max-w-2xl text-[1.0625rem] leading-7 text-primary-foreground/75">{t("freedom.text", { brand })}</p>
            <ul className="mt-9 grid grid-cols-1 gap-4 md:grid-cols-3">
              {freedoms.map(({ key, icon: Icon, title, text, mark }) => (
                <li key={key} className="rounded-xl border border-primary-foreground/20 p-6">
                  <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-brand text-brand-foreground">
                    <Icon className="size-[1.125rem]" />
                  </span>
                  <h3 className="mt-4 font-heading text-xl font-normal leading-[1.625rem]">{title}</h3>
                  <p className="mt-2 text-primary-foreground/75">{text}</p>
                  <p className="mt-3.5 text-sm font-semibold tabular-nums">{mark}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-16 border-b bg-card">
          <div className="container py-14 md:py-20">
            <Kicker>{t("how.kicker")}</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">{t("how.title")}</h2>
            <ol className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
              {steps.map((step, index) => (
                <li key={step.picture} className="flex flex-col gap-4 rounded-xl border bg-background p-6">
                  <StepPicture kind={step.picture} />
                  <div className="flex gap-3.5">
                    <span aria-hidden className="font-heading text-3xl leading-none text-brand tabular-nums">
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="type-h3">{step.title}</h3>
                      <p className="mt-1.5 text-muted-foreground">{step.text}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* The room */}
        <section id="room" className="scroll-mt-16 border-b">
          <div className="container grid grid-cols-1 items-center gap-10 py-14 md:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-16">
            <div>
              <Kicker>{t("room.kicker")}</Kicker>
              <h2 className="type-h1 mt-3 text-balance">{t("room.title")}</h2>
              <p className="mt-3.5 max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">{t("room.text")}</p>
              <ul className="mt-6 space-y-3">
                {roomItems.map(({ key, icon: Icon, line }) => (
                  <li key={key} className="flex items-start gap-3">
                    <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground">
                      <Icon className="size-4" />
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              {paid && (
                <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-muted-foreground">
                  <span className="rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4">{t("room.soonBadge")}</span>
                  {t("room.soonText")}
                </p>
              )}
            </div>

            {/* A picture of the room, not the room: nothing here is clickable. */}
            <div aria-hidden className="overflow-hidden rounded-2xl border-[1.5px] border-foreground bg-primary text-primary-foreground shadow-pen-lg">
              <div className="flex items-center justify-between gap-3 border-b border-primary-foreground/15 px-4 py-2.5 text-[0.8125rem]">
                <span className="font-medium">{t("room.picture.title")}</span>
                <span className="inline-flex items-center gap-1.5 rounded-md bg-primary-foreground/10 px-2 py-0.5 tabular-nums">
                  <span className="size-1.5 rounded-full bg-brand" />
                  24:12
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_9.5rem] gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <div className="relative flex aspect-[4/3] items-center justify-center rounded-xl bg-primary-foreground/10">
                  <span className="flex size-20 items-center justify-center rounded-full bg-warning-soft font-heading text-2xl text-warning-soft-foreground">
                    {t("room.picture.initials")}
                  </span>
                  <span className="absolute bottom-2 left-2 rounded bg-primary/70 px-1.5 py-0.5 text-xs font-medium">{t("room.picture.name")}</span>
                  <span className="absolute bottom-2 right-2 flex h-14 w-20 items-center justify-center rounded-lg border border-primary-foreground/40 bg-primary-foreground/15">
                    <span className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-soft-foreground">
                      {t("room.picture.ownInitials")}
                    </span>
                  </span>
                </div>
                <div className="flex flex-col justify-end gap-2 rounded-xl bg-card p-2.5 text-[0.75rem] leading-4 text-foreground">
                  <p className="self-start rounded-lg rounded-bl-sm bg-muted px-2 py-1.5">{t("room.picture.asked")}</p>
                  <p className="self-end rounded-lg rounded-br-sm bg-brand-soft px-2 py-1.5 text-brand-soft-foreground">{t("room.picture.answered")}</p>
                  <p className="rounded-md border px-2 py-1.5 text-muted-foreground">{t("room.picture.write")}</p>
                </div>
              </div>
              <div className="flex items-center justify-center gap-2 border-t border-primary-foreground/15 px-3 py-2.5">
                {[Mic, Video, MonitorUp, MessageSquare].map((Icon, index) => (
                  <span key={index} className={cn("flex size-10 items-center justify-center rounded-lg", index === 2 ? "bg-brand text-brand-foreground" : "bg-primary-foreground/10")}>
                    <Icon className="size-[1.125rem]" />
                  </span>
                ))}
                <span className="ml-2 flex h-10 items-center gap-1.5 rounded-lg bg-destructive px-3 text-[0.8125rem] font-semibold text-destructive-foreground">
                  <PhoneOff className="size-4" />
                  {t("room.picture.leave")}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* What you get */}
        <section className="border-b">
          <div className="container py-14 md:py-20">
            <Kicker>{t("features.kicker")}</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">{t("features.title")}</h2>
            <ul className="mt-8 grid grid-cols-1 gap-x-10 gap-y-7 md:grid-cols-2 lg:grid-cols-3">
              {features.map(({ key, icon: Icon, title, text }) => (
                <li key={key} className="flex items-start gap-3.5">
                  <span
                    aria-hidden
                    className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground"
                  >
                    <Icon className="size-[1.125rem]" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="type-h3">{title}</h3>
                    <p className="mt-1 text-muted-foreground">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Who it is for */}
        <section id="who" className="scroll-mt-16 border-b bg-brand-soft">
          <div className="container py-14 md:py-20">
            <Kicker className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-brand-soft-foreground">{t("who.kicker")}</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">{t("who.title")}</h2>
            <p className="mt-3.5 max-w-2xl text-[1.0625rem] leading-7 text-brand-soft-foreground">{t("who.text")}</p>
            <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {trades.map((trade) => (
                <li key={trade.key} className="flex flex-col gap-3 rounded-xl border border-brand/25 bg-card p-5">
                  <div>
                    <h3 className="type-h3">{trade.name}</h3>
                    <p className="mt-1 text-sm leading-[1.375rem] text-muted-foreground">{trade.line}</p>
                  </div>
                  <ul className="mt-auto space-y-1.5 border-t pt-3 text-[0.8125rem] leading-5">
                    {trade.sessions.map(({ key, name, length }) => (
                      <li key={key} className="flex justify-between gap-3">
                        <span>{name}</span>
                        <span className="whitespace-nowrap tabular-nums text-muted-foreground">{length}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-16 border-b bg-card">
          <div className="container py-14 md:py-20">
            <Kicker>{t("pricing.kicker")}</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">{paid ? t("pricing.titlePro") : t("pricing.title")}</h2>
            <p className="mt-3.5 max-w-2xl text-[1.0625rem] leading-7 text-muted-foreground">{t("pricing.text")}</p>

            <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="panel-action flex flex-col p-6 sm:p-7">
                <h3 className="type-h2">{t("pricing.free.name")}</h3>
                <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">{formatCents(0)}</p>
                <p className="mt-1.5 text-muted-foreground">{t("pricing.free.text")}</p>
                <ul className="mb-6 mt-5 space-y-2.5 border-t pt-5 text-sm leading-[1.375rem]">
                  {freeFeatureLines({ emails }).map((line) => (
                    <li key={line.key} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                      {t(`pricing.free.lines.${line.key}`)}
                    </li>
                  ))}
                </ul>
                <Button size="lg" className="mt-auto w-full" asChild>
                  <Link href="/signup?role=expert">{t("pricing.free.action")}</Link>
                </Button>
              </div>

              {paid && (
                <div className="flex flex-col rounded-xl border bg-background p-6 sm:p-7">
                  <h3 className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {t("pricing.pro.name")}
                    <span className="rounded-md bg-brand-soft px-2 py-0.5 font-sans text-xs font-medium text-brand-soft-foreground">
                      {t("pricing.pro.badge")}
                    </span>
                  </h3>
                  <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">
                    {t.rich("pricing.pro.price", {
                      price: formatCents(PRO_PRICE_USD * 100),
                      per: (chunks) => <span className="text-[0.9375rem] font-normal leading-6 tracking-normal text-muted-foreground">{chunks}</span>,
                    })}
                  </p>
                  <p className="mt-1.5 text-muted-foreground">{t("pricing.pro.text")}</p>
                  <div className="mb-6 mt-5 space-y-[1.125rem] border-t pt-5">
                    {PRO_FEATURES.map((group) => (
                      <div key={group.key}>
                        <h4 className="type-overline font-semibold tracking-[0.06em]">{t(`pricing.pro.groups.${group.key}`)}</h4>
                        <ul className="mt-2 space-y-2 text-sm leading-[1.375rem]">
                          {group.lines.map((line) => (
                            <li key={line.key} className="flex items-start gap-2.5">
                              <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                              <span className="min-w-0 flex-1">{t.rich(`pricing.pro.lines.${line.key}`, { b: lead, rest })}</span>
                              {line.soon && (
                                <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4 text-muted-foreground">
                                  {t("pricing.pro.soon")}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <Button variant="outline" size="lg" className="mt-auto w-full bg-card" asChild>
                    <Link href="/signup?role=expert">{t("pricing.pro.action")}</Link>
                  </Button>
                </div>
              )}
            </div>

            {fees && (
              <div className="mt-5 grid grid-cols-1 gap-x-14 gap-y-7 rounded-xl border bg-background p-6 sm:p-7 lg:grid-cols-2">
                <div>
                  <h3 className="type-h2">{t("pricing.card.title")}</h3>
                  <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">{range}</p>
                  <p className="mt-1.5 max-w-[30rem] text-muted-foreground">
                    {countries.length > 0
                      ? t.rich("pricing.card.textCountries", {
                          brand,
                          count: countries.length,
                          link: (chunks) => (
                            <Link href="#where" className="font-medium text-brand underline-offset-4 hover:underline">
                              {chunks}
                            </Link>
                          ),
                        })
                      : t("pricing.card.text", { brand })}
                  </p>
                  <p className="mt-4 flex max-w-[30rem] items-start gap-2 rounded-lg bg-brand-soft p-3 text-sm leading-[1.375rem] text-brand-soft-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      {t("pricing.card.steps", {
                        base: formatPercent(fees.base_bps),
                        floor: formatPercent(fees.floor_bps),
                        recordDrop: formatPercent(fees.record_bps),
                        sessions: fees.record_sessions,
                        ratingDrop: formatPercent(fees.rating_bps),
                      })}
                    </span>
                  </p>
                </div>
                <FeeCalculator fees={fees}>
                  {fees.payout_fee_min_cents && fees.payout_fee_max_cents
                    ? t("calculator.noteWithPayout", {
                        fee: formatCents(fees.service_fee_cents),
                        min: formatCents(fees.payout_fee_min_cents),
                        max: formatCents(fees.payout_fee_max_cents),
                      })
                    : t("calculator.note", { fee: formatCents(fees.service_fee_cents) })}
                </FeeCalculator>
              </div>
            )}

            {/* Beside the marketplaces tutors come from. Shown only once switched on. */}
            {fees && SHOW_FEE_COMPARISON && (
              <div className="mt-5 rounded-xl border bg-background p-6 sm:p-7">
                <h3 className="type-h3">Beside the tutoring marketplaces</h3>
                <p className="mt-1.5 max-w-prose text-muted-foreground">
                  They find you students, and charge for it. {BRAND.name} is for the students you already have, or find
                  yourself: you keep them, and most of what they pay.
                </p>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[34rem] border-separate border-spacing-0 text-left text-sm">
                    <thead>
                      <tr className="text-[0.8125rem] text-muted-foreground">
                        <th scope="col" className="border-b py-2 pr-4 font-medium">
                          &nbsp;
                        </th>
                        <th scope="col" className="border-b py-2 pr-4 font-medium">
                          Taken from a lesson
                        </th>
                        <th scope="col" className="border-b py-2 font-medium">
                          From the first lesson with a new student
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="bg-brand-soft text-brand-soft-foreground">
                        <th scope="row" className="rounded-l-lg py-3 pl-3 pr-4 font-semibold">
                          {BRAND.name}, paid by card
                        </th>
                        <td className="py-3 pr-4">
                          <span className="font-semibold tabular-nums">{range}</span>
                          <span className="block text-[0.8125rem]">Falls with sessions held and good reviews.</span>
                        </td>
                        <td className="rounded-r-lg py-3 pr-3">The same as any other</td>
                      </tr>
                      <tr>
                        <th scope="row" className="border-b py-3 pl-3 pr-4 font-semibold">
                          {BRAND.name}, paid to you directly
                        </th>
                        <td className="border-b py-3 pr-4 font-semibold tabular-nums">0%</td>
                        <td className="border-b py-3">Nothing</td>
                      </tr>
                      {MARKETPLACE_FEES.map((row) => (
                        <tr key={row.name}>
                          <th scope="row" className="border-b py-3 pl-3 pr-4 font-medium">
                            {row.name}
                          </th>
                          <td className="border-b py-3 pr-4">
                            <span className="font-medium tabular-nums">{row.fee}</span>
                            <span className="block text-[0.8125rem] text-muted-foreground">{row.detail}</span>
                          </td>
                          <td className="border-b py-3">{row.first}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
                  Their figures are from their own pages, read on {FEE_COMPARISON_CHECKED}:{" "}
                  {MARKETPLACE_FEES.map((row, index) => (
                    <span key={row.name}>
                      {index > 0 && ", "}
                      <a href={row.source} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">
                        {row.name}
                      </a>
                    </span>
                  ))}
                  . They can change them; so can we, and ours are always on this page.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* For the people who book */}
        <section className="border-b">
          <div className="container grid grid-cols-1 items-center gap-10 py-14 md:py-20 lg:grid-cols-2 lg:gap-16">
            <div>
              <Kicker>{t("bookers.kicker")}</Kicker>
              <h2 className="type-h1 mt-3 text-balance">{t("bookers.title")}</h2>
              <p className="mt-3.5 max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">{t("bookers.text")}</p>
              <Button variant="outline" size="lg" className="mt-6 bg-card" asChild>
                <Link href="/experts">
                  {t("bookers.action")}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
            <ul className="row-list">
              {forBookers.map(({ key, icon: Icon, line }) => (
                <li key={key} className="flex items-start gap-3.5 px-5 py-4">
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Questions */}
        <section className="border-b bg-card">
          <div className="container grid grid-cols-1 gap-8 py-14 md:py-20 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
            <div>
              <Kicker>{t("faq.kicker")}</Kicker>
              <h2 className="type-h1 mt-3 text-balance">{t("faq.title")}</h2>
            </div>
            <div className="row-list bg-background">
              {faq.map((item, index) => (
                <details key={item.key} id={item.id} open={index === 0} className="group scroll-mt-20">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-medium [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <ArrowRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90"
                    />
                  </summary>
                  <p className="max-w-[62ch] px-5 pb-5 text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className="relative isolate overflow-hidden">
          <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
          <div className="container flex flex-col items-center gap-4 py-16 text-center md:py-24">
            <h2 className="max-w-[16em] text-balance font-heading text-[1.875rem] font-normal leading-[1.1] md:text-[2.75rem]">
              {t("closing.title")}
            </h2>
            <p className="max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">{t("closing.text")}</p>
            <Button variant="pen" size="lg" className="mt-2" asChild>
              <Link href="/signup?role=expert">
                {t("closing.action")}
                <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}
