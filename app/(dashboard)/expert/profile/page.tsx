import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { redirect } from "next/navigation"
import { ExpertProfile } from "@/components/expert-profile"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { fieldArgs } from "@/lib/expert-field"
import { dashboardLocale } from "@/lib/i18n-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "profile" })
  return { title: t("editor.meta.title") }
}

export default async function ExpertProfilePage() {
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
    redirect("/")
  }

  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "profile" })

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader
        kicker={t("editor.header.kicker")}
        title={t("editor.header.title")}
        description={t("editor.header.description", { client: fieldArgs(expertProfile.field).client })}
      />

      <ExpertProfile expertProfile={expertProfile} />
    </div>
  )
} 