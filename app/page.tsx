import { createClient } from "@/lib/supabase/server"
import { SiteHeader } from "@/components/site-header"
import CustomerDashboard from "./(dashboard)/customer/dashboard/page"
import ExpertDashboard from "./(dashboard)/expert/dashboard/page"
import { MarketingPage } from "@/components/marketing-page"
import { redirect } from "next/navigation"

export default async function HomePage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  // Supabase sends people to the site root when it does not accept the redirect
  // it was asked for, and for email-confirmation links. Finish those sign-ins.
  const { code } = await searchParams
  if (typeof code === "string" && code) {
    redirect(`/auth/callback?code=${encodeURIComponent(code)}`)
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // If user is not logged in, show marketing page
  if (!user) {
    return <MarketingPage />
  }

  // Get user profile to determine role
  const { data: userProfile } = await supabase.from("users").select("*").eq("id", user.id).single()

  // Show appropriate dashboard based on user role with dashboard layout
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="container pb-28 pt-6 md:pb-16 md:pt-10">
        {userProfile?.role === "expert" ? <ExpertDashboard /> : <CustomerDashboard />}
      </main>
    </div>
  )
}
