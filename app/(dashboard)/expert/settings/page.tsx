import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { redirect } from "next/navigation"
import { ExpertSettings } from "@/components/expert-settings"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { emailConfigured } from "@/lib/email"

export const metadata = { title: "Settings" }

export default async function ExpertSettingsPage() {
  const supabase = await createClient()

  const user = await getViewer()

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
      <PageHeader kicker="Account" title="Settings" description={emailConfigured() ? "How you sign in, the emails you get, and the account itself." : "How you sign in, and the account itself."} />

      <ExpertSettings
        expertProfile={expertProfile}
        user={userProfile}
        providers={Array.isArray(user.app_metadata?.providers) ? (user.app_metadata.providers as string[]) : []}
        emails={emailConfigured()}
      />
    </div>
  )
} 