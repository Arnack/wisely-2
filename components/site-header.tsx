import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Logo } from "@/components/logo"
import { MainNav, MobileTabBar, type Role } from "@/components/main-nav"
import { UserNav } from "@/components/user-nav"
import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"
import { capitalise, fieldWords } from "@/lib/expert-field"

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

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="container flex h-14 items-center gap-6 md:h-16">
          <Logo />
          {userProfile && <MainNav role={role} meetings={meetings} className="hidden md:flex" />}
          <div className="ml-auto flex items-center gap-1">
            <ModeToggle />
            {userProfile ? (
              <UserNav user={{ ...userProfile, role }} />
            ) : (
              <>
                {/* The directory is open to visitors. */}
                <Button variant="ghost" asChild className="hidden sm:inline-flex">
                  <Link href="/experts?field=languages">Find a tutor</Link>
                </Button>
                <Button variant="ghost" asChild>
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button asChild>
                  <Link href="/signup?role=expert">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {userProfile && <MobileTabBar role={role} meetings={meetings} />}
    </>
  )
}
