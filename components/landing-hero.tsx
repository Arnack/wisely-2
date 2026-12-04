"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRight, Link2, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PenUnderline } from "@/components/pen-marks"
import { BRAND } from "@/lib/brand"
import { cn } from "@/lib/utils"

/** Three made-up pages, to show that the same page serves different trades. Not real people. */
const EXAMPLES = [
  {
    tab: "Tutor",
    unit: "lesson",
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
    unit: "session",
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
    unit: "session",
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
 * The top of the landing page: a short pitch on one side and, on the other, a
 * booking page a visitor can try. The switch above the example changes whose
 * page it is, and with it the words in the pitch.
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
      <div className="container grid grid-cols-1 items-center gap-10 py-10 md:py-12 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-16 lg:py-9">
        <div className="max-w-2xl">
          <p className="type-kicker">For tutors, coaches and consultants</p>
          <h1 className="type-display mt-4 text-balance">
            Your {example.unit}s,{" "}
            <span className="relative inline-block whitespace-nowrap">
              wherever
              <PenUnderline />
            </span>{" "}
            your {example.people} are.
          </h1>
          <p className="mt-6 max-w-xl text-[1.1875rem] leading-[1.875rem] text-muted-foreground">
            Booking, a live {example.unit} room and payments, all on one link of your own.
          </p>

          <form action="/signup" method="get" className="mt-8 flex max-w-xl flex-col gap-3 sm:flex-row">
            <input type="hidden" name="role" value="expert" />
            <div className="flex h-12 min-w-0 shrink-0 items-center rounded-md border border-input bg-card px-3.5 text-base shadow-xs focus-within:ring-2 focus-within:ring-ring sm:flex-1 sm:shrink">
              <label htmlFor="claim-handle" className="whitespace-nowrap text-muted-foreground">
                {site}/
              </label>
              <input
                id="claim-handle"
                name="handle"
                placeholder="your-name"
                autoComplete="off"
                spellCheck={false}
                maxLength={30}
                className="h-full min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:font-normal"
              />
            </div>
            <Button type="submit" variant="pen" size="lg" className="h-12">
              Create your page
              <ArrowRight aria-hidden />
            </Button>
          </form>
          <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
            Free to start. No card needed.{" "}
            <Link href="#how-it-works" className="font-medium text-brand underline-offset-4 hover:underline">
              How it works
            </Link>
          </p>
        </div>

        <figure className="mx-auto w-full max-w-[27rem]">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p id="example-for" className="text-[0.8125rem] leading-5 text-muted-foreground">
              Try an example page for a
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
            <p className="flex items-center gap-2 border-b bg-muted px-3.5 py-2 text-[0.8125rem] font-medium leading-5 text-muted-foreground">
              <Link2 className="size-3.5" aria-hidden />
              <span>
                {site}/<span className="text-foreground">{example.handle}</span>
              </span>
            </p>
            <div className="flex items-center gap-3 px-4 pt-3.5">
              <div
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand-soft-foreground"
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

            <div className="space-y-3 p-4 pt-3.5">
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
                        "flex min-h-11 w-full items-center gap-3 rounded-lg border-[1.5px] px-3 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "border-brand bg-brand-soft text-brand-soft-foreground" : "border-input bg-card hover:border-brand",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("size-4 shrink-0 rounded-full bg-card", on ? "border-[5px] border-brand" : "border-[1.5px] border-input")}
                      />
                      <span className="min-w-0 flex-1 text-sm leading-5">
                        <span className="font-medium">{item.name}</span>{" "}
                        <span className={cn("whitespace-nowrap text-[0.8125rem]", !on && "text-muted-foreground")}>· {item.meta}</span>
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
                        "h-10 rounded-lg text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11",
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
                        "h-10 rounded-lg border-[1.5px] text-sm font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11",
                        on ? "border-brand bg-brand text-brand-foreground" : "border-input bg-card hover:border-brand",
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <p className="min-w-0 text-[0.8125rem] leading-5 tabular-nums text-muted-foreground" aria-live="polite">
                  <span className="block text-sm font-medium text-foreground">
                    {picked.name} · {picked.price}
                  </span>
                  {DAYS[day]}, {TIMES[time]}
                </p>
                <span
                  aria-hidden
                  className="inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground"
                >
                  Book
                </span>
              </div>
            </div>
          </div>
          <figcaption className="sr-only">This is what booking you on {BRAND.name} looks like.</figcaption>
        </figure>
      </div>
    </section>
  )
}
