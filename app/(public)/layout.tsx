import type React from "react"
import { SiteHeader } from "@/components/site-header"

/**
 * Pages anyone can open, signed in or not: the expert directory and the
 * experts' profiles. The header shows the app's navigation to people who are
 * signed in, and "Sign in" to everyone else.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      {/* Bottom padding clears the mobile tab bar. */}
      <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
    </div>
  )
}
