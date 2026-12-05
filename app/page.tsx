import { getOwnExpert, getViewer } from "@/lib/viewer"
import { SiteHeader } from "@/components/site-header"
import { LocaleProvider } from "@/components/locale-provider"
import { PageWords } from "@/components/page-words"
import { PAGE_NAMESPACES, PAGE_WORDS } from "@/lib/i18n"
import { dashboardLocale } from "@/lib/i18n-server"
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
    return (
      <LocaleProvider namespaces={PAGE_NAMESPACES.landing}>
        <MarketingPage />
      </LocaleProvider>
    )
  }

  // Someone with a booking page of their own lands on their schedule; everyone else on their bookings.
  const expert = await getOwnExpert()

  // The same frame as the other signed-in pages (see their layout), with the words of the one page shown.
  return (
    <LocaleProvider locale={await dashboardLocale()} namespaces={PAGE_NAMESPACES.dashboard}>
      <div className="min-h-screen">
        <SiteHeader localeSwitch />
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">
          <PageWords names={expert ? PAGE_WORDS.schedule : PAGE_WORDS.bookings}>{expert ? <ExpertDashboard /> : <CustomerDashboard />}</PageWords>
        </main>
      </div>
    </LocaleProvider>
  )
}
