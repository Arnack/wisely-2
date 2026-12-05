import { notFound, redirect } from "next/navigation"
import { HomeworkSheet } from "@/components/homework-sheet"
import { bookingServer } from "@/lib/bookings-server"
import { isUuid } from "@/lib/bookings-http"
import { fieldWords } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { homeworkForStudent } from "@/lib/homework-server"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"

export const metadata = { title: "Exercises" }

/** The exercises given after one of the signed-in person's own bookings. */
export default async function AppointmentHomeworkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const server = bookingServer()
  if (!server || !isUuid(id)) notFound()

  const supabase = await createClient()
  const user = await getViewer()
  if (!user) redirect("/login")

  // The database checks that the booking is this account's; anyone else gets nothing.
  const items = await homeworkForStudent(server, { appointmentId: id, userId: user.id })
  if (!items || items.length === 0) notFound()

  const { data: booking } = await supabase.from("appointments").select("expert_profiles(field, users(full_name))").eq("id", id).maybeSingle()
  const expert = booking?.expert_profiles as { field?: string; users?: { full_name?: string } | null } | null | undefined

  return (
    <HomeworkSheet
      initial={items}
      access={{ appointmentId: id }}
      from={firstName(expert?.users?.full_name ?? "") || `your ${fieldWords(expert?.field).pro}`}
      backHref="/appointments"
    />
  )
}
