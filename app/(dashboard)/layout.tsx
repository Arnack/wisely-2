import type React from "react"
import { redirect } from "next/navigation"
import { LocaleProvider } from "@/components/locale-provider"
import { SiteHeader } from "@/components/site-header"
import { appLocale } from "@/lib/i18n-server"
import { getOwnExpert, getViewer } from "@/lib/viewer"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getViewer()

  if (!user) {
    redirect("/login")
  }

  // English for someone with a booking page of their own, until their side is translated; a student's own language otherwise.
  const locale = await appLocale()
  const expert = Boolean(await getOwnExpert())

  return (
    <LocaleProvider locale={locale} fixed={expert}>
      <div className="min-h-screen">
        {/* The switch is for those whose pages are translated: not yet for someone with a booking page. */}
        <SiteHeader localeSwitch={!expert} />
        {/* Bottom padding clears the mobile tab bar. */}
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
      </div>
    </LocaleProvider>
  )
}
