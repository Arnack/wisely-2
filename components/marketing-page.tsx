import type React from "react"
import Link from "next/link"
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
import { PRO_FEATURES, PRO_PRICE_USD, freeFeatures } from "@/lib/billing"
import { FEE_COMPARISON_CHECKED, MARKETPLACE_FEES, SHOW_FEE_COMPARISON } from "@/lib/fee-comparison"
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
  const names = ((countries ?? []) as { code: string }[])
    .map((c) => countryName(c.code))
    .sort((a, b) => a.localeCompare(b))
  return { schedule: (schedule as Schedule | null) ?? null, countries: names }
}

/** "a, b and c" */
function list(items: string[]) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

function Kicker({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={className ?? "type-kicker"}>{children}</p>
}

/** Small pictures for the three steps: hours on a week, a link in a message, bookings in a list. */
function StepPicture({ kind }: { kind: "hours" | "link" | "bookings" }) {
  if (kind === "hours") {
    // Each column is a weekday; the numbers are the share of the day each block takes.
    const week = [
      ["Mon", [3, -1, 2]],
      ["Tue", [3, -3]],
      ["Wed", [-1, 5]],
      ["Thu", [3, -1, 2]],
      ["Fri", [2, -4]],
    ] as const
    return (
      <div aria-hidden className="grid h-[8.25rem] grid-cols-5 gap-1.5 rounded-lg border bg-card p-2.5">
        {week.map(([day, blocks]) => (
          <div key={day} className="flex flex-col gap-1">
            <span className="text-center text-[0.625rem] font-medium uppercase leading-3 text-muted-foreground">{day}</span>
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
          Pick any time that suits you: <span className="font-semibold">{BRAND.url.replace(/^https?:\/\/(www\.)?/, "")}/amelia</span>
        </p>
        <p className="self-start rounded-xl rounded-bl-sm bg-muted px-3 py-2">Booked Thursday at 18:00</p>
      </div>
    )
  }
  const rows = [
    ["16:00", "Marta K. · Lesson", "Confirmed", true],
    ["18:00", "Jun S. · Conversation", "Confirmed", true],
    ["19:00", "Ana P. · Trial lesson", "To confirm", false],
  ] as const
  return (
    <div aria-hidden className="flex h-[8.25rem] flex-col justify-center divide-y rounded-lg border bg-card text-[0.8125rem] leading-[1.125rem]">
      {rows.map(([time, who, status, done]) => (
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
            {status}
          </span>
        </div>
      ))}
    </div>
  )
}

/** The signed-out home page. Rendered by app/page.tsx, which owns "/". */
export async function MarketingPage() {
  const paid = billingConfigured()
  const emails = emailConfigured()
  const { schedule, countries } = await readFacts()
  // Fees are quoted only where this site takes payments and the numbers could be read.
  const fees = paid ? schedule : null
  const site = BRAND.url.replace(/^https?:\/\/(www\.)?/, "")

  const freedoms = [
    {
      icon: Wallet,
      title: "Get paid any way you like",
      text: paid
        ? `By card through ${BRAND.name}, or straight to you: bank transfer, PayPal, Wise, cash. On what is paid to you directly we charge nothing and ask nothing.`
        : "Bank transfer, PayPal, Wise, cash: your clients pay you the way they already do. We charge nothing and ask nothing.",
      mark: "0% on direct payments",
    },
    {
      icon: Video,
      title: "Meet wherever you like",
      text: `${BRAND.name} has a live video room of its own, there if you want it. Or put in your own Zoom, Google Meet or Teams link, for every session or for a single booking.`,
      mark: "Any call link works",
    },
    {
      icon: MessageCircle,
      title: "Talk to them directly",
      text: "You see every client's email and the phone or messenger they left. Write, call and arrange things your own way. Nothing is hidden or filtered.",
      mark: "Contacts are always visible",
    },
  ]

  const steps = [
    {
      picture: "hours" as const,
      title: "Add your sessions and hours",
      text: "Give each kind of session a name, a length and a price. Then paint the hours you work onto a week, in your own time zone.",
    },
    {
      picture: "link" as const,
      title: "Send your link",
      text: "In a message, your bio or your email signature. People see your open times in their own time zone and book in a minute.",
    },
    {
      picture: "bookings" as const,
      title: "Bookings land in your schedule",
      text: "Confirmed at once or after your approval, as you choose. For a time agreed by message, add the session yourself.",
    },
  ]

  const features = [
    {
      icon: Link2,
      title: "A booking page of your own",
      text: "Your sessions and prices, your open times, reviews and an introduction video, on one page with your name in the address.",
    },
    {
      icon: CalendarCheck,
      title: "A schedule that keeps itself",
      text: "Open times follow your hours and the bookings you already have. Nobody books a time you have not offered, and no two bookings overlap.",
    },
    {
      icon: Users,
      title: "Your clients in one place",
      text: "Everyone who books has a record: their sessions, how to reach them and your own notes. Add the people you already work with.",
    },
    {
      icon: CalendarPlus,
      title: "Add sessions yourself",
      text: "Agreed a time by message? Put it in your schedule in a few taps: once, or every week for a whole term.",
    },
    ...(paid
      ? [
          {
            icon: CreditCard,
            title: "Paid your way",
            text: "By card when booking, with your share sent to your bank every week, or directly to you with no fee. You choose for each kind of session.",
          },
          {
            icon: ShieldCheck,
            title: "Your time is protected",
            text: `A client can cancel up to ${FREE_CANCEL_HOURS} hours before and get the price back. Later than that, a session paid by card is still paid.`,
          },
        ]
      : []),
  ]

  const trades = [
    {
      name: "Language tutors",
      line: "Lessons, conversation practice and a trial for new students.",
      sessions: [
        ["Trial lesson", "25 min"],
        ["Lesson", "50 min"],
        ["Conversation", "25 min"],
      ],
    },
    {
      name: "Exam and subject tutors",
      line: "Regular lessons through the term, and mocks before the exam.",
      sessions: [
        ["IELTS speaking mock", "50 min"],
        ["Maths, GCSE", "60 min"],
        ["Essay feedback", "30 min"],
      ],
    },
    {
      name: "Coaches and mentors",
      line: "A first call for free, then sessions when it suits you both.",
      sessions: [
        ["Intro call", "20 min"],
        ["Coaching session", "60 min"],
        ["CV review", "45 min"],
      ],
    },
    {
      name: "Consultants",
      line: "Paid by the hour, by card or on your own invoice.",
      sessions: [
        ["Discovery call", "30 min"],
        ["Consultation", "60 min"],
        ["Code review", "90 min"],
      ],
    },
  ]

  const forBookers = [
    {
      icon: Tag,
      title: "The price comes first.",
      text: paid
        ? "They see it before they pick a time, with any service fee and the total."
        : "They see it before they pick a time.",
    },
    {
      icon: UserRound,
      title: "No account needed.",
      text: emails
        ? "A name and an email. The link to the booking comes by email: to join, move it to a calendar or cancel."
        : "A name and an email. The booking has a link of its own: to join, move it to a calendar or cancel.",
    },
    paid
      ? {
          icon: RotateCcw,
          title: "Cancel in time, get the price back.",
          text: `Up to ${FREE_CANCEL_HOURS} hours before the start. The small service fee is not refunded.`,
        }
      : {
          icon: Video,
          title: "Nothing to install.",
          text: "The session opens straight from their booking, or wherever you already meet.",
        },
  ]

  const faq: { q: string; a: string; id?: string }[] = [
    {
      q: "Do my clients have to pay through the site?",
      a: paid
        ? "No, and we will never push you to. For each kind of session you choose: by card when booking, or directly to you in whatever way you already use. A session paid directly carries no fee; you tell the client how to pay and mark it as paid yourself."
        : "No. Your clients pay you directly, in whatever way you already use, and we take nothing.",
    },
    {
      q: "Can I keep using Zoom or Google Meet?",
      a: "Yes. Add your link once and every booking carries it, or set a different link for one booking. The site's own live room is there for when you want it, and it opens 15 minutes before the start.",
    },
    {
      q: "Can I bring the students I already have?",
      a: "Yes, that is what it is for. Send them your link and they book themselves, with no account. Or add their sessions yourself from your schedule: a whole term of weekly lessons at once, if you like.",
    },
    {
      q: "I am not a tutor. Is this for me?",
      a: "If people book your time, yes: coaches, mentors, consultants and other experts use the same pages. You say what you do on your page, and it then speaks of sessions and clients instead of lessons and students.",
    },
    ...(fees
      ? [
          {
            q: `How much does ${BRAND.name} take?`,
            a: `Nothing on sessions paid to you directly. On a session paid by card through ${BRAND.name}, from ${formatPercent(fees.floor_bps)} to ${formatPercent(fees.base_bps)} of its price: it starts at ${formatPercent(fees.base_bps)}, falls by ${formatPercent(fees.record_bps)} after ${fees.record_sessions} paid sessions with no disputed payment in the past year, and by ${formatPercent(fees.rating_bps)} with a rating of ${fees.rating_min} or higher from ${fees.rating_reviews} clients who paid. Card costs are covered by a ${formatCents(fees.service_fee_cents)} service fee the client pays. There is no monthly charge.`,
          },
          {
            q: "When am I paid for card payments?",
            a: `Your share goes to your bank account once a week, for the sessions whose payment has cleared (about a week after each one).${
              fees.payout_fee_min_cents && fees.payout_fee_max_cents
                ? ` Stripe's cost for that payout, from ${formatCents(fees.payout_fee_min_cents)} to ${formatCents(fees.payout_fee_max_cents)} depending on the country, is taken from it once.`
                : ""
            } Prices are in US dollars, and Stripe converts your share to your bank's currency.`,
          },
          ...(countries.length > 0
            ? [
                {
                  id: "where",
                  q: "Where do I need to live?",
                  a: `Anywhere, to take bookings and be paid directly. To be paid out for card payments, your bank account has to be in one of ${countries.length} countries: ${list(countries)}.`,
                },
              ]
            : []),
          {
            q: "What if a client cancels late?",
            a: `A client can cancel up to ${FREE_CANCEL_HOURS} hours before the start and gets the price back. Later than that, a session paid by card is charged and you are paid.`,
          },
        ]
      : []),
    {
      q: "Does the person booking need an account?",
      a: "No. They leave a name and an email address and get a link to their booking. An account, if they want one, keeps their sessions in one place.",
    },
    {
      q: "Will new clients find me here?",
      a: `Mostly through you, for now. There is a directory of people who chose to be listed, and one switch adds your page to it. But ${BRAND.name} is built first for the clients you already have and the ones you bring with your link; the directory will matter more as more pages join it.`,
    },
  ]

  const range = fees ? `${formatPercent(fees.floor_bps).replace("%", "")}–${formatPercent(fees.base_bps)}` : ""

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main>
        <LandingHero site={site} />

        {/* Nothing is locked in */}
        <section id="freedom" className="scroll-mt-16 bg-primary text-primary-foreground">
          <div className="container py-14 md:py-20">
            <Kicker className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-primary-foreground/70">No lock-in</Kicker>
            <h2 className="mt-3 max-w-[17em] text-balance font-heading text-[1.875rem] font-normal leading-[1.1] md:text-[2.75rem]">
              Your clients are yours. We don&apos;t stand in between.
            </h2>
            <p className="mt-4 max-w-2xl text-[1.0625rem] leading-7 text-primary-foreground/75">
              A marketplace takes a share of every lesson, keeps contacts to itself and makes you meet on its own video.{" "}
              {BRAND.name} is a tool you use. It limits none of that.
            </p>
            <ul className="mt-9 grid grid-cols-1 gap-4 md:grid-cols-3">
              {freedoms.map(({ icon: Icon, title, text, mark }) => (
                <li key={title} className="rounded-xl border border-primary-foreground/20 p-6">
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
            <Kicker>How it works</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">Set it up once. After that, it runs on a link.</h2>
            <ol className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
              {steps.map((step, index) => (
                <li key={step.title} className="flex flex-col gap-4 rounded-xl border bg-background p-6">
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
              <Kicker>The live room</Kicker>
              <h2 className="type-h1 mt-3 text-balance">Every booking comes with a room of its own</h2>
              <p className="mt-3.5 max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">
                One click from the booking and you are face to face. Nothing to install, and no account for the person
                you meet.
              </p>
              <ul className="mt-6 space-y-3">
                {[
                  { icon: Video, title: "Video and sound", text: "that start with one click, 15 minutes before the time." },
                  { icon: MonitorUp, title: "Screen sharing", text: "for slides, a text you read together, or code." },
                  { icon: MessageSquare, title: "Chat beside the call", text: "for a link, a word, a correction." },
                  { icon: PenLine, title: "A whiteboard", text: "you both draw and type on, next to the video." },
                  ...(paid
                    ? [{ icon: Puzzle, title: "Exercises", text: "you write yourself or draft with AI: gaps to fill, words to drag, pairs to match. Answered live, marked at once, and given as homework. With Pro." }]
                    : []),
                ].map(({ icon: Icon, title, text }) => (
                  <li key={title} className="flex items-start gap-3">
                    <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground">
                      <Icon className="size-4" />
                    </span>
                    <span>
                      <span className="font-medium">{title}</span> <span className="text-muted-foreground">{text}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {paid && (
                <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-muted-foreground">
                  <span className="rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4">Soon, with Pro</span>
                  Materials on screen: PDFs and slides you mark up together.
                </p>
              )}
            </div>

            {/* A picture of the room, not the room: nothing here is clickable. */}
            <div aria-hidden className="overflow-hidden rounded-2xl border-[1.5px] border-foreground bg-primary text-primary-foreground shadow-pen-lg">
              <div className="flex items-center justify-between gap-3 border-b border-primary-foreground/15 px-4 py-2.5 text-[0.8125rem]">
                <span className="font-medium">Lesson with Marta</span>
                <span className="inline-flex items-center gap-1.5 rounded-md bg-primary-foreground/10 px-2 py-0.5 tabular-nums">
                  <span className="size-1.5 rounded-full bg-brand" />
                  24:12
                </span>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_9.5rem] gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <div className="relative flex aspect-[4/3] items-center justify-center rounded-xl bg-primary-foreground/10">
                  <span className="flex size-20 items-center justify-center rounded-full bg-warning-soft font-heading text-2xl text-warning-soft-foreground">
                    MK
                  </span>
                  <span className="absolute bottom-2 left-2 rounded bg-primary/70 px-1.5 py-0.5 text-xs font-medium">Marta</span>
                  <span className="absolute bottom-2 right-2 flex h-14 w-20 items-center justify-center rounded-lg border border-primary-foreground/40 bg-primary-foreground/15">
                    <span className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-soft-foreground">
                      AH
                    </span>
                  </span>
                </div>
                <div className="flex flex-col justify-end gap-2 rounded-xl bg-card p-2.5 text-[0.75rem] leading-4 text-foreground">
                  <p className="self-start rounded-lg rounded-bl-sm bg-muted px-2 py-1.5">Can you send the cue card?</p>
                  <p className="self-end rounded-lg rounded-br-sm bg-brand-soft px-2 py-1.5 text-brand-soft-foreground">Here it is, page 2</p>
                  <p className="rounded-md border px-2 py-1.5 text-muted-foreground">Write a message</p>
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
                  Leave
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* What you get */}
        <section className="border-b">
          <div className="container py-14 md:py-20">
            <Kicker>What you get</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">Bookings, clients and sessions, without the admin</h2>
            <ul className="mt-8 grid grid-cols-1 gap-x-10 gap-y-7 md:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-3.5">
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
            <Kicker className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-brand-soft-foreground">Who it&apos;s for</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">Made with tutors. Works for anyone who sells their time.</h2>
            <p className="mt-3.5 max-w-2xl text-[1.0625rem] leading-7 text-brand-soft-foreground">
              Your page speaks the language of your field: lessons and students for a tutor, sessions and clients for
              everyone else.
            </p>
            <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {trades.map((trade) => (
                <li key={trade.name} className="flex flex-col gap-3 rounded-xl border border-brand/25 bg-card p-5">
                  <div>
                    <h3 className="type-h3">{trade.name}</h3>
                    <p className="mt-1 text-sm leading-[1.375rem] text-muted-foreground">{trade.line}</p>
                  </div>
                  <ul className="mt-auto space-y-1.5 border-t pt-3 text-[0.8125rem] leading-5">
                    {trade.sessions.map(([name, length]) => (
                      <li key={name} className="flex justify-between gap-3">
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
            <Kicker>Pricing</Kicker>
            <h2 className="type-h1 mt-3 max-w-[18em] text-balance">
              {paid ? "Free to run your bookings. Pro when you want more." : "Free to run your bookings."}
            </h2>
            <p className="mt-3.5 max-w-2xl text-[1.0625rem] leading-7 text-muted-foreground">
              No monthly charge for taking bookings, and no fee on anything paid to you directly.
            </p>

            <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="panel-action flex flex-col p-6 sm:p-7">
                <h3 className="type-h2">Free</h3>
                <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">$0</p>
                <p className="mt-1.5 text-muted-foreground">Everything you need to take bookings, for as long as you like.</p>
                <ul className="mb-6 mt-5 space-y-2.5 border-t pt-5 text-sm leading-[1.375rem]">
                  {freeFeatures({ emails }).map((line) => (
                    <li key={line} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                      {line}
                    </li>
                  ))}
                </ul>
                <Button size="lg" className="mt-auto w-full" asChild>
                  <Link href="/signup?role=expert">Create your page</Link>
                </Button>
              </div>

              {paid && (
                <div className="flex flex-col rounded-xl border bg-background p-6 sm:p-7">
                  <h3 className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    Pro
                    <span className="rounded-md bg-brand-soft px-2 py-0.5 font-sans text-xs font-medium text-brand-soft-foreground">
                      Everything in Free, and
                    </span>
                  </h3>
                  <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">
                    ${PRO_PRICE_USD}
                    <span className="text-[0.9375rem] font-normal leading-6 tracking-normal text-muted-foreground"> a month</span>
                  </p>
                  <p className="mt-1.5 text-muted-foreground">More ways to sell your time, and a room made for teaching.</p>
                  <div className="mb-6 mt-5 space-y-[1.125rem] border-t pt-5">
                    {PRO_FEATURES.map((group) => (
                      <div key={group.group}>
                        <h4 className="type-overline font-semibold tracking-[0.06em]">{group.group}</h4>
                        <ul className="mt-2 space-y-2 text-sm leading-[1.375rem]">
                          {group.lines.map((line) => (
                            <li key={line.name} className="flex items-start gap-2.5">
                              <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                              <span className="min-w-0 flex-1">
                                <span className="font-medium">{line.name}</span>{" "}
                                <span className="text-muted-foreground">{line.text}</span>
                              </span>
                              {line.soon && (
                                <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4 text-muted-foreground">
                                  Soon
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <Button variant="outline" size="lg" className="mt-auto w-full bg-card" asChild>
                    <Link href="/signup?role=expert">Start free, add Pro later</Link>
                  </Button>
                </div>
              )}
            </div>

            {fees && (
              <div className="mt-5 grid grid-cols-1 gap-x-14 gap-y-7 rounded-xl border bg-background p-6 sm:p-7 lg:grid-cols-2">
                <div>
                  <h3 className="type-h2">Get paid from anywhere in the world</h3>
                  <p className="mt-2.5 text-[2.75rem] font-semibold leading-[3rem] tracking-[-0.01em] tabular-nums">{range}</p>
                  <p className="mt-1.5 max-w-[30rem] text-muted-foreground">
                    of the session price, when a client pays by card through {BRAND.name}. They pay from any country, in
                    a minute; your share reaches your bank account every week, in your own currency.
                    {countries.length > 0 && (
                      <>
                        {" "}
                        Payouts go to banks in {countries.length} countries:{" "}
                        <Link href="#where" className="font-medium text-brand underline-offset-4 hover:underline">
                          see which
                        </Link>
                        .
                      </>
                    )}
                  </p>
                  <p className="mt-4 flex max-w-[30rem] items-start gap-2 rounded-lg bg-brand-soft p-3 text-sm leading-[1.375rem] text-brand-soft-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      It starts at {formatPercent(fees.base_bps)}, drops by {formatPercent(fees.record_bps)} after{" "}
                      {fees.record_sessions} paid sessions and by {formatPercent(fees.rating_bps)} more with good reviews.
                      Never above {formatPercent(fees.base_bps)}, never below {formatPercent(fees.floor_bps)}. Anything
                      paid to you directly has no fee at all.
                    </span>
                  </p>
                </div>
                <FeeCalculator fees={fees}>
                  Card costs are not taken from this: a {formatCents(fees.service_fee_cents)} service fee on the
                  client&apos;s side covers them.
                  {fees.payout_fee_min_cents && fees.payout_fee_max_cents
                    ? ` Each weekly payout has a bank cost, from ${formatCents(fees.payout_fee_min_cents)} to ${formatCents(fees.payout_fee_max_cents)} by country, taken from the payout.`
                    : ""}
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
              <Kicker>For the people who book you</Kicker>
              <h2 className="type-h1 mt-3 text-balance">Easy on their side too</h2>
              <p className="mt-3.5 max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">
                Booking takes about a minute, mostly on a phone, and nobody is asked to sign up for anything first.
              </p>
              <Button variant="outline" size="lg" className="mt-6 bg-card" asChild>
                <Link href="/experts">
                  See pages in the directory
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
            <ul className="row-list">
              {forBookers.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-3.5 px-5 py-4">
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
                  <span>
                    <span className="font-medium">{title}</span> <span className="text-muted-foreground">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Questions */}
        <section className="border-b bg-card">
          <div className="container grid grid-cols-1 gap-8 py-14 md:py-20 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
            <div>
              <Kicker>Questions</Kicker>
              <h2 className="type-h1 mt-3 text-balance">What people ask first</h2>
            </div>
            <div className="row-list bg-background">
              {faq.map((item, index) => (
                <details key={item.q} id={item.id} open={index === 0} className="group scroll-mt-20">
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
              Take your next booking on a link of your own
            </h2>
            <p className="max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">
              Add a session, set your hours and send the link. It takes a few minutes.
            </p>
            <Button variant="pen" size="lg" className="mt-2" asChild>
              <Link href="/signup?role=expert">
                Create your booking page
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
