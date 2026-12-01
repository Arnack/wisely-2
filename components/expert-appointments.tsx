"use client"

import { useState } from "react"
import { Inbox } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AppointmentCard } from "@/components/appointment-card"
import { EmptyState } from "@/components/empty-state"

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
}

// "declined" also matches rows written with the old "rejected" spelling.
const TABS: { value: string; label: string; empty: string; match: (status: string) => boolean }[] = [
  { value: "pending", label: "Requests", empty: "No requests waiting for a reply", match: (s) => s === "pending" },
  { value: "approved", label: "Confirmed", empty: "No confirmed sessions", match: (s) => s === "approved" },
  { value: "completed", label: "Completed", empty: "No completed sessions yet", match: (s) => s === "completed" },
  {
    value: "declined",
    label: "Declined",
    empty: "Nothing declined or cancelled",
    match: (s) => s === "declined" || s === "rejected" || s === "cancelled",
  },
  { value: "all", label: "All", empty: "No appointments yet", match: () => true },
]

export function ExpertAppointments({ appointments: initialAppointments }: ExpertAppointmentsProps) {
  const [appointments, setAppointments] = useState(initialAppointments)
  const { toast } = useToast()
  const supabase = createClient()

  const handleStatusChange = async (appointmentId: string, status: string) => {
    try {
      const { error } = await supabase
        .from("appointments")
        .update({
          status,
          updated_at: new Date().toISOString(),
        })
        .eq("id", appointmentId)

      if (error) throw error

      // Update local state
      setAppointments((prev) =>
        prev.map((appointment) =>
          appointment.id === appointmentId ? { ...appointment, status: status as AppointmentStatus } : appointment,
        ),
      )

      toast(
        status === "approved"
          ? { title: "Booking confirmed", description: "The call link is on the appointment." }
          : { title: "Request declined", description: "The client will see it as declined." },
      )
    } catch (error) {
      console.error("Error updating appointment status:", error)
      throw error
    }
  }

  const hasRequests = appointments.some((appointment) => appointment.status === "pending")

  return (
    <Tabs defaultValue={hasRequests ? "pending" : "approved"} className="w-full">
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          {TABS.map((tab) => {
            const count = appointments.filter((appointment) => tab.match(appointment.status)).length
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
        const rows = appointments.filter((appointment) => tab.match(appointment.status))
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
                  onStatusChange={handleStatusChange}
                />
              ))
            ) : (
              <div className="rounded-xl border bg-card">
                <EmptyState icon={Inbox} title={tab.empty} />
              </div>
            )}
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
