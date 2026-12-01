"use client"

import { useEffect, useState } from "react"
import { Check, Copy, LoaderCircle, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { JoinCallButton } from "@/components/join-call-button"
import { useToast } from "@/hooks/use-toast"
import { appointmentCallUrl } from "@/lib/call-window"
import { formatMoney, initials } from "@/lib/format"

interface AppointmentCardProps {
  appointment: {
    id: string
    title: string
    description: string | null
    scheduled_at: string
    duration_minutes: number
    /** pending | approved | declined | completed | cancelled ("rejected" is the old spelling of declined). */
    status: string
    meeting_url: string | null
    meeting_room_name?: string | null
    expert_profiles?: {
      title: string
      hourly_rate: number
      users: {
        full_name: string
        avatar_url: string | null
      }
    }
    users?: {
      full_name: string
      avatar_url: string | null
      /** The client has Client Pro. Only shown to the expert. */
      is_pro?: boolean
    }
  }
  isExpert?: boolean
  onStatusChange?: (appointmentId: string, status: string) => void | Promise<void>
}

/** "in 2 h 15 min", for sessions starting within a day. Empty otherwise. */
function startsIn(startMs: number, nowMs: number) {
  const diff = startMs - nowMs
  if (diff <= 0 || diff > 24 * 60 * 60_000) return ""
  const hours = Math.floor(diff / (60 * 60_000))
  const minutes = Math.max(1, Math.floor((diff % (60 * 60_000)) / 60_000))
  return hours < 1 ? `Starts in ${minutes} min` : `Starts in ${hours} h ${minutes} min`
}

export function AppointmentCard({ appointment, isExpert = false, onStatusChange }: AppointmentCardProps) {
  const [pendingAction, setPendingAction] = useState<string | null>(null)
  // Dates are shown in the viewer's zone, which only the browser knows.
  const [now, setNow] = useState<number | null>(null)
  const { toast } = useToast()

  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const start = new Date(appointment.scheduled_at)
  const mounted = now !== null
  const hidden = mounted ? undefined : ({ visibility: "hidden" } as const)
  const person = isExpert ? appointment.users : appointment.expert_profiles?.users
  // The database writes this link on approval; derive it if this row predates a refresh.
  const callUrl =
    appointment.status === "approved" ? appointment.meeting_url || appointmentCallUrl(appointment.id) : null
  const soon = now ? startsIn(start.getTime(), now) : ""

  const handleStatusChange = async (status: string) => {
    if (!onStatusChange) return

    setPendingAction(status)
    try {
      await onStatusChange(appointment.id, status)
    } catch (error) {
      toast({
        title: "Couldn't update the appointment",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setPendingAction(null)
    }
  }

  const copyMeetingLink = async () => {
    if (!callUrl) return
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${callUrl}`)
      toast({ title: "Link copied", description: "Only you and the other person can join with it." })
    } catch {
      toast({ title: "Couldn't copy the link", variant: "destructive" })
    }
  }

  return (
    <article className="flex gap-4 rounded-xl border bg-card p-4 sm:gap-5 sm:p-5">
      {/* When */}
      <div
        className="flex w-14 shrink-0 flex-col items-center self-start rounded-lg bg-muted py-2 text-center"
        style={hidden}
      >
        <span className="type-overline">{mounted ? start.toLocaleDateString([], { weekday: "short" }) : "Mon"}</span>
        <span className="font-heading text-2xl leading-8 tabular-nums">{mounted ? start.getDate() : "00"}</span>
        <span className="text-[0.6875rem] leading-4 text-muted-foreground">
          {mounted ? start.toLocaleDateString([], { month: "short" }) : "Mon"}
        </span>
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h3 className="type-h3 text-balance">{appointment.title}</h3>
            <p
              className="type-figure mt-0.5 text-sm font-medium text-muted-foreground"
              style={hidden}
            >
              {mounted ? start.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "00:00"} ·{" "}
              {appointment.duration_minutes} min
              {soon && <span className="text-brand"> · {soon}</span>}
            </p>
          </div>
          <StatusBadge status={appointment.status} />
        </div>

        {person && (
          <div className="flex items-center gap-2.5">
            <Avatar className="size-8">
              <AvatarImage src={person.avatar_url || ""} alt="" />
              <AvatarFallback>{initials(person.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <span className="truncate">{person.full_name}</span>
                {isExpert && appointment.users?.is_pro && <Badge variant="brand">Pro</Badge>}
              </p>
              {!isExpert && appointment.expert_profiles && (
                <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                  {appointment.expert_profiles.title} · {formatMoney(appointment.expert_profiles.hourly_rate)} / hour
                </p>
              )}
            </div>
          </div>
        )}

        {appointment.description && (
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">{appointment.description}</p>
        )}

        {/* Confirmed: join, or share the link */}
        {callUrl && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
            <JoinCallButton
              href={callUrl}
              scheduledAt={appointment.scheduled_at}
              durationMinutes={appointment.duration_minutes}
              variant="pen"
            />
            <Button variant="ghost" size="sm" onClick={copyMeetingLink} className="ml-auto">
              <Copy aria-hidden />
              Copy call link
            </Button>
          </div>
        )}

        {/* The expert answers a request */}
        {isExpert && appointment.status === "pending" && onStatusChange && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button onClick={() => handleStatusChange("approved")} disabled={pendingAction !== null}>
              {pendingAction === "approved" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              Approve
            </Button>
            <Button variant="outline" onClick={() => handleStatusChange("declined")} disabled={pendingAction !== null}>
              {pendingAction === "declined" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
              Decline
            </Button>
          </div>
        )}
      </div>
    </article>
  )
}
