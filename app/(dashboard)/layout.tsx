import type React from "react"
import { redirect } from "next/navigation"
import { getViewer } from "@/lib/viewer"
import { SiteHeader } from "@/components/site-header"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getViewer()

  if (!user) {
    redirect("/login")
  }

  return (
    <div className="min-h-screen">
      <SiteHeader />
      {/* Bottom padding clears the mobile tab bar. */}
      <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
    </div>
  )
}
