"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { CalendarCheck, CalendarDays, Home, Search, User, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type Role = "user" | "expert"

interface NavItem {
  href: string
  label: string
  /** Shorter label for the bottom tab bar. */
  short?: string
  icon: LucideIcon
}

// The places people go every day. Account things (settings, payouts, plan) are
// in the menu behind the avatar, so neither list repeats the other.
const NAV: Record<Role, NavItem[]> = {
  user: [
    { href: "/", label: "Home", icon: Home },
    { href: "/experts", label: "Find experts", short: "Experts", icon: Search },
    { href: "/appointments", label: "Appointments", short: "Bookings", icon: CalendarCheck },
  ],
  expert: [
    { href: "/", label: "Home", icon: Home },
    { href: "/expert/calendar", label: "Calendar", icon: CalendarDays },
    { href: "/expert/appointments", label: "Appointments", short: "Bookings", icon: CalendarCheck },
    { href: "/expert/profile", label: "Profile", icon: User },
  ],
}

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)
}

/** Top navigation, from `md` up. */
export function MainNav({ role = "user", className }: { role?: Role; className?: string }) {
  const pathname = usePathname()

  return (
    <nav aria-label="Main" className={cn("items-center gap-1", className)}>
      {NAV[role].map((item) => {
        const active = isActive(pathname, item.href)
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}

/** Bottom tab bar on phones and small tablets: icon over a short label. */
export function MobileTabBar({ role = "user" }: { role?: Role }) {
  const pathname = usePathname()
  const items = NAV[role]

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-up backdrop-blur md:hidden"
    >
      <ul className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = isActive(pathname, item.href)
          const Icon = item.icon
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-14 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium leading-4 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active ? "text-brand" : "text-muted-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden />
                {item.short ?? item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
