import type React from "react"
import { Logo } from "@/components/logo"
import { ModeToggle } from "@/components/mode-toggle"

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="relative isolate flex min-h-screen flex-col">
      <div aria-hidden className="bg-paper absolute inset-0 -z-10" />
      <header className="container flex h-14 items-center justify-between md:h-16">
        <Logo />
        <ModeToggle />
      </header>
      <main className="container flex flex-1 items-start justify-center pb-16 pt-8 sm:pt-16">{children}</main>
    </div>
  )
}
