import Link from "next/link"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { Check, ExternalLink, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { AddSession } from "@/components/add-session"
import { ExpertSchedule, type ScheduleRow } from "@/components/expert-schedule"
import { PageHeader } from "@/components/page-header"
import { ShareLink } from "@/components/share-link"
import { StatStrip } from "@/components/stat-strip"
import { billingConfigured } from "@/lib/billing-server"
import { SETUP_LATER_COOKIE } from "@/lib/auth"
import { BRAND } from "@/lib/brand"
import { emailConfigured } from "@/lib/email"
import { tookPlace } from "@/lib/call-window"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { plural } from "@/lib/format"
import { formatCents } from "@/lib/payouts"
import { callPlaceName, type DayOverride, type HoursRule } from "@/lib/scheduling"
import { stripeLivemode } from "@/lib/stripe"
import { cn } from "@/lib/utils"

/**
 * The expert's home: their schedule. Requests to answer and the lessons coming
 * up come first; setting up the booking page comes before that while it is not
 * done, because until then nobody can book.
 */
export default async function ExpertSchedulePage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: expert } = await supabase.from("expert_profiles").select("*").eq("user_id", user.id).maybeSingle()
  if (!expert) return null

  const words = fieldWords(expert.field)
  const now = Date.now()
  const since = new Date(now - 120 * 86_400_000).toISOString()

  const [{ data: rows }, { data: serviceRows }, { data: ruleRows }, { data: clientRows }, { data: own }, { data: overrideRows }] = await Promise.all([
    supabase
      .from("appointments")
      .select("*, clients(id, name, email, contact), reviews(rating, comment), session_notes(notes, words, homework, shared_at), homework(id)")
      .eq("expert_id", expert.id)
      .gte("scheduled_at", since)
      .order("scheduled_at", { ascending: true })
      .limit(500),
    supabase
      .from("services")
      .select("id, name, duration_minutes, price_cents")
      .eq("expert_id", expert.id)
      .eq("is_active", true)
      .order("position")
      .order("created_at"),
    supabase.from("availability_rules").select("weekday, start_minute, end_minute").eq("expert_id", expert.id),
    // For adding a session by hand: who it can be for, and where sessions are usually held.
    supabase.from("clients").select("id, name, email").eq("expert_id", expert.id).order("name").limit(500),
    supabase.from("expert_private").select("call_link").eq("expert_id", expert.id).maybeSingle(),
    // Single days that differ from the weekly hours, from a month back: the week view can be turned back that far.
    supabase
      .from("availability_overrides")
      .select("day, start_minute, end_minute")
      .eq("expert_id", expert.id)
      .gte("day", new Date(now - 31 * 86_400_000).toISOString().slice(0, 10)),
  ])
  const rules = ((ruleRows ?? []) as { weekday: number; start_minute: number; end_minute: number }[]).map(
    (rule): HoursRule => ({ weekday: rule.weekday, start: rule.start_minute, end: rule.end_minute }),
  )
  const ruleCount = rules.length
  const services = (serviceRows ?? []) as { id: string; name: string; duration_minutes: number; price_cents: number }[]
  const serviceCount = services.length
  const usualPlace = expert.call_place === "link" && own?.call_link ? callPlaceName(own.call_link) : `${BRAND.name} room`
  const clients = (clientRows ?? []) as { id: string; name: string; email: string | null }[]

  // A request the client never paid for never reached this expert; the database
  // hides those too, this keeps the list right either way.
  const appointments = ((rows ?? []) as (ScheduleRow & Record<string, any>)[]).filter(
    (row) => !(row.payment_status === "released" && !row.stripe_payment_intent_id),
  )

  // Everything already behind us, for the figures. A confirmed lesson counts
  // once it is over, whether or not anyone marked it completed.
  const { data: pastRows } = await supabase
    .from("appointments")
    .select("status, scheduled_at, duration_minutes, payment_status, payment_livemode, expert_cents, risk_event")
    .eq("expert_id", expert.id)
    .in("status", ["approved", "completed", "cancelled"])
    .lt("scheduled_at", new Date(now).toISOString())
  const past: any[] = pastRows ?? []
  const heldCount = past.filter((row) => tookPlace(row, now)).length

  // What the expert has earned here: their share of lessons charged in this
  // Stripe mode. One cancelled too late for a refund is charged too; a payment
  // that was refunded or is contested is not paid out, so it is not counted.
  const livemode = stripeLivemode()
  const earning = past.filter(
    (row) =>
      row.payment_status === "captured" &&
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
      title: `Add a ${words.meeting}`,
      text: "A name, a length and a price. You can add more later.",
      href: "/expert/lessons",
      action: `Add a ${words.meeting}`,
    },
    {
      done: hasHours,
      title: "Set your hours",
      text: `The days and times ${words.client}s can book you.`,
      href: "/expert/hours",
      action: "Set hours",
    },
  ]

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker="Schedule"
        title={ready ? `Your ${words.meeting}s` : "Set up your booking page"}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Badge variant={expert.is_available && ready ? "brand" : "muted"}>
              <span
                aria-hidden
                className={cn("size-1.5 rounded-full", expert.is_available && ready ? "bg-brand" : "bg-muted-foreground")}
              />
              {!ready ? "Not open yet" : expert.is_available ? "Taking bookings" : "Not taking bookings"}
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
            Open
          </a>
        </Button>
      </PageHeader>

      {/* Until both are done there is nothing to book */}
      {!ready && (
        <section aria-label="Getting started" className="panel-action overflow-hidden">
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
                    <Link href={step.href}>{step.action}</Link>
                  </Button>
                )}
              </li>
            ))}
            <li className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold tabular-nums text-muted-foreground">
                3
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">Send your link</p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {capitalise(words.client)}s pick a time and book. No account needed on their side.
                </p>
              </div>
            </li>
          </ol>
        </section>
      )}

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
                    label: "Earned",
                    value: formatCents(earnedCents),
                    hint: (
                      <>
                        Your share of {plural(earning.length, `paid ${words.meeting}`)} ·{" "}
                        <Link href="/expert/payouts" className="font-medium text-brand underline-offset-4 hover:underline">
                          Payouts
                        </Link>
                      </>
                    ),
                  },
                ]
              : []),
            { label: `${capitalise(words.meeting)}s`, value: heldCount, hint: "Held so far" },
            {
              label: "Rating",
              value: (
                <span className="inline-flex items-center gap-1.5">
                  {Number(expert.rating ?? 0).toFixed(1)}
                  <Star className="size-5 fill-star text-star" aria-hidden />
                </span>
              ),
              hint: plural(expert.total_reviews || 0, "review"),
            },
          ]}
        />
      )}
    </div>
  )
}
