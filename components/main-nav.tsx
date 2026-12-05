"use client"

import type React from "react"
import Link, { useLinkStatus } from "next/link"
import { usePathname } from "next/navigation"
import { useTranslations } from "next-intl"
import { CalendarCheck, CalendarDays, Clock, Home, Puzzle, Search, Users, type LucideIcon } from "lucide-react"
import { useUnreadMessages } from "@/hooks/use-unread-messages"
import { cn } from "@/lib/utils"

export type Role = "user" | "expert"

interface NavItem {
  href: string
  /** Messages nobody has read yet, said beside this tab. */
  unread?: number
  label: string
  /** Shorter label for the bottom tab bar. */
  short?: string
  icon: LucideIcon
}

// The places people go every day. Account things (the public page, payouts,
// the plan) are in the menu behind the avatar, so neither list repeats the other.
// "expert" is someone with a booking page of their own. Their schedule page
// holds both what is booked and what they offer.
// `exercises`: tutors get a tab for their exercises; other experts find them in the menu.
function useNav(role: Role, exercises: boolean): NavItem[] {
  const t = useTranslations("nav.main")
  const { unread } = useUnreadMessages(role === "expert")
  return role === "expert"
    ? [
        { href: "/", label: t("schedule"), icon: CalendarDays },
        { href: "/expert/clients", label: t("clients"), icon: Users, unread },
        ...(exercises ? [{ href: "/expert/exercises", label: t("exercises"), icon: Puzzle }] : []),
        // When clients can book: weekly hours, days off, notice. The address is still /expert/hours.
        { href: "/expert/hours", label: t("availability"), icon: Clock },
      ]
    : [
        { href: "/", label: t("home"), icon: Home },
        { href: "/experts", label: t("find"), short: t("findShort"), icon: Search },
        { href: "/appointments", label: t("bookings"), short: t("bookingsShort"), icon: CalendarCheck },
      ]
}

/**
 * A tab's label, which pulses from the moment it is pressed until its page is
 * there: the press is answered at once, even when the page takes a moment.
 * Pages that open quickly never get as far as showing it.
 */
function Pressed({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useLinkStatus()
  return (
    <span aria-busy={pending || undefined} className={cn(className, pending && "animate-pulse [animation-delay:120ms]")}>
      {children}
    </span>
  )
}

/** How many messages wait, as a small round number; read out in words. */
function Unread({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={label}
      className="inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-brand px-1 text-[0.6875rem] font-semibold leading-none text-brand-foreground tabular-nums"
    >
      {count > 9 ? "9+" : count}
    </span>
  )
}

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)
}

/** Top navigation, from `md` up. */
export function MainNav({
  role = "user",
  exercises = false,
  className,
}: {
  role?: Role
  exercises?: boolean
  className?: string
}) {
  const pathname = usePathname()
  const t = useTranslations("nav.main")
  const items = useNav(role, exercises)

  return (
    <nav aria-label={t("label")} className={cn("items-center gap-1", className)}>
      {items.map((item) => {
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
            <Pressed className="inline-flex items-center gap-1.5">
              {item.label}
              {item.unread ? <Unread count={item.unread} label={t("unread", { count: item.unread })} /> : null}
            </Pressed>
          </Link>
        )
      })}
    </nav>
  )
}

/** Bottom tab bar on phones and small tablets: icon over a short label. */
export function MobileTabBar({ role = "user", exercises = false }: { role?: Role; exercises?: boolean }) {
  const pathname = usePathname()
  const t = useTranslations("nav.main")
  const items = useNav(role, exercises)

  return (
    <nav
      aria-label={t("label")}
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
                <Pressed className="relative flex flex-col items-center gap-0.5">
                  <Icon className="size-5" aria-hidden />
                  {item.short ?? item.label}
                  {item.unread ? (
                    <span className="absolute -right-2.5 -top-1">
                      <Unread count={item.unread} label={t("unread", { count: item.unread })} />
                    </span>
                  ) : null}
                </Pressed>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
