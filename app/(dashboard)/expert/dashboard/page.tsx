import Link from "next/link"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { Check, ExternalLink, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getOwnExpert, getViewer } from "@/lib/viewer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { AddSession } from "@/components/add-session"
import { ExpertSchedule, type ScheduleRow } from "@/components/expert-schedule"
import { LessonTypes } from "@/components/lesson-types"
import { MeetingPlace } from "@/components/meeting-place"
import { PageHeader } from "@/components/page-header"
import { ScheduleTabs } from "@/components/schedule-tabs"
import { ShareLink } from "@/components/share-link"
import { StatStrip } from "@/components/stat-strip"
import { billingConfigured } from "@/lib/billing-server"
import { expertTakesPayment } from "@/lib/bookings-server"
import { SETUP_LATER_COOKIE } from "@/lib/auth"
import { BRAND } from "@/lib/brand"
import { emailConfigured } from "@/lib/email"
import { tookPlace } from "@/lib/call-window"
import { fieldArgs } from "@/lib/expert-field"
import { callPlaceText } from "@/lib/i18n-format"
import { dashboardLocale } from "@/lib/i18n-server"
import { formatCents } from "@/lib/payouts"
import type { DayOverride, HoursRule, Service } from "@/lib/scheduling"
import { stripeLivemode } from "@/lib/stripe"
import { cn } from "@/lib/utils"

/**
 * The expert's home: their schedule. Requests to answer and the lessons coming
 * up come first; setting up the booking page comes before that while it is not
 * done, because until then nobody can book. Under the schedule is what can be
 * booked (each kind of lesson, its length and price) and where lessons are
 * held: one page for what is booked and what is on offer.
 *
 * Everything is read in one go. Each read is a trip to the database, and trips
 * made one after another are what a slow page is made of.
 */
