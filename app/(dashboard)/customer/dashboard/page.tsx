import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { CalendarPlus, ChevronRight, Search, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { PageHeader } from "@/components/page-header"
import { StatusBadge } from "@/components/status-badge"
import { EmptyState } from "@/components/empty-state"
import { LocalTime } from "@/components/local-time"
import { JoinCallButton } from "@/components/join-call-button"
import { CreatePageButton } from "@/components/create-page-button"
import { appointmentCallUrl, isAhead, tookPlace } from "@/lib/call-window"
import { firstName, initials } from "@/lib/format"
import { dashboardLocale } from "@/lib/i18n-server"

export default async function CustomerDashboardPage() {
  const supabase = await createClient()

  const user = await getViewer()

  if (!user) return null

  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "card.home" })
  const common = await getTranslations({ locale, namespace: "common" })

  // Get user profile
  const { data: userProfile } = await supabase.from("users").select("*").eq("id", user.id).single()

  // Bookings made as a guest under this account's address come over once the address is confirmed.
  await supabase.rpc("claim_client_records").then(
    () => {},
    () => {},
  )

  const now = Date.now()
  const appointmentFields = `
      *,
      expert_profiles!inner(
        field,
        title,
        users!inner(full_name, avatar_url),
        rating
      ),
      session_notes(notes, words, homework, shared_at)
    `

  // What is ahead: soonest first. Reaches back a few hours so a call in progress still shows.
  const { data: upcomingRows } = await supabase
    .from("appointments")
    .select(appointmentFields)
    .eq("user_id", user.id)
    .in("status", ["pending", "approved"])
    .gte("scheduled_at", new Date(now - 6 * 60 * 60_000).toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(6)

  // What is behind: most recent first. A confirmed session counts once it is over,
  // whether or not anyone marked it completed.
  const { data: pastRows } = await supabase
    .from("appointments")
    .select(appointmentFields)
    .eq("user_id", user.id)
    .in("status", ["approved", "completed"])
    .lt("scheduled_at", new Date(now).toISOString())
    .order("scheduled_at", { ascending: false })
    .limit(8)

  // Get recommended experts (top-rated and available)
  const { data: recommendedExperts } = await supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(full_name, avatar_url)
    `)
    .eq("is_available", true)
    .eq("listed", true)
    .order("subscription_type", { ascending: false })
    .order("rating", { ascending: false })
    .limit(4)

  const upcomingAppointments: any[] = (upcomingRows || []).filter((apt: any) => isAhead(apt, now))
  const completedAppointments: any[] = (pastRows || []).filter((apt: any) => tookPlace(apt, now)).slice(0, 3)

  // The one thing to act on: the next session.
  const nextSession = upcomingAppointments[0]
  const otherUpcoming = upcomingAppointments.slice(1)
  const ownFirst = firstName(userProfile?.full_name)
  const nextFirst = nextSession ? firstName(nextSession.expert_profiles.users.full_name) : ""

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker={t("kicker")}
        title={ownFirst ? t("hello", { name: ownFirst }) : t("helloNoName")}
        description={t("description")}
      >
        {/* With nothing booked, the panel below already offers this. */}
        {nextSession && (
          <Button variant="outline" asChild>
            <Link href="/experts">
              <Search aria-hidden />
              {t("find")}
            </Link>
          </Button>
        )}
      </PageHeader>

      {/* Next session: the one panel that asks for action */}
      {nextSession ? (
        <section aria-labelledby="next-session" className="panel-action p-5 sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <p id="next-session" className="type-kicker">
                  {t("next.kicker")}
                </p>
                <StatusBadge status={nextSession.status} />
              </div>
              <h2 className="type-h2 text-balance">{nextSession.title}</h2>
              <div className="flex items-center gap-3">
                <Avatar className="size-9">
                  <AvatarImage src={nextSession.expert_profiles.users.avatar_url || ""} alt="" />
                  <AvatarFallback>{initials(nextSession.expert_profiles.users.full_name)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 text-sm">
                  <p className="truncate font-medium">{nextSession.expert_profiles.users.full_name}</p>
                  <p className="type-figure font-medium text-muted-foreground">
                    <LocalTime iso={nextSession.scheduled_at} variant="datetime" /> ·{" "}
                    {common("duration.minutes", { count: nextSession.duration_minutes || 60 })}
                  </p>
                </div>
              </div>
            </div>
            <div className="shrink-0 sm:max-w-56 sm:text-right">
              {nextSession.status === "approved" ? (
                <JoinCallButton
                  href={nextSession.meeting_url || appointmentCallUrl(nextSession.id)}
                  externalUrl={nextSession.external_call_url}
                  scheduledAt={nextSession.scheduled_at}
                  durationMinutes={nextSession.duration_minutes}
                  variant="pen"
                  size="lg"
                  className="w-full sm:w-auto"
                />
              ) : (
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {nextFirst ? t("next.waiting", { name: nextFirst }) : t("next.waitingNoName")}
                </p>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border bg-card">
          <EmptyState
            icon={CalendarPlus}
            title={t("empty.title")}
            description={t("empty.text")}
          >
            <Button variant="pen" asChild>
              <Link href="/experts">{t("find")}</Link>
            </Button>
          </EmptyState>
        </section>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* The rest of the diary, when there is any */}
        {otherUpcoming.length > 0 && (
          <section aria-labelledby="upcoming">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 id="upcoming" className="type-h3">
                {t("upcoming.title")}
              </h2>
              <Link href="/appointments" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
                {t("upcoming.all")}
              </Link>
            </div>
            <ul className="row-list">
              {otherUpcoming.map((appointment: any) => (
                <li key={appointment.id} className="flex items-center gap-3 p-4">
                  <Avatar>
                    <AvatarImage src={appointment.expert_profiles.users.avatar_url || ""} alt="" />
                    <AvatarFallback>{initials(appointment.expert_profiles.users.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{appointment.title}</p>
                    <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                      {appointment.expert_profiles.users.full_name} ·{" "}
                      <LocalTime iso={appointment.scheduled_at} variant="datetime" className="tabular-nums" />
                    </p>
                  </div>
                  <StatusBadge status={appointment.status} className="shrink-0" />
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Recommended experts */}
        <section aria-labelledby="recommended" className={otherUpcoming.length > 0 ? undefined : "lg:col-span-2"}>
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="recommended" className="type-h3">
              {t("top.title")}
            </h2>
            <Link href="/experts" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
              {t("top.all")}
            </Link>
          </div>
          {recommendedExperts && recommendedExperts.length > 0 ? (
            <ul className="row-list">
              {recommendedExperts.map((expert: any) => (
                <li key={expert.id}>
                  <Link
                    href={`/${expert.handle}`}
                    className="flex items-center gap-3 p-4 transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <Avatar>
                      <AvatarImage src={expert.users.avatar_url || ""} alt="" />
                      <AvatarFallback>{initials(expert.users.full_name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{expert.users.full_name}</p>
                      <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">{expert.title}</p>
                    </div>
                    {/* An expert on Pro may keep their rating off public view. */}
                    {!(expert.reviews_hidden && expert.subscription_type === "premium") && (
                      <div className="shrink-0 text-right text-sm">
                        <p className="flex items-center justify-end gap-1 text-[0.8125rem] leading-5 text-muted-foreground tabular-nums">
                          <Star className="size-3.5 fill-star text-star" aria-hidden />
                          {Number(expert.rating ?? 0).toFixed(1)}
                        </p>
                      </div>
                    )}
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
              {t("top.none")}
            </p>
          )}
        </section>
      </div>

      {/* One kind of account: anyone can take bookings too */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed p-5">
        <div className="min-w-0">
          <h2 className="font-medium">{t("ownPage.title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t("ownPage.text")}
          </p>
        </div>
        <CreatePageButton />
      </section>

      {/* Recent sessions */}
      {completedAppointments.length > 0 && (
        <section aria-labelledby="recent">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="recent" className="type-h3">
              {t("recent.title")}
            </h2>
            <Link href="/appointments" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
              {t("recent.review")}
            </Link>
          </div>
          <ul className="row-list">
            {completedAppointments.map((appointment: any) => (
              <li key={appointment.id} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{appointment.title}</p>
                  <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                    {appointment.expert_profiles.users.full_name} ·{" "}
                    <LocalTime iso={appointment.scheduled_at} variant="date" />
                  </p>
                </div>
                <StatusBadge status="completed" className="shrink-0" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
