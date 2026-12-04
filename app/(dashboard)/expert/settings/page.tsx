import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { ExpertSettings } from "@/components/expert-settings"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"

export const metadata = { title: "Settings" }

export default async function ExpertSettingsPage() {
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
    redirect("/expert/dashboard")
  }

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader kicker="Account" title="Settings" description="Your sign-in details and plan." />

      <ExpertSettings
        expertProfile={expertProfile}
        user={userProfile}
      />
    </div>
  )
} 