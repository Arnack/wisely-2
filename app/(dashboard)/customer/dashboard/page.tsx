import Link from "next/link"
import { CalendarPlus, ChevronRight, Search, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { PageHeader } from "@/components/page-header"
import { StatStrip } from "@/components/stat-strip"
import { StatusBadge } from "@/components/status-badge"
import { EmptyState } from "@/components/empty-state"
import { LocalTime } from "@/components/local-time"
import { JoinCallButton } from "@/components/join-call-button"
import { appointmentCallUrl, callWindow } from "@/lib/call-window"
import { firstName, formatMoney, initials } from "@/lib/format"

export default async function CustomerDashboardPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return null

  // Get user profile
  const { data: userProfile } = await supabase.from("users").select("*").eq("id", user.id).single()

  const now = Date.now()
  const appointmentFields = `
      *,
      expert_profiles!inner(
        title,
        users!inner(full_name, avatar_url),
        rating,
        hourly_rate
      )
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

  // What is behind: most recent first.
  const { data: completedRows } = await supabase
    .from("appointments")
    .select(appointmentFields)
    .eq("user_id", user.id)
    .eq("status", "completed")
    .order("scheduled_at", { ascending: false })
    .limit(3)

  // Get recommended experts (top-rated and available)
  const { data: recommendedExperts } = await supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(full_name, avatar_url)
    `)
    .eq("is_available", true)
    .order("subscription_type", { ascending: false })
    .order("rating", { ascending: false })
    .limit(4)

  // Get recent consultations count
  const { count: totalConsultations } = await supabase
    .from("appointments")
    .select("*", { count: "exact" })
    .eq("user_id", user.id)
    .eq("status", "completed")

  // Get upcoming appointments count
  const { count: upcomingCount } = await supabase
    .from("appointments")
    .select("*", { count: "exact" })
    .eq("user_id", user.id)
    .in("status", ["pending", "approved"])

  const upcomingAppointments: any[] = upcomingRows || []
  const completedAppointments: any[] = completedRows || []

  // The one thing to act on: the next session whose call hasn't closed yet.
  const nextSession = upcomingAppointments.find(
    (apt: any) => callWindow(apt.scheduled_at, apt.duration_minutes).closesAt > now,
  )
  const otherUpcoming = upcomingAppointments.filter((apt: any) => apt.id !== nextSession?.id)

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker="Home"
        title={`Hello, ${firstName(userProfile?.full_name) || "there"}`}
        description="Your sessions and a few experts worth a look."
      >
        <Button variant="outline" asChild>
          <Link href="/experts">
            <Search aria-hidden />
            Find an expert
          </Link>
        </Button>
      </PageHeader>

      {/* Next session: the one panel that asks for action */}
      {nextSession ? (
        <section aria-labelledby="next-session" className="panel-action p-5 sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <p id="next-session" className="type-kicker">
                  Next session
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
                    <LocalTime iso={nextSession.scheduled_at} variant="datetime" /> · {nextSession.duration_minutes || 60}{" "}
                    min
                  </p>
                </div>
              </div>
            </div>
            <div className="shrink-0 sm:max-w-56 sm:text-right">
              {nextSession.status === "approved" ? (
                <JoinCallButton
                  href={nextSession.meeting_url || appointmentCallUrl(nextSession.id)}
                  scheduledAt={nextSession.scheduled_at}
                  durationMinutes={nextSession.duration_minutes}
                  variant="pen"
                  size="lg"
                  className="w-full sm:w-auto"
                />
              ) : (
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  Waiting for the expert to confirm. Nothing to do yet.
                </p>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-xl border bg-card">
          <EmptyState
            icon={CalendarPlus}
            title="No sessions booked"
            description="Pick an expert, choose a time and say what you want to cover."
          >
            <Button variant="pen" asChild>
              <Link href="/experts">Find an expert</Link>
            </Button>
          </EmptyState>
        </section>
      )}

      <StatStrip
        stats={[
          { label: "Upcoming", value: upcomingCount || 0, hint: "Booked or awaiting reply" },
          { label: "Completed", value: totalConsultations || 0, hint: "Sessions so far" },
        ]}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* Upcoming */}
        <section aria-labelledby="upcoming">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="upcoming" className="type-h3">
              {nextSession ? "Also coming up" : "Upcoming"}
            </h2>
            <Link href="/appointments" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
              All appointments
            </Link>
          </div>
          {otherUpcoming.length > 0 ? (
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
          ) : (
            <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
              Nothing else in the diary.
            </p>
          )}
        </section>

        {/* Recommended experts */}
        <section aria-labelledby="recommended">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="recommended" className="type-h3">
              Top-rated experts
            </h2>
            <Link href="/experts" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
              Browse all
            </Link>
          </div>
          {recommendedExperts && recommendedExperts.length > 0 ? (
            <ul className="row-list">
              {recommendedExperts.map((expert: any) => (
                <li key={expert.id}>
                  <Link
                    href={`/experts/${expert.id}`}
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
                    <div className="shrink-0 text-right text-sm">
                      <p className="type-figure">{formatMoney(expert.hourly_rate)}/hr</p>
                      <p className="flex items-center justify-end gap-1 text-[0.8125rem] leading-5 text-muted-foreground tabular-nums">
                        <Star className="size-3.5 fill-star text-star" aria-hidden />
                        {Number(expert.rating ?? 0).toFixed(1)}
                      </p>
                    </div>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
              No experts are taking bookings right now.
            </p>
          )}
        </section>
      </div>

      {/* Recent sessions */}
      {completedAppointments.length > 0 && (
        <section aria-labelledby="recent">
          <h2 id="recent" className="type-h3 mb-3">
            Recent sessions
          </h2>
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
