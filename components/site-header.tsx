import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { getOwnExpert, getOwnProfile, getViewer } from "@/lib/viewer"
import { Logo } from "@/components/logo"
import { MainNav, MobileTabBar, type Role } from "@/components/main-nav"
import { UserNav } from "@/components/user-nav"
import { LocaleSwitch } from "@/components/locale-switch"
import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"
import { isTutorField } from "@/lib/expert-field"

/**
 * `localeSwitch`: on pages that are translated, the header offers the language switch.
 * `phoneKeeps`: a phone has room for the switch and one button. A student's pages keep
 * "Sign in"; the landing keeps "Create your page", which is what it is there for.
 */
export async function SiteHeader({ localeSwitch = false, phoneKeeps = "signIn" }: { localeSwitch?: boolean; phoneKeeps?: "signIn" | "create" } = {}) {
  // The page below asks for the same person and the same booking page: both are read once for the request.
  const user = await getViewer()
  const [userProfile, expert] = user ? await Promise.all([getOwnProfile(), getOwnExpert()]) : [null, null]

  // Someone with a booking page of their own gets the schedule and its setup; everyone else, their bookings.
  const field: string | null = userProfile?.role === "expert" ? (expert?.field ?? null) : null
  const role: Role = field !== null ? "expert" : "user"
  // A visitor's links are in the page's language. Someone signed in gets the app's own tabs instead.
  const t = userProfile ? null : await getTranslations("site.header")
  const exercises = isTutorField(field)

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="container flex h-14 items-center gap-3 md:h-16 md:gap-6">
          <div className="shrink-0 whitespace-nowrap">
            <Logo />
          </div>
          {userProfile ? (
            <MainNav role={role} exercises={exercises} className="hidden md:flex" />
          ) : (
            <nav aria-label={t?.("nav")} className="hidden items-center gap-1 md:flex">
              {[
                { href: "/#how-it-works", label: t?.("howItWorks") },
                { href: "/#who", label: t?.("who") },
                { href: "/#pricing", label: t?.("pricing") },
              ].map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="inline-flex h-10 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-1">
            {/* A visitor on a phone has room for the two buttons only. */}
            {localeSwitch && <LocaleSwitch />}
            <div className={userProfile ? undefined : "hidden sm:block"}>
              <ModeToggle />
            </div>
            {userProfile ? (
              <UserNav user={{ ...userProfile, role }} />
            ) : (
              <>
                <Button variant="ghost" asChild className={localeSwitch && phoneKeeps === "create" ? "max-sm:hidden" : undefined}>
                  <Link href="/login">{t?.("signIn")}</Link>
                </Button>
                <Button asChild className={localeSwitch && phoneKeeps === "signIn" ? "max-sm:hidden" : undefined}>
                  <Link href="/signup?role=expert">{t?.("createPage")}</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {userProfile && <MobileTabBar role={role} exercises={exercises} />}
    </>
  )
}
