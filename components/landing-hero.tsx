"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Link2, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PenUnderline } from "@/components/pen-marks"
import { BRAND } from "@/lib/brand"
import { dateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** What each example page offers: a free first booking, the usual one and one more. */
const SLOTS = ["first", "main", "extra"] as const

/**
 * Three made-up pages, to show that the same page serves different trades. Not real people.
 * Their names, lines, sessions and prices are messages (`examples` in hero.json);
 * here is only what reads the same in every language.
 */
const EXAMPLES = [
  { kind: "tutor", handle: "amelia", rating: 4.9, minutes: { first: 25, main: 50, extra: 25 } },
  { kind: "coach", handle: "daniel", rating: 5, minutes: { first: 20, main: 60, extra: 45 } },
  { kind: "consultant", handle: "priya", rating: 4.8, minutes: { first: 30, main: 60, extra: 90 } },
] as const

/** Monday to Friday, as days after a Monday. */
const DAYS = [0, 1, 2, 3, 4]
/** 09:00, 10:30, 16:00 and 18:00, as minutes after midnight. */
const TIMES = [540, 630, 960, 1080]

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
  const t = useTranslations("hero")
  const common = useTranslations("common")
  const locale = useLocale()
  const example = EXAMPLES[who]
  const picked = SLOTS[session]

  // Written in the page's language, not the browser's, so the server and the browser start from the same words.
  const { days, times } = useMemo(() => {
    const tag = dateLocale(locale)
    const weekday = new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" })
    const clock = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" })
    return {
      // 1 January 2024 was a Monday.
      days: DAYS.map((n) => weekday.format(new Date(Date.UTC(2024, 0, 1 + n)))),
      times: TIMES.map((minutes) => clock.format(new Date(Date.UTC(2024, 0, 1, 0, minutes)))),
    }
  }, [locale])

  const sessionName = (slot: (typeof SLOTS)[number]) => t(`examples.${example.kind}.sessions.${slot}.name`)
  const sessionPrice = (slot: (typeof SLOTS)[number]) =>
    slot === "first" ? common("price.free") : t(`examples.${example.kind}.sessions.${slot}.price`)

  return (
    <section className="relative isolate overflow-hidden">
      <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
      <div className="container grid grid-cols-1 items-center gap-10 py-10 md:py-12 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-16 lg:py-9">
        <div className="max-w-2xl">
          <p className="type-kicker">{t("kicker")}</p>
          <h1 className="type-display mt-4 text-balance">
            {t.rich("headline", {
              pro: example.kind,
              pen: (chunks) => (
                <span className="relative inline-block whitespace-nowrap">
                  {chunks}
                  <PenUnderline />
                </span>
              ),
            })}
          </h1>
          <p className="mt-6 max-w-xl text-[1.1875rem] leading-[1.875rem] text-muted-foreground">
            {t("pitch", { pro: example.kind })}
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
                placeholder={t("claim.placeholder")}
                autoComplete="off"
                spellCheck={false}
                maxLength={30}
                className="h-full min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:font-normal"
              />
            </div>
            <Button type="submit" variant="pen" size="lg" className="h-12">
              {t("claim.submit")}
              <ArrowRight aria-hidden />
            </Button>
          </form>
          <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
            {t.rich("claim.note", {
              link: (chunks) => (
                <Link href="#how-it-works" className="font-medium text-brand underline-offset-4 hover:underline">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </div>

        <figure className="mx-auto w-full max-w-[27rem]">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p id="example-for" className="text-[0.8125rem] leading-5 text-muted-foreground">
              {t("example.label")}
            </p>
            <div role="group" aria-labelledby="example-for" className="inline-flex rounded-lg bg-muted p-0.5">
              {EXAMPLES.map((item, index) => (
                <button
                  key={item.kind}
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
                  {t(`examples.${item.kind}.tab`)}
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
                {t(`examples.${example.kind}.initials`)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="type-h3 truncate">{t(`examples.${example.kind}.name`)}</p>
                <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">{t(`examples.${example.kind}.line`)}</p>
              </div>
              <p className="flex items-center gap-1 text-sm font-medium tabular-nums">
                <Star className="size-4 fill-star text-star" aria-hidden />
                {example.rating.toFixed(1)}
              </p>
            </div>

            <div className="space-y-3 p-4 pt-3.5">
              <div role="group" aria-label={t("example.pickSession")} className="space-y-2">
                {SLOTS.map((slot, index) => {
                  const on = index === session
                  const duration = common("duration.minutes", { count: example.minutes[slot] })
                  return (
                    <button
                      key={slot}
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
                        <span className="font-medium">{sessionName(slot)}</span>{" "}
                        <span className={cn("whitespace-nowrap text-[0.8125rem]", !on && "text-muted-foreground")}>
                          {slot === "first" ? t("example.metaFirst", { duration }) : t("example.meta", { duration })}
                        </span>
                      </span>
                      <span className="type-figure">{sessionPrice(slot)}</span>
                    </button>
                  )
                })}
              </div>

              <div role="group" aria-label={t("example.pickDay")} className="grid grid-cols-5 gap-2">
                {days.map((label, index) => {
                  const on = index === day
                  return (
                    <button
                      key={index}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDay(index)}
                      className={cn(
                        // Some languages write a weekday small; alone on a button it starts with a capital all the same.
                        "h-10 rounded-lg text-sm font-semibold transition-colors duration-150 first-letter:uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11",
                        on ? "bg-brand text-brand-foreground" : "bg-brand-soft text-brand-soft-foreground hover:ring-2 hover:ring-brand",
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              <div role="group" aria-label={t("example.pickTime")} className="grid grid-cols-4 gap-2">
                {times.map((label, index) => {
                  const on = index === time
                  return (
                    <button
                      key={index}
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
                    {t("example.picked", { name: sessionName(picked), price: sessionPrice(picked) })}
                  </span>
                  <span className="block first-letter:uppercase">{t("example.when", { day: days[day], time: times[time] })}</span>
                </p>
                <span
                  aria-hidden
                  className="inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground"
                >
                  {t("example.book")}
                </span>
              </div>
            </div>
          </div>
          <figcaption className="sr-only">{t("example.caption", { brand: BRAND.name })}</figcaption>
        </figure>
      </div>
    </section>
  )
}
