import Link from "next/link"
import { Logo } from "@/components/logo"
import { BRAND } from "@/lib/brand"

// Shown to people who are not signed in, so nothing here leads to a sign-in wall.
const LINKS = [
  { href: "/experts?field=languages", label: "Find a tutor" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/signup?role=expert", label: "Start teaching" },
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
          <p className="text-sm text-muted-foreground">One-to-one video consultations with people who have done it.</p>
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
