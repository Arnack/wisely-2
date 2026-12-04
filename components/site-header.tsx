import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Logo } from "@/components/logo"
import { MainNav, MobileTabBar, type Role } from "@/components/main-nav"
import { UserNav } from "@/components/user-nav"
import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"
import { capitalise, fieldWords, isTutorField } from "@/lib/expert-field"

export async function SiteHeader() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  let userProfile = null
  if (user) {
    const { data } = await supabase.from("users").select("*").eq("id", user.id).single()
    userProfile = data
  }

  // Someone with a booking page of their own gets the schedule and its setup; everyone else, their bookings.
  let field: string | null = null
  if (userProfile?.role === "expert") {
    const { data: expert } = await supabase.from("expert_profiles").select("field").eq("user_id", userProfile.id).maybeSingle()
    field = expert?.field ?? null
  }
  const role: Role = field !== null ? "expert" : "user"
  const meetings = `${capitalise(fieldWords(field).meeting)}s`
  const exercises = isTutorField(field)

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="container flex h-14 items-center gap-3 md:h-16 md:gap-6">
          <div className="shrink-0 whitespace-nowrap">
            <Logo />
          </div>
          {userProfile ? (
            <MainNav role={role} meetings={meetings} exercises={exercises} className="hidden md:flex" />
          ) : (
            <nav aria-label="Site" className="hidden items-center gap-1 md:flex">
              {[
                { href: "/#how-it-works", label: "How it works" },
                { href: "/#who", label: "Who it's for" },
                { href: "/#pricing", label: "Pricing" },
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
            <div className={userProfile ? undefined : "hidden sm:block"}>
              <ModeToggle />
            </div>
            {userProfile ? (
              <UserNav user={{ ...userProfile, role }} />
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button asChild>
                  <Link href="/signup?role=expert">Create your page</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {userProfile && <MobileTabBar role={role} meetings={meetings} exercises={exercises} />}
    </>
  )
}
