import type React from "react"
import { LocaleProvider } from "@/components/locale-provider"
import { LocaleSwitch } from "@/components/locale-switch"
import { Logo } from "@/components/logo"
import { ModeToggle } from "@/components/mode-toggle"
import { PAGE_NAMESPACES } from "@/lib/i18n"

/** Signing in and signing up, in the visitor's language. */
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <LocaleProvider namespaces={PAGE_NAMESPACES.auth}>
      <div className="relative isolate flex min-h-screen flex-col">
        <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
        <header className="container flex h-14 items-center justify-between md:h-16">
          <Logo />
          <div className="flex items-center gap-1">
            <LocaleSwitch />
            <ModeToggle />
          </div>
        </header>
        {/* Short enough to show a whole form, button included, on a small laptop screen. */}
        <main className="container flex flex-1 items-start justify-center pb-10 pt-6 lg:items-center lg:pb-8 lg:pt-2">{children}</main>
      </div>
    </LocaleProvider>
  )
}
