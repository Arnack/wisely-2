import Link from "next/link"
import { Logo } from "@/components/logo"
import { BRAND } from "@/lib/brand"

// Shown to people who are not signed in, so nothing here leads to a sign-in wall.
const LINKS = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#pricing", label: "Pricing" },
  // The directory stays open to visitors; it is not what the site leads with.
  { href: "/experts", label: "Directory" },
  { href: "/signup?role=expert", label: "Create your page" },
  { href: "/login", label: "Sign in" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
]

export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="container flex flex-col gap-6 py-10 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Logo />
          <p className="text-sm text-muted-foreground">A booking link, a schedule and your clients in one place.</p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t">
        <div className="container py-5 text-[0.8125rem] text-muted-foreground">
          © {new Date().getFullYear()} {BRAND.name}
        </div>
      </div>
    </footer>
  )
}
