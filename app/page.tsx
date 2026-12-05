import { getOwnExpert, getViewer } from "@/lib/viewer"
import { SiteHeader } from "@/components/site-header"
import { LocaleProvider } from "@/components/locale-provider"
import { appLocale } from "@/lib/i18n-server"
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

  const user = await getViewer()

  // If user is not logged in, show marketing page
  if (!user) {
    return <MarketingPage />
  }

  // Someone with a booking page of their own lands on their schedule; everyone else on their bookings.
  const expert = await getOwnExpert()

  // The same rule as the signed-in pages (see appLocale): this page is one of them, at the site's root.
  return (
    <LocaleProvider locale={await appLocale()} fixed={Boolean(expert)}>
      <div className="min-h-screen">
        <SiteHeader localeSwitch={!expert} />
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">
          {expert ? <ExpertDashboard /> : <CustomerDashboard />}
        </main>
      </div>
    </LocaleProvider>
  )
}
