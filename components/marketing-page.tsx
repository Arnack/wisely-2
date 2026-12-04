import type React from "react"
import Link from "next/link"
import { ArrowRight, CalendarCheck, Code2, CreditCard, Link2, RotateCcw, Search, ShieldCheck, Star, Tag, UserRound, Users, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { PenTick, PenUnderline } from "@/components/pen-marks"
import { FeeCalculator, type PublicFees } from "@/components/fee-calculator"
import { createClient } from "@/lib/supabase/server"
import { billingConfigured } from "@/lib/billing-server"
import { emailConfigured } from "@/lib/email"
import { FREE_CANCEL_HOURS, countryName, feeAt, formatCents, formatPercent } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"
import { PRO_PRICE_USD } from "@/lib/billing"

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

/** An illustration of a tutor's page and what they receive, not a real person. */
function ExampleLesson({ fees }: { fees: PublicFees | null }) {
  const slots = ["09:00", "10:00", "18:00", "19:00"]
  const price = 2000
  return (
    <figure className="mx-auto w-full max-w-sm">
      <div aria-hidden className="rounded-xl border bg-card shadow-md">
        <div className="flex items-center gap-3 p-5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand-soft-foreground">
            AH
          </div>
          <div className="min-w-0 flex-1">
            <p className="type-h3 truncate">Amelia Hart</p>
            <p className="truncate text-sm text-muted-foreground">English for IELTS and interviews</p>
          </div>
          <p className="flex items-center gap-1 text-sm font-medium tabular-nums">
            <Star className="size-4 fill-star text-star" />
            4.9
          </p>
        </div>
        <div className="border-t p-5">
          <p className="type-overline">Thu 22 Oct</p>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {slots.map((slot) => (
              <span
                key={slot}
                className={
                  slot === "18:00"
                    ? "flex h-10 items-center justify-center rounded-md bg-brand text-sm font-medium tabular-nums text-brand-foreground"
                    : "flex h-10 items-center justify-center rounded-md border border-input text-sm font-medium tabular-nums"
                }
              >
                {slot}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between border-t p-5">
          <p className="text-sm text-muted-foreground">60 min · video lesson</p>
          <p className="type-figure text-lg">{formatCents(price)}</p>
        </div>
      </div>
      {fees && (
        <div
          aria-hidden
          className="panel-action ml-6 mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
        >
          <div>
            <p className="type-overline">You receive</p>
            <p className="text-[0.8125rem] tabular-nums text-muted-foreground">
              after {BRAND.name}&apos;s {formatPercent(fees.base_bps)}, {formatCents(feeAt(price, fees.base_bps))}
            </p>
          </div>
          <p className="type-figure text-2xl">{formatCents(price - feeAt(price, fees.base_bps))}</p>
        </div>
      )}
      <figcaption className="mt-3 text-center text-[0.8125rem] text-muted-foreground">
        An example: your page as a student sees it{fees ? ", and what you receive" : ""}
      </figcaption>
    </figure>
  )
}

function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="type-kicker">{children}</p>
}

/** The signed-out home page, for language tutors first. Rendered by app/page.tsx, which owns "/". */
export async function MarketingPage() {
  const paid = billingConfigured()
  const emails = emailConfigured()
  const { schedule, countries } = await readFacts()
  // Fees are quoted only where this site takes payments and the numbers could be read.
  const fees = paid ? schedule : null

  const features = [
    {
      icon: Link2,
      title: "A booking page of your own",
      text: "Your lessons with their lengths and prices, your open times, reviews and a video. Send the link: students pick a time and book, with no account.",
    },
    {
      icon: CalendarCheck,
      title: "A schedule that keeps itself",
      text: "Set your weekly hours and days off once. Open times follow them and the bookings you have, in each student's own time zone. Confirm at once, or approve each request.",
    },
    ...(paid
      ? [
          {
            icon: CreditCard,
            title: "Paid your way",
            text: "By card when booking, with your share sent to your bank every week, or directly to you with no fee. You choose for each kind of lesson.",
          },
        ]
      : []),
    {
      icon: Users,
      title: "Your students in one place",
      text: "Everyone who books has a record with their lessons, how to reach them and your own notes. Add the students you already have.",
    },
    {
      icon: Video,
      title: "In the browser, or where you already meet",
      text: "Each lesson has a room that opens 15 minutes before the start, with video, sound and screen sharing. Prefer Zoom or Meet? Add your link and lessons are held there.",
    },
    ...(paid
      ? [
          {
            icon: ShieldCheck,
            title: "Your time is protected",
            text: `A student can cancel up to ${FREE_CANCEL_HOURS} hours before and get the price back. Later than that the lesson is charged, and you are paid for the time you kept.`,
          },
        ]
      : []),
  ]

  const faq = [
    ...(fees
      ? [
          {
            q: `How much does ${BRAND.name} take?`,
            a: `${formatPercent(fees.base_bps)} of the price of a lesson paid by card through ${BRAND.name}. Lessons your students pay you for directly carry no fee. The percentage falls by ${formatPercent(fees.record_bps)} after ${fees.record_sessions} paid lessons with no disputed payment in the past year, and by ${formatPercent(fees.rating_bps)} with a rating of ${fees.rating_min} or higher from ${fees.rating_reviews} students who paid, never below ${formatPercent(fees.floor_bps)}. Card costs are covered by a ${formatCents(fees.service_fee_cents)} service fee the student pays. There is no monthly charge.`,
          },
          {
            q: "When am I paid?",
            a: `Your share goes to your bank account once a week, for the lessons whose payment has cleared (about a week after each lesson).${
              fees.payout_fee_min_cents && fees.payout_fee_max_cents
                ? ` Stripe's cost for that payout, from ${formatCents(fees.payout_fee_min_cents)} to ${formatCents(fees.payout_fee_max_cents)} depending on the country, is taken from it once, and a small payout waits until that cost is no more than a quarter of it.`
                : ""
            } Prices are in US dollars, and Stripe converts your share to your bank's currency.`,
          },
          {
            q: "What if a student cancels late?",
            a: `A student can cancel up to ${FREE_CANCEL_HOURS} hours before the start and gets the price back. Later than that the lesson is charged and you are paid.`,
          },
          {
            q: "Do students have to pay through the site?",
            a: "No. For each kind of lesson you choose: by card when booking, or directly to you. A lesson paid directly carries no fee; you tell the student how to pay, and mark it as paid yourself.",
          },
        ]
      : []),
    {
      q: "Can I bring my own students?",
      a: "Yes, that is what it is for. Your page has its own link: your students open it, pick a time and book. They need no account.",
    },
    ...(fees && countries.length > 0
      ? [{ q: "Where do I need to live?", a: `You can be paid in ${list(countries)}.` }]
      : []),
    {
      q: "Do I need Zoom or anything else?",
      a: "No, but you can use it. Every lesson has its own room that opens in the browser 15 minutes before the start, with video, sound and screen sharing. If you would rather meet on Zoom, Google Meet or anything else, add your link and lessons are held there.",
    },
    ...(paid
      ? [
          {
            q: "Can I offer a trial lesson?",
            a: `Yes, on the Pro plan ($${PRO_PRICE_USD} a month): a lesson only new students can book, free or at a price of its own. Everything else is in the free plan.`,
          },
        ]
      : []),
    {
      q: "Does a student need an account?",
      a: "No. They leave a name and an email address, and get a link to their booking: to join, add it to a calendar or cancel. An account, if they want one, keeps their lessons in one place.",
    },
    {
      q: "I'm not a language tutor. Can I use it?",
      a: "Yes. IT consultants and other experts use the same pages: you choose your field on your profile, and your page speaks of sessions and clients instead of lessons and students.",
    },
  ]

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main>
        {/* Hero: the tutor's pitch */}
        <section className="relative isolate overflow-hidden border-b">
          <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
          <div className="container grid grid-cols-1 items-center gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-16">
            <div className="max-w-2xl">
              <Kicker>For independent language tutors</Kicker>
              <h1 className="type-display mt-4 text-balance">
                Teach your own students. Keep{" "}
                <span className="relative inline-block whitespace-nowrap">
                  most of it
                  <PenUnderline />
                </span>
                .
              </h1>
              <p className="type-lead mt-6 max-w-xl">
                {fees
                  ? `A booking link, a schedule and your students in one place. They book without an account and pay by card or directly to you. ${BRAND.name} keeps ${formatPercent(fees.base_bps)} of lessons paid by card, falling to ${formatPercent(fees.floor_bps)} as you teach, and nothing of the rest.`
                  : "A booking link, a schedule and your students in one place. They pick a time and book without an account, and you meet in the browser or wherever you already do."}
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button variant="pen" size="lg" asChild>
                  <Link href="/signup?role=expert">
                    Create your booking page
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  {fees ? <Link href="#fee">Work out what you keep</Link> : <Link href="#how-it-starts">How it starts</Link>}
                </Button>
              </div>

              <ul className="mt-10 space-y-2.5">
                {[
                  "Your own link: students book without an account",
                  "Weekly hours, days off, and lessons with their own prices",
                  paid ? "Paid by card, or directly to you with no fee" : "Confirmed at once, or after your approval",
                  "Lessons in the browser, or on Zoom, Meet or any link of yours",
                ].map((promise) => (
                  <li key={promise} className="flex items-start gap-2.5 text-sm">
                    <PenTick className="mt-px" />
                    {promise}
                  </li>
                ))}
              </ul>
              <p className="mt-6 text-sm text-muted-foreground">
                Looking for a tutor instead?{" "}
                <Link href="#for-students" className="font-medium text-brand underline underline-offset-4">
                  Find one here
                </Link>
              </p>
            </div>

            <ExampleLesson fees={fees} />
          </div>
        </section>

        {/* What you keep */}
        {fees && (
          <section id="fee" className="scroll-mt-16 border-b bg-card">
            <div className="container grid grid-cols-1 items-center gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_26rem] lg:gap-16">
              <div className="max-w-xl">
                <Kicker>What you keep</Kicker>
                <h2 className="type-h1 mt-3 text-balance">One fee, and you see it before you start</h2>
                <p className="mt-4 text-[1.0625rem] leading-7 text-muted-foreground">
                  {BRAND.name} keeps {formatPercent(fees.base_bps)} of the price of a lesson paid by card. Card costs are
                  covered by a {formatCents(fees.service_fee_cents)} service fee the student pays, so they never come
                  out of your share. A lesson paid to you directly carries no fee, and there is no monthly charge.
                </p>
                <ul className="mt-6 space-y-3.5">
                  <li className="flex items-start gap-3">
                    <span className="inline-flex h-7 min-w-14 shrink-0 items-center justify-center rounded-md bg-brand-soft px-2 text-[0.8125rem] font-semibold tabular-nums text-brand-soft-foreground">
                      −{formatPercent(fees.record_bps)}
                    </span>
                    <span>
                      <span className="font-medium">A clean record.</span>{" "}
                      <span className="text-muted-foreground">
                        After {fees.record_sessions} paid lessons with no payment disputed in the past year.
                      </span>
                    </span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="inline-flex h-7 min-w-14 shrink-0 items-center justify-center rounded-md bg-brand-soft px-2 text-[0.8125rem] font-semibold tabular-nums text-brand-soft-foreground">
                      −{formatPercent(fees.rating_bps)}
                    </span>
                    <span>
                      <span className="font-medium">A high rating.</span>{" "}
                      <span className="text-muted-foreground">
                        {fees.rating_min} or higher from {fees.rating_reviews} students who paid for a lesson.
                      </span>
                    </span>
                  </li>
                </ul>
                <p className="mt-6 text-[0.8125rem] leading-5 text-muted-foreground">
                  The percentage never goes under {formatPercent(fees.floor_bps)}. Your share goes to your bank once a
                  week
                  {fees.payout_fee_min_cents && fees.payout_fee_max_cents
                    ? `, and Stripe's cost for that payout, from ${formatCents(fees.payout_fee_min_cents)} to ${formatCents(fees.payout_fee_max_cents)} by country, is taken from it once`
                    : ""}
                  .
                </p>
              </div>
              <FeeCalculator fees={fees} />
            </div>
          </section>
        )}

        {/* What you get */}
        <section className="container py-16 md:py-24">
          <Kicker>What you get</Kicker>
          <h2 className="type-h1 mt-3 max-w-[20em] text-balance">Bookings, students and lessons, without the admin</h2>
          <ul className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-4 rounded-xl border bg-card p-6">
                <span
                  aria-hidden
                  className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground"
                >
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="type-h3">{title}</h3>
                  <p className="mt-1.5 text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* How it starts */}
        <section id="how-it-starts" className="scroll-mt-16 border-y bg-muted/50">
          <div className="container grid grid-cols-1 gap-8 py-16 md:py-24 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
            <div>
              <Kicker>How it starts</Kicker>
              <h2 className="type-h1 mt-3 text-balance">Begin with the students you already have</h2>
            </div>
            <ol className="row-list bg-card">
              {[
                {
                  title: "Set up your page",
                  text: "Add your lessons with their lengths and prices, and the hours you teach. It takes a few minutes.",
                },
                {
                  title: "Send your link",
                  text: "Your students pick a time and book, with no account. New students can find you in the directory too, if you choose to be listed.",
                },
                {
                  title: paid ? "Teach, and get paid" : "Teach",
                  text: paid
                    ? "Bookings land in your schedule, confirmed at once or after your approval. What is paid by card reaches your bank every week."
                    : "Bookings land in your schedule, confirmed at once or after your approval.",
                },
              ].map((step, index) => (
                <li key={step.title} className="flex gap-5 p-5 sm:p-6">
                  <span aria-hidden className="font-heading text-3xl leading-none text-brand tabular-nums">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="type-h3">{step.title}</h3>
                    <p className="mt-1 text-muted-foreground">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* For students */}
        <section id="for-students" className="container scroll-mt-16 py-16 md:py-24">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <Kicker>For students</Kicker>
              <h2 className="type-h1 mt-3 text-balance">Looking for a tutor?</h2>
              <p className="mt-4 max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">
                Every tutor&apos;s page shows the price, the open times and reviews from students who took a lesson.
              </p>
              <form action="/experts" method="get" role="search" className="mt-6 flex max-w-xl flex-col gap-2 sm:flex-row">
                <input type="hidden" name="field" value="languages" />
                <label htmlFor="tutor-search" className="sr-only">
                  What do you want to learn?
                </label>
                <div className="relative flex-1">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    id="tutor-search"
                    name="search"
                    type="search"
                    placeholder="What do you want to learn?"
                    className="h-12 w-full rounded-md border border-input bg-card pl-10 pr-4 text-base shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  />
                </div>
                <Button type="submit" size="lg" className="h-12">
                  Find a tutor
                </Button>
              </form>
              <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
                For example: IELTS, business English, Spanish conversation.
              </p>
            </div>
            <ul className="row-list bg-card">
              {[
                {
                  icon: Tag,
                  title: "The price comes first.",
                  text: paid
                    ? "You see it before you pick a time, with the small service fee and the total."
                    : "You see the tutor's rate before you pick a time.",
                },
                {
                  icon: UserRound,
                  title: "No account needed.",
                  text: emails
                    ? "Pick a time and leave your name and email. The link to your booking comes by email."
                    : "Pick a time and leave your name and email. You get a link to your booking, to join or cancel.",
                },
                ...(paid
                  ? [
                      {
                        icon: RotateCcw,
                        title: "Cancel in time, get the price back.",
                        text: `Up to ${FREE_CANCEL_HOURS} hours before the start. The small service fee is not refunded.`,
                      },
                    ]
                  : [
                      {
                        icon: Video,
                        title: "Nothing to install.",
                        text: "The lesson runs in your browser, or where your tutor already meets.",
                      },
                    ]),
              ].map(({ icon: Icon, title, text }) => (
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

        {/* Room for other fields */}
        <section className="border-y bg-muted/50">
          <div className="container flex flex-col gap-6 py-12 md:flex-row md:items-center md:justify-between md:py-14">
            <div className="flex max-w-2xl items-start gap-4">
              <span
                aria-hidden
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-card text-brand ring-1 ring-border"
              >
                <Code2 className="size-5" />
              </span>
              <div>
                <h2 className="type-h2 text-balance">Not only languages</h2>
                <p className="mt-2 text-muted-foreground">
                  IT consultants and other experts take bookings here the same way: sessions and clients instead of
                  lessons and students.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              <Button variant="outline" asChild>
                <Link href="/experts?field=it">Find an IT consultant</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/signup?role=expert">Offer consultations</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Questions */}
        <section className="container grid grid-cols-1 gap-8 py-16 md:py-24 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
          <div>
            <Kicker>Questions</Kicker>
            <h2 className="type-h1 mt-3 text-balance">What tutors ask first</h2>
          </div>
          <div className="row-list bg-card">
            {faq.map((item, index) => (
              <details key={item.q} open={index === 0} className="group">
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
        </section>

        {/* Closing */}
        <section className="relative isolate overflow-hidden border-t">
          <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
          <div className="container flex flex-col items-center gap-4 py-16 text-center md:py-20">
            <h2 className="type-h1 max-w-[16em] text-balance">Take your next booking here</h2>
            <p className="max-w-xl text-[1.0625rem] leading-7 text-muted-foreground">
              Create your page, set your hours and send the link to your students.
            </p>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <Button variant="pen" size="lg" asChild>
                <Link href="/signup?role=expert">
                  Create your booking page
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
              <Button variant="outline" size="lg" asChild>
                <Link href="/experts?field=languages">Find a tutor</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  )
}
