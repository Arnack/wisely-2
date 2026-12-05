import type React from "react"
import { LocaleProvider } from "@/components/locale-provider"
import { SiteHeader } from "@/components/site-header"

/**
 * Pages anyone can open, signed in or not: an expert's booking page, a
 * booking's own page, the room a guest joins. The header shows the app's
 * navigation to people who are signed in, and "Sign in" to everyone else.
 *
 * These are the pages a student sees, so they are in the visitor's language.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <LocaleProvider>
      <div className="min-h-screen">
        <SiteHeader localeSwitch />
        {/* Bottom padding clears the mobile tab bar. */}
        <main className="container pb-28 pt-6 md:pb-16 md:pt-10">{children}</main>
      </div>
    </LocaleProvider>
  )
}
