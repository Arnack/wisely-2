import type React from "react"
import { Logo } from "@/components/logo"
import { ModeToggle } from "@/components/mode-toggle"
import { SiteFooter } from "@/components/site-footer"

/** Public pages anyone can read without an account: privacy and terms. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="container flex h-14 items-center justify-between md:h-16">
        <Logo />
        <ModeToggle />
      </header>
      <main className="container flex-1 pb-16 pt-8 sm:pt-12">{children}</main>
      {/* English, like the pages themselves. */}
      <SiteFooter locale="en" />
    </div>
  )
}
