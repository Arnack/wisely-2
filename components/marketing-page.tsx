import Link from "next/link"
import { ArrowRight, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { PenTick, PenUnderline } from "@/components/pen-marks"
import { billingConfigured } from "@/lib/billing-server"
import { FREE_CANCEL_HOURS } from "@/lib/payouts"

/**
 * What the page promises. Anything about cards and refunds is said only where
 * this deployment actually takes payments.
 */
function copy(paid: boolean) {
  return {
    promises: [
      "The price is on every profile",
      paid ? "You are charged only when the expert confirms" : "The expert confirms each booking",
      "The call runs in your browser, nothing to install",
    ],
    steps: [
      {
        title: "Find your expert",
        text: "Search by name, skill or price. Every profile shows the hourly rate, the rating and the reviews.",
      },
      {
        title: "Pick a time",
        text: paid
          ? `Choose an open slot and say what you want to cover. Your card is held, and charged only when the expert confirms. Cancel free up to ${FREE_CANCEL_HOURS} hours before.`
          : "Choose an open slot and say what you want to cover. The expert reads it and confirms.",
      },
      {
        title: "Meet in your browser",
        text: "The call opens 15 minutes before the start. No downloads and no extra accounts.",
      },
    ],
    experts: paid
      ? "Set your rate, open the hours that suit you and confirm the bookings you want. You are paid after each session."
      : "Set your rate, open the hours that suit you and confirm the bookings you want.",
  }
}

const FIELDS = ["Technology", "Business", "Design", "Marketing", "Finance", "Legal", "Career", "Healthcare"]

/** An illustration of a profile, not a real person. */
function ExampleBooking() {
  const slots = ["09:00", "10:30", "14:00", "16:30"]
  return (
    <figure className="mx-auto w-full max-w-sm">
      <div aria-hidden className="rounded-xl border bg-card shadow-md">
        <div className="flex items-center gap-3 p-5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand-soft-foreground">
            SM
          </div>
          <div className="min-w-0 flex-1">
            <p className="type-h3 truncate">Sofía Morales</p>
            <p className="truncate text-sm text-muted-foreground">Product design lead</p>
          </div>
          <p className="flex items-center gap-1 text-sm font-medium tabular-nums">
            <Star className="size-4 fill-star text-star" />
            4.9
          </p>
        </div>
        <div className="border-t p-5">
          <p className="type-overline">Wed 21 Oct</p>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {slots.map((slot) => (
              <span
                key={slot}
                className={
                  slot === "14:00"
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
          <p className="text-sm text-muted-foreground">60 min · video call</p>
          <p className="type-figure text-lg">$90</p>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-[0.8125rem] text-muted-foreground">An example profile</figcaption>
    </figure>
  )
}

/** The signed-out home page. Rendered by app/page.tsx, which owns the "/" route. */
export function MarketingPage() {
  const { promises, steps, experts } = copy(billingConfigured())

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main>
        {/* Hero */}
        <section className="relative isolate overflow-hidden border-b">
          <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
          <div className="container grid grid-cols-1 items-center gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-16">
            <div className="max-w-2xl">
              <p className="type-kicker">One-to-one video consultations</p>
              <h1 className="type-display mt-4 text-balance">
                Talk to someone who has{" "}
                <span className="relative inline-block whitespace-nowrap">
                  done it
                  <PenUnderline />
                </span>
                .
              </h1>
              <p className="type-lead mt-6 max-w-xl">
                Book an hour with an expert in technology, business, design and more. You see the price and the time
                before you commit.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button variant="pen" size="lg" asChild>
                  <Link href="/signup">
                    Get started
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/experts">Browse experts</Link>
                </Button>
              </div>

              <ul className="mt-10 space-y-2.5">
                {promises.map((promise) => (
                  <li key={promise} className="flex items-start gap-2.5 text-sm">
                    <PenTick className="mt-px" />
                    {promise}
                  </li>
                ))}
              </ul>
            </div>

            <ExampleBooking />
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="container grid scroll-mt-16 grid-cols-1 gap-8 py-16 md:py-24 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16"
        >
          <div>
            <p className="type-kicker">How it works</p>
            <h2 className="type-h1 mt-3 text-balance">From question to answer in three steps</h2>
          </div>
          <ol className="row-list">
            {steps.map((step, index) => (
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
        </section>

        {/* Fields */}
        <section className="border-y bg-muted/50">
          <div className="container py-12 md:py-16">
            <p className="type-kicker">Fields</p>
            <h2 className="type-h2 mt-3">Find help with</h2>
            <ul className="mt-6 flex flex-wrap gap-2">
              {FIELDS.map((field) => (
                <li key={field}>
                  <Link
                    href={`/experts?search=${encodeURIComponent(field)}`}
                    className="inline-flex h-10 items-center rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    {field}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* For experts */}
        <section className="container py-16 md:py-24">
          <div className="panel-action flex flex-col gap-6 p-6 sm:p-10 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <p className="type-kicker">For experts</p>
              <h2 className="type-h1 mt-3 text-balance">Share what you know, on your own hours</h2>
              <p className="mt-3 text-muted-foreground">{experts}</p>
            </div>
            <Button size="lg" asChild className="shrink-0">
              <Link href="/signup?role=expert">
                Become an expert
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
