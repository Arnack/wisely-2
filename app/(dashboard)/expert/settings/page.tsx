import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { redirect } from "next/navigation"
import { ExpertSettings } from "@/components/expert-settings"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { emailConfigured } from "@/lib/email"
import { dashboardLocale } from "@/lib/i18n-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "profile" })
  return { title: t("settings.meta.title") }
}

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

  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "profile" })

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader kicker={t("settings.header.kicker")} title={t("settings.header.title")} description={emailConfigured() ? t("settings.header.description") : t("settings.header.descriptionNoEmails")} />

      <ExpertSettings
        expertProfile={expertProfile}
        user={userProfile}
        providers={Array.isArray(user.app_metadata?.providers) ? (user.app_metadata.providers as string[]) : []}
        emails={emailConfigured()}
      />
    </div>
  )
} 