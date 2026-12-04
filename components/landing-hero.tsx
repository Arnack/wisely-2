"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRight, Link2, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PenTick, PenUnderline } from "@/components/pen-marks"
import { BRAND } from "@/lib/brand"
import { cn } from "@/lib/utils"

/** Three made-up pages, to show that the same page serves different trades. Not real people. */
const EXAMPLES = [
  {
    tab: "Tutor",
    people: "students",
    handle: "amelia",
    initials: "AH",
    name: "Amelia Hart",
    line: "English for IELTS and interviews",
    rating: "4.9",
    sessions: [
      { name: "Trial lesson", meta: "25 min · first booking", price: "Free" },
      { name: "Lesson", meta: "50 min", price: "$20" },
      { name: "Conversation", meta: "25 min", price: "$12" },
    ],
  },
  {
    tab: "Coach",
    people: "clients",
    handle: "daniel",
    initials: "DO",
    name: "Daniel Okafor",
    line: "Career coaching for product people",
    rating: "5.0",
    sessions: [
      { name: "Intro call", meta: "20 min · first booking", price: "Free" },
      { name: "Coaching session", meta: "60 min", price: "$80" },
      { name: "CV review", meta: "45 min", price: "$60" },
    ],
  },
  {
    tab: "Consultant",
    people: "clients",
    handle: "priya",
    initials: "PN",
    name: "Priya Nair",
    line: "Cloud architecture and cost reviews",
    rating: "4.8",
    sessions: [
      { name: "Discovery call", meta: "30 min · first booking", price: "Free" },
      { name: "Consultation", meta: "60 min", price: "$150" },
      { name: "Architecture review", meta: "90 min", price: "$240" },
    ],
  },
] as const

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
const TIMES = ["09:00", "10:30", "16:00", "18:00"]

/**
 * The top of the landing page: the pitch on one side and, on the other, a
 * booking page a visitor can try. The switch above the example changes whose
 * page it is, and with it the word in the headline.
 */
export function LandingHero({ site }: { site: string }) {
  const [who, setWho] = useState(0)
  const [session, setSession] = useState(1)
  const [day, setDay] = useState(0)
  const [time, setTime] = useState(2)
  const example = EXAMPLES[who]
  const picked = example.sessions[session]

  return (
    <section className="relative isolate overflow-hidden">
      <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
      <div className="container grid grid-cols-1 items-center gap-12 py-14 md:py-24 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-16">
        <div className="max-w-2xl">
          <p className="type-kicker">For tutors, coaches, consultants and other experts</p>
          <h1 className="type-display mt-4 text-balance">
            <span className="relative inline-block whitespace-nowrap">
              One link.
              <PenUnderline />
            </span>{" "}
            Your {example.people} book themselves.
          </h1>
          <p className="mt-6 max-w-xl text-[1.1875rem] leading-[1.875rem] text-muted-foreground">
            Set your sessions and hours once, then send the link. People pick a time and book, with no account. Where
            you meet and how you are paid stays up to you.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button variant="pen" size="lg" asChild>
              <Link href="/signup?role=expert">
                Create your booking page
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button variant="outline" size="lg" asChild>
              <Link href="#how-it-works">How it works</Link>
            </Button>
          </div>
          <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">Free to start. No card needed.</p>

          <ul className="mt-8 space-y-2.5">
            {[
              "No fee on anything paid to you directly",
              "Meet in the browser, or keep your Zoom or Meet link",
              "Nobody needs an account to book you",
            ].map((promise) => (
              <li key={promise} className="flex items-start gap-2.5">
                <PenTick className="mt-0.5" />
                {promise}
              </li>
            ))}
          </ul>
        </div>

        <figure className="mx-auto w-full max-w-[27rem]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p id="example-for" className="text-[0.8125rem] leading-5 text-muted-foreground">
              An example page for a
            </p>
            <div role="group" aria-labelledby="example-for" className="inline-flex rounded-lg bg-muted p-0.5">
              {EXAMPLES.map((item, index) => (
                <button
                  key={item.tab}
                  type="button"
                  aria-pressed={index === who}
                  onClick={() => {
                    setWho(index)
                    setSession(1)
                  }}
                  className={cn(
                    "min-h-9 rounded-md px-3 text-[0.8125rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    index === who ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.tab}
                </button>
              ))}
            </div>
          </div>

          <div className="panel-action overflow-hidden">
            <p className="flex items-center gap-2 border-b bg-muted px-3.5 py-2.5 text-[0.8125rem] font-medium leading-5 text-muted-foreground">
              <Link2 className="size-3.5" aria-hidden />
              <span>
                {site}/<span className="text-foreground">{example.handle}</span>
              </span>
            </p>
            <div className="flex items-center gap-3 px-[1.125rem] pt-4">
              <div
                aria-hidden
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand-soft-foreground"
              >
                {example.initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="type-h3 truncate">{example.name}</p>
                <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">{example.line}</p>
              </div>
              <p className="flex items-center gap-1 text-sm font-medium tabular-nums">
                <Star className="size-4 fill-star text-star" aria-hidden />
                {example.rating}
              </p>
            </div>

            <div className="space-y-4 p-[1.125rem]">
              <div role="group" aria-label="Pick a session" className="space-y-2">
                {example.sessions.map((item, index) => {
                  const on = index === session
                  return (
                    <button
                      key={item.name}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSession(index)}
                      className={cn(
                        "flex min-h-[3.25rem] w-full items-center gap-3 rounded-lg border-[1.5px] px-3 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("size-4 shrink-0 rounded-full bg-card", on ? "border-[5px] border-brand" : "border-[1.5px] border-input")}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium leading-5">{item.name}</span>
                        <span className={cn("block text-[0.8125rem] leading-[1.125rem]", !on && "text-muted-foreground")}>{item.meta}</span>
                      </span>
                      <span className="type-figure">{item.price}</span>
                    </button>
                  )
                })}
              </div>

              <div role="group" aria-label="Pick a day" className="grid grid-cols-5 gap-2">
                {DAYS.map((label, index) => {
                  const on = index === day
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDay(index)}
                      className={cn(
                        "h-11 rounded-lg text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "bg-brand text-brand-foreground" : "bg-brand-soft text-brand-soft-foreground hover:ring-2 hover:ring-brand",
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              <div role="group" aria-label="Pick a time" className="grid grid-cols-4 gap-2">
                {TIMES.map((label, index) => {
                  const on = index === time
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTime(index)}
                      className={cn(
                        "h-11 rounded-lg border-[1.5px] text-sm font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "border-brand bg-brand text-brand-foreground" : "border-input bg-card hover:border-brand",
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between gap-3 border-t pt-3.5">
                <p className="min-w-0 text-[0.8125rem] leading-5 tabular-nums text-muted-foreground" aria-live="polite">
                  <span className="block text-sm font-medium text-foreground">
                    {picked.name} · {picked.price}
                  </span>
                  {DAYS[day]}, {TIMES[time]}
                </p>
                <span
                  aria-hidden
                  className="inline-flex h-11 min-w-24 shrink-0 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground"
                >
                  Book
                </span>
              </div>
            </div>
          </div>
          <figcaption className="mt-3.5 text-center text-[0.8125rem] leading-5 text-muted-foreground">
            Try it: this is what booking you on {BRAND.name} looks like.
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
