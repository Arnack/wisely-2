import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { ExpertProfile } from "@/components/expert-profile"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { fieldWords } from "@/lib/expert-field"

export const metadata = { title: "Your page" }

export default async function ExpertProfilePage() {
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

  // Fetch expert profile data
  const { data: expertProfile } = await supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(
        id,
        email,
        full_name,
        avatar_url,
        created_at
      )
    `)
    .eq("user_id", user.id)
    .single()

  if (!expertProfile) {
    redirect("/")
  }

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader
        kicker="Booking page"
        title="Your page"
        description={`Your link, and what ${fieldWords(expertProfile.field).client}s read before they book you.`}
      />

      <ExpertProfile expertProfile={expertProfile} />
    </div>
  )
} 