import Link from "next/link"
import { CalendarDays, CalendarPlus, Inbox, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { PageHeader } from "@/components/page-header"
import { StatStrip } from "@/components/stat-strip"
import { EmptyState } from "@/components/empty-state"
import { LocalTime } from "@/components/local-time"
import { JoinCallButton } from "@/components/join-call-button"
import { appointmentCallUrl } from "@/lib/call-window"
import { firstName, formatMoney, initials, plural } from "@/lib/format"

export default async function ExpertDashboardPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return null

  // Get user profile
  const { data: userProfile } = await supabase.from("users").select("*").eq("id", user.id).single()

  // Get expert profile
  const { data: expertProfile } = await supabase
    .from("expert_profiles")
    .select("*")
    .eq("user_id", user.id)
    .single()

  if (!expertProfile) return null

  const appointmentFields = `
      *,
      users!inner(full_name, avatar_url, is_pro)
    `

  // Requests waiting for an answer, soonest first
  const { data: pendingRows } = await supabase
    .from("appointments")
    .select(appointmentFields)
    .eq("expert_id", expertProfile.id)
    .eq("status", "pending")
    .order("users(is_pro)", { ascending: false })
    .order("scheduled_at", { ascending: true })
    .limit(5)

  // Confirmed sessions still ahead (or under way), soonest first
  const { data: confirmedRows } = await supabase
    .from("appointments")
    .select(appointmentFields)
    .eq("expert_id", expertProfile.id)
    .eq("status", "approved")
    .gte("scheduled_at", new Date(Date.now() - 3 * 60 * 60_000).toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(5)

  // Get pending appointments
  const { count: pendingCount } = await supabase
    .from("appointments")
    .select("*", { count: "exact" })
    .eq("expert_id", expertProfile.id)
    .eq("status", "pending")

  // Get completed consultations count
  const { count: completedCount } = await supabase
    .from("appointments")
    .select("*", { count: "exact" })
    .eq("expert_id", expertProfile.id)
    .eq("status", "completed")

  // Get total earnings (completed appointments)
  const { data: completedAppointments } = await supabase
    .from("appointments")
    .select("duration_minutes")
    .eq("expert_id", expertProfile.id)
    .eq("status", "completed")

  const totalEarnings =
    completedAppointments?.reduce((total: number, apt: any) => {
      const hours = (apt.duration_minutes || 60) / 60
      return total + hours * (expertProfile.hourly_rate || 0)
    }, 0) || 0

  const upcomingAppointments: any[] = confirmedRows || []
  const pendingAppointments: any[] = pendingRows || []

  // Get this month's completed appointments
  const thisMonth = new Date()
  thisMonth.setDate(1)
  const { count: thisMonthCount } = await supabase
    .from("appointments")
    .select("*", { count: "exact" })
    .eq("expert_id", expertProfile.id)
    .eq("status", "completed")
    .gte("scheduled_at", thisMonth.toISOString())

  const pending = pendingCount || 0

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker={expertProfile.title || "Home"}
        title={`Hello, ${firstName(userProfile?.full_name) || "there"}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={expertProfile.is_available ? "brand" : "muted"}>
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${expertProfile.is_available ? "bg-brand" : "bg-muted-foreground"}`}
              />
              {expertProfile.is_available ? "Taking bookings" : "Not taking bookings"}
            </Badge>
            <span className="text-sm">{formatMoney(expertProfile.hourly_rate)} per hour</span>
          </span>
        }
      >
        <Button variant="outline" asChild>
          <Link href="/expert/calendar">
            <CalendarPlus aria-hidden />
            Add availability
          </Link>
        </Button>
      </PageHeader>

      <StatStrip
        stats={[
          {
            label: "Earned",
            value: formatMoney(Math.round(totalEarnings)),
            hint: `From ${plural(completedCount || 0, "session")}`,
          },
          { label: "Requests", value: pending, hint: pending > 0 ? "Waiting for your reply" : "All answered" },
          { label: "This month", value: thisMonthCount || 0, hint: "Sessions completed" },
          {
            label: "Rating",
            value: (
              <span className="inline-flex items-center gap-1.5">
                {Number(expertProfile.rating ?? 0).toFixed(1)}
                <Star className="size-5 fill-star text-star" aria-hidden />
              </span>
            ),
            hint: plural(expertProfile.total_reviews || 0, "review"),
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        {/* Requests: the thing to act on */}
        <section aria-labelledby="requests">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="requests" className="type-h3">
              Requests to answer
            </h2>
            <Link
              href="/expert/appointments"
              className="text-sm font-medium text-brand underline-offset-4 hover:underline"
            >
              All appointments
            </Link>
          </div>
          {pendingAppointments.length > 0 ? (
            <ul className={pending > 0 ? "panel-action divide-y overflow-hidden" : "row-list"}>
              {pendingAppointments.map((appointment: any) => (
                <li key={appointment.id} className="flex items-start gap-3 p-4">
                  <Avatar>
                    <AvatarImage src={appointment.users.avatar_url || ""} alt="" />
                    <AvatarFallback>{initials(appointment.users.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{appointment.title}</p>
                    <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                      {appointment.users.full_name} ·{" "}
                      <LocalTime iso={appointment.scheduled_at} variant="datetime" className="tabular-nums" />
                    </p>
                    {appointment.description && (
                      <p className="mt-1.5 line-clamp-2 text-[0.8125rem] leading-5">{appointment.description}</p>
                    )}
                  </div>
                  <Button size="sm" asChild className="shrink-0">
                    <Link href={`/expert/appointments?id=${appointment.id}`}>Review</Link>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border bg-card">
              <EmptyState icon={Inbox} title="No requests waiting" description="New booking requests appear here." />
            </div>
          )}
        </section>

        {/* Confirmed sessions */}
        <section aria-labelledby="sessions">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 id="sessions" className="type-h3">
              Confirmed sessions
            </h2>
            <Link href="/expert/calendar" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
              Open calendar
            </Link>
          </div>
          {upcomingAppointments.length > 0 ? (
            <ul className="row-list">
              {upcomingAppointments.map((appointment: any) => (
                <li key={appointment.id} className="flex items-center gap-3 p-4">
                  <Avatar>
                    <AvatarImage src={appointment.users.avatar_url || ""} alt="" />
                    <AvatarFallback>{initials(appointment.users.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{appointment.title}</p>
                    <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                      {appointment.users.full_name} ·{" "}
                      <LocalTime iso={appointment.scheduled_at} variant="datetime" className="tabular-nums" />
                    </p>
                  </div>
                  <div className="shrink-0">
                    <JoinCallButton
                      href={appointment.meeting_url || appointmentCallUrl(appointment.id)}
                      scheduledAt={appointment.scheduled_at}
                      durationMinutes={appointment.duration_minutes}
                      size="sm"
                      showHint={false}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border bg-card">
              <EmptyState
                icon={CalendarDays}
                title="No sessions confirmed"
                description="Open some slots so clients can book you."
              >
                <Button variant="outline" asChild>
                  <Link href="/expert/calendar">Add availability</Link>
                </Button>
              </EmptyState>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
