import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Logo } from "@/components/logo"
import { MainNav, MobileTabBar, type Role } from "@/components/main-nav"
import { UserNav } from "@/components/user-nav"
import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"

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

  const role: Role = userProfile?.role === "expert" ? "expert" : "user"

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="container flex h-14 items-center gap-6 md:h-16">
          <Logo />
          {userProfile && <MainNav role={role} className="hidden md:flex" />}
          <div className="ml-auto flex items-center gap-1">
            <ModeToggle />
            {userProfile ? (
              <UserNav user={userProfile} />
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
                  <Link href="/signup">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {userProfile && <MobileTabBar role={role} />}
    </>
  )
}
