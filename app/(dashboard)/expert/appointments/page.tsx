import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { ExpertAppointments } from "@/components/expert-appointments"
import { PageHeader } from "@/components/page-header"
import { fieldWords } from "@/lib/expert-field"

export const metadata = { title: "Appointments" }

export default async function ExpertAppointmentsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  // Get user profile to check role
  const { data: userProfile } = await supabase
    .from("users")
    .select("*")
    .eq("id", user.id)
    .single()

  if (!userProfile || userProfile.role !== "expert") {
    redirect("/")
  }

  // Get expert profile
  const { data: expertProfile } = await supabase
    .from("expert_profiles")
    .select("*")
    .eq("user_id", user.id)
    .single()

  if (!expertProfile) {
    redirect("/expert/dashboard")
  }

  // Get all appointments for this expert with client details
  const { data: appointments } = await supabase
    .from("appointments")
    .select(`
      *,
      users!inner(
        id,
        full_name,
        email,
        avatar_url,
        is_pro
      ),
      availability_slots(
        start_time,
        end_time
      ),
      reviews(rating, comment)
    `)
    .eq("expert_id", expertProfile.id)
    .order("scheduled_at", { ascending: false })

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Bookings"
        title="Appointments"
        description={`Answer requests and keep track of your ${fieldWords(expertProfile.field).meeting}s.`}
      />

      <ExpertAppointments
        // A request the client never paid for never reached this expert; the
        // database hides those too, this keeps the list right either way.
        appointments={(appointments || []).filter(
          (apt: any) => !(apt.payment_status === "released" && !apt.stripe_payment_intent_id),
        )}
        expertId={expertProfile.id}
        meeting={fieldWords(expertProfile.field).meeting}
        field={expertProfile.field}
      />
    </div>
  )
} 