import type React from "react"
import { redirect } from "next/navigation"
import { LocaleProvider } from "@/components/locale-provider"
import { SiteHeader } from "@/components/site-header"
import { PAGE_NAMESPACES } from "@/lib/i18n"
import { dashboardLocale } from "@/lib/i18n-server"
import { getViewer } from "@/lib/viewer"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getViewer()

  if (!user) {
    redirect("/login")
  }

  // The pages in here (schedule, clients, a student's list of bookings) are not
  // translated yet, so they are English for everyone: a page half in one
  // language and half in another is worse than either. The two that are
  // translated, the call room and the homework page, set their own language.
  return (
    <LocaleProvider locale={await dashboardLocale()} fixed namespaces={PAGE_NAMESPACES.dashboard}>
      <div className="min-h-screen">
        <SiteHeader />
        {/* Bottom padding clears the mobile tab bar. */}
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
      </div>
    </LocaleProvider>
  )
}
