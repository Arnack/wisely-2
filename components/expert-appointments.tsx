"use client"

import { useEffect, useState } from "react"
import { Inbox } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AppointmentCard } from "@/components/appointment-card"
import { EmptyState } from "@/components/empty-state"
import { isAhead, tookPlace } from "@/lib/call-window"

type AppointmentStatus = "pending" | "approved" | "declined" | "completed" | "cancelled"

interface AppointmentData {
  id: string
  user_id: string
  expert_id: string
  availability_slot_id: string
  title: string
  description: string | null
  status: AppointmentStatus
  scheduled_at: string
  duration_minutes: number
  meeting_url: string | null
  livekit_room_name?: string | null
  meeting_room_name?: string | null
  price_cents?: number | null
  expert_cents?: number | null
  reviews?: { rating: number; comment: string | null } | { rating: number; comment: string | null }[] | null
  payment_status?: string | null
  payout_status?: string | null
  created_at: string
  updated_at: string
  users: {
    id: string
    full_name: string
    email: string
    avatar_url: string | null
    is_pro?: boolean
  }
  availability_slots: {
    start_time: string
    end_time: string
  } | null
}

interface ExpertAppointmentsProps {
  appointments: AppointmentData[]
  expertId: string
  /** "lesson" or "session", from the expert's field. */
  meeting?: string
  /** The expert's field, for the words on each card. */
  field?: string | null
}

// Where a booking sits depends on its status and on the clock: a confirmed
// session moves to "Completed" once it is over, and a request nobody answered
// in time is closed. Every booking is in exactly one tab.
const TABS: {
  value: string
  label: string
  empty: string
  match: (appointment: AppointmentData, now: number) => boolean
}[] = [
  {
    value: "pending",
    label: "Requests",
    empty: "No requests waiting for a reply",
    match: (a, now) => a.status === "pending" && isAhead(a, now),
  },
  {
    value: "approved",
    label: "Confirmed",
    empty: "No confirmed sessions ahead",
    match: (a, now) => a.status === "approved" && isAhead(a, now),
  },
  { value: "completed", label: "Completed", empty: "No completed sessions yet", match: (a, now) => tookPlace(a, now) },
  {
    value: "closed",
    label: "Closed",
    empty: "Nothing declined, cancelled or left unanswered",
    match: (a, now) => !isAhead(a, now) && !tookPlace(a, now),
  },
]

export function ExpertAppointments({
  appointments: initialAppointments,
  meeting = "session",
  field,
}: ExpertAppointmentsProps) {
  const [appointments, setAppointments] = useState(initialAppointments)

  // The server sends fresh rows after each change (price, payment, call link).
  useEffect(() => setAppointments(initialAppointments), [initialAppointments])

  // Move the card to its new tab straight away; the refreshed rows follow.
  const handleChanged = (appointmentId: string, status: string) => {
    setAppointments((prev) =>
      prev.map((appointment) =>
        appointment.id === appointmentId ? { ...appointment, status: status as AppointmentStatus } : appointment,
      ),
    )
  }

  // The server's clock and the browser's agree to within a moment; a booking only
  // changes tab when its time comes.
  const [now] = useState(() => Date.now())
  const hasRequests = appointments.some((appointment) => TABS[0].match(appointment, now))

  return (
    <Tabs defaultValue={hasRequests ? "pending" : "approved"} className="w-full">
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          {TABS.map((tab) => {
            const count = appointments.filter((appointment) => tab.match(appointment, now)).length
            return (
              <TabsTrigger key={tab.value} value={tab.value} className="gap-1.5">
                {tab.label}
                <span className="tabular-nums text-muted-foreground">{count}</span>
              </TabsTrigger>
            )
          })}
        </TabsList>
      </div>

      {TABS.map((tab) => {
        const rows = appointments.filter((appointment) => tab.match(appointment, now))
        // Requests from Pro clients come first; the rest keep their order.
        if (tab.value === "pending") {
          rows.sort((a, b) => Number(b.users.is_pro ?? false) - Number(a.users.is_pro ?? false))
        }
        return (
          <TabsContent key={tab.value} value={tab.value} className="space-y-3">
            {rows.length > 0 ? (
              rows.map((appointment) => (
                <AppointmentCard
                  key={appointment.id}
                  appointment={appointment}
                  isExpert={true}
                  field={field}
                  onChanged={handleChanged}
                />
              ))
            ) : (
              <div className="rounded-xl border bg-card">
                <EmptyState icon={Inbox} title={tab.empty.replace(/\bsessions\b/, `${meeting}s`)} />
              </div>
            )}
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