export default async function ExpertSchedulePage() {
  const supabase = await createClient()

  const user = await getViewer()
  if (!user) return null

  const expert = await getOwnExpert()
  if (!expert) return null

  const locale = await dashboardLocale()
  const [t, common] = await Promise.all([
    getTranslations({ locale, namespace: "schedule" }),
    getTranslations({ locale, namespace: "common" }),
  ])
  const { meeting, client } = fieldArgs(expert.field)
  const now = Date.now()
  const since = new Date(now - 120 * 86_400_000).toISOString()

  const [{ data: rows }, { data: serviceRows }, { data: ruleRows }, { data: clientRows }, { data: own }, { data: overrideRows }, { data: pastRows }, takesPayment] =
    await Promise.all([
      supabase
        .from("appointments")
        .select("*, clients(id, name, email, contact), reviews(rating, comment), session_notes(notes, words, homework, shared_at), homework(id)")
        .eq("expert_id", expert.id)
        .gte("scheduled_at", since)
        .order("scheduled_at", { ascending: true })
        .limit(500),
      // Every kind of lesson, switched on or off: the list under the schedule shows them all.
      supabase.from("services").select("*").eq("expert_id", expert.id).order("position").order("created_at"),
      supabase.from("availability_rules").select("weekday, start_minute, end_minute").eq("expert_id", expert.id),
      // For adding a session by hand: who it can be for, and where sessions are usually held.
      supabase.from("clients").select("id, name, email").eq("expert_id", expert.id).order("name").limit(500),
      supabase.from("expert_private").select("call_link, contact_note, pay_note").eq("expert_id", expert.id).maybeSingle(),
      // Single days that differ from the weekly hours, from a month back: the week view can be turned back that far.
      supabase
        .from("availability_overrides")
        .select("day, start_minute, end_minute")
        .eq("expert_id", expert.id)
        .gte("day", new Date(now - 31 * 86_400_000).toISOString().slice(0, 10)),
      // Everything already behind us, for the figures. A confirmed lesson counts
      // once it is over, whether or not anyone marked it completed.
      supabase
        .from("appointments")
        .select("status, scheduled_at, duration_minutes, payment_status, payout_status, payment_livemode, expert_cents, risk_event")
        .eq("expert_id", expert.id)
        .in("status", ["approved", "completed", "cancelled"])
        .lt("scheduled_at", new Date(now).toISOString()),
      expertTakesPayment(expert.id),
    ])
  const rules = ((ruleRows ?? []) as { weekday: number; start_minute: number; end_minute: number }[]).map(
    (rule): HoursRule => ({ weekday: rule.weekday, start: rule.start_minute, end: rule.end_minute }),
  )
  const ruleCount = rules.length
  const offered = (serviceRows ?? []) as Service[]
  // A session added by hand is one of the kinds on offer now.
  const services = offered.filter((service) => service.is_active)
  const serviceCount = services.length
  const usualPlace =
    expert.call_place === "link" && own?.call_link ? callPlaceText(common, own.call_link) : t("page.place.room", { brand: BRAND.name })
  const clients = (clientRows ?? []) as { id: string; name: string; email: string | null }[]

  // A request the client never paid for never reached this expert; the database
  // hides those too, this keeps the list right either way.
  const appointments = ((rows ?? []) as (ScheduleRow & Record<string, any>)[]).filter(
    (row) => !(row.payment_status === "released" && !row.stripe_payment_intent_id),
  )

  const past: any[] = pastRows ?? []
  const heldCount = past.filter((row) => tookPlace(row, now)).length

  // What the expert has earned here: their share of lessons charged in this
  // Stripe mode. One cancelled too late for a refund is charged too; a payment
  // that was refunded or is contested is not paid out, so it is not counted, nor
  // is a lesson of a package that went back to it (nothing is owed for it).
  const livemode = stripeLivemode()
  const earning = past.filter(
    (row) =>
      row.payment_status === "captured" &&
      row.payout_status !== "none" &&
      !row.risk_event &&
      row.payment_livemode === livemode &&
      (row.status === "cancelled" || tookPlace(row, now)),
  )
  const earnedCents = earning.reduce((total: number, row: any) => total + (row.expert_cents || 0), 0)

  const hasLessons = serviceCount > 0
  const hasHours = ruleCount > 0
  const ready = hasLessons && hasHours
  // Nothing set up at all: the first run does it in four short steps.
  if (!hasLessons && !hasHours && !(await cookies()).get(SETUP_LATER_COOKIE)) {
    redirect("/expert/setup")
  }
  const host = new URL(BRAND.url).hostname.replace(/^www\./, "")
  const path = `/${expert.handle}`

  const steps = [
    {
      done: hasLessons,
      title: t("page.setup.offer.title", { meeting }),
      text: t("page.setup.offer.text"),
      href: "#offer",
      action: t("page.setup.offer.action", { meeting }),
    },
    {
      done: hasHours,
      title: t("page.setup.hours.title"),
      text: t("page.setup.hours.text", { client }),
      href: "/expert/hours",
      action: t("page.setup.hours.action"),
    },
  ]

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker={t("page.kicker")}
        title={ready ? t("page.title", { meeting }) : t("page.setupTitle")}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Badge variant={expert.is_available && ready ? "brand" : "muted"}>
              <span
                aria-hidden
                className={cn("size-1.5 rounded-full", expert.is_available && ready ? "bg-brand" : "bg-muted-foreground")}
              />
              {!ready ? t("page.status.notOpen") : expert.is_available ? t("page.status.open") : t("page.status.closed")}
            </Badge>
            <span className="truncate text-sm tabular-nums">
              {host}
              {path}
            </span>
          </span>
        }
      >
        {ready && (
          <AddSession
            field={expert.field}
            timezone={expert.timezone}
            services={services}
            clients={clients}
            usualPlace={usualPlace}
            emails={emailConfigured()}
          />
        )}
        <ShareLink path={path} variant="outline" />
        <Button variant="ghost" asChild>
          <a href={path} target="_blank" rel="noreferrer">
            <ExternalLink aria-hidden />
            {common("actions.open")}
          </a>
        </Button>
      </PageHeader>

      {/* Until both are done there is nothing to book */}
      {!ready && (
        <section aria-label={t("page.setup.label")} className="panel-action overflow-hidden">
          <ol className="divide-y">
            {steps.map((step, index) => (
              <li key={step.title} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                    step.done ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground",
                  )}
                >
                  {step.done ? <Check className="size-4" aria-hidden /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("font-medium", step.done && "text-muted-foreground line-through")}>{step.title}</p>
                  <p className="text-[0.8125rem] leading-5 text-muted-foreground">{step.text}</p>
                </div>
                {!step.done && (
                  <Button variant={index === steps.findIndex((s) => !s.done) ? "pen" : "outline"} size="sm" asChild>
                    {step.href.startsWith("#") ? <a href={step.href}>{step.action}</a> : <Link href={step.href}>{step.action}</Link>}
                  </Button>
                )}
              </li>
            ))}
            <li className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold tabular-nums text-muted-foreground">
                3
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t("page.setup.link.title")}</p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("page.setup.link.text", { client })}</p>
              </div>
            </li>
          </ol>
        </section>
      )}

      {/* One page, two halves: what is booked, and what can be booked. The old page of lesson types (/expert/lessons) leads to the second. */}
      <ScheduleTabs
        offerCount={offered.length}
        bookings={
          <>
            <ExpertSchedule
              appointments={appointments}
              field={expert.field}
              pro={expert.subscription_type === "premium"}
              week={
                ready
                  ? {
                      timezone: expert.timezone,
                      rules,
                      overrides: (overrideRows ?? []) as DayOverride[],
                      adding: { services, clients, usualPlace, emails: emailConfigured() },
                    }
                  : undefined
              }
            />

            {heldCount > 0 && (
              <StatStrip
                stats={[
                  // Shown only where lessons are paid for here; otherwise there is nothing to add up.
                  ...(billingConfigured()
                    ? [
                        {
                          label: t("page.stats.earned.label"),
                          value: formatCents(earnedCents),
                          hint: t.rich("page.stats.earned.hint", {
                            count: earning.length,
                            meeting,
                            link: (chunks) => (
                              <Link href="/expert/payouts" className="font-medium text-brand underline-offset-4 hover:underline">
                                {chunks}
                              </Link>
                            ),
                          }),
                        },
                      ]
                    : []),
                  { label: t("page.stats.held.label", { meeting }), value: heldCount, hint: t("page.stats.held.hint") },
                  {
                    label: t("page.stats.rating.label"),
                    value: (
                      <span className="inline-flex items-center gap-1.5">
                        {Number(expert.rating ?? 0).toFixed(1)}
                        <Star className="size-5 fill-star text-star" aria-hidden />
                      </span>
                    ),
                    hint: t("page.stats.rating.hint", { count: expert.total_reviews || 0 }),
                  },
                ]}
              />
            )}
          </>
        }
        offer={
          <>
            <LessonTypes
              expertId={expert.id}
              handle={expert.handle}
              field={expert.field}
              pro={expert.subscription_type === "premium"}
              takesPayment={takesPayment}
              initial={offered}
            />
            <MeetingPlace
              expertId={expert.id}
              field={expert.field}
              initialPlace={expert.call_place}
              initialLink={own?.call_link ?? ""}
              initialContact={own?.contact_note ?? ""}
              initialPay={own?.pay_note ?? ""}
            />
          </>
        }
      />
    </div>
  )
}
