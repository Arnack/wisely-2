"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

const TABS = [
  { href: "/expert/profile", label: "Your page" },
  { href: "/expert/payouts", label: "Payouts" },
  { href: "/billing", label: "Plan and billing" },
  { href: "/expert/settings", label: "Settings" },
]

/**
 * The pages reached from the account menu, side by side: someone on one of them
 * can see the others are there, without opening the menu again.
 */
export function AccountTabs() {
  const pathname = usePathname()
  return (
    <nav aria-label="Account" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
      {TABS.map((tab) => {
        const current = pathname === tab.href
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex h-11 shrink-0 items-center border-b-2 px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              current ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}
