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

  // In the visitor's language, like the public pages; the header carries the switch.
  return (
    <LocaleProvider locale={await dashboardLocale()} namespaces={PAGE_NAMESPACES.dashboard}>
      <div className="min-h-screen">
        <SiteHeader localeSwitch />
        {/* Bottom padding clears the mobile tab bar. */}
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
      </div>
    </LocaleProvider>
  )
}
