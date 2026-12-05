import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { Logo } from "@/components/logo"
import { BRAND } from "@/lib/brand"
import type { AppLocale } from "@/lib/i18n"

/**
 * Shown to people who are not signed in, so nothing here leads to a sign-in wall.
 *
 * `locale` names the language outright. The legal pages pass English: their
 * text is English, and naming the language keeps them pages that are built
 * once and served to everyone, not worked out for each visitor.
 */
export async function SiteFooter({ locale }: { locale?: AppLocale } = {}) {
  const t = locale ? await getTranslations({ locale, namespace: "site.footer" }) : await getTranslations("site.footer")
  const links = [
    { href: "/#how-it-works", label: t("howItWorks") },
    { href: "/#pricing", label: t("pricing") },
    // The directory stays open to visitors; it is not what the site leads with.
    { href: "/experts", label: t("directory") },
    { href: "/signup?role=expert", label: t("createPage") },
    { href: "/login", label: t("signIn") },
    { href: "/privacy", label: t("privacy") },
    { href: "/terms", label: t("terms") },
  ]

  return (
    <footer className="border-t">
      <div className="container flex flex-col gap-6 py-10 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Logo />
          <p className="text-sm text-muted-foreground">{t("tagline")}</p>
        </div>
        <nav aria-label={t("nav")} className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {links.map((link) => (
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
