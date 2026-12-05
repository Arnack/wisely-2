"use client"

import { useLocale, useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import { Globe } from "lucide-react"
import { useLocaleFixed } from "@/components/locale-lang"
import { ENABLED_LOCALES, LOCALE_COOKIE, LOCALE_NAMES } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/**
 * Lets a visitor pick the language. The choice is kept in a cookie for a
 * year and wins over the browser's own language from then on. Nothing shows
 * while only one language is switched on.
 */
export function LocaleSwitch({ tone = "page", className }: { tone?: "page" | "room"; className?: string }) {
  const locale = useLocale()
  const t = useTranslations("common")
  const router = useRouter()
  const fixed = useLocaleFixed()
  if (fixed || ENABLED_LOCALES.length < 2) return null

  return (
    <label
      className={cn(
        "relative inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm transition-colors has-[:focus-visible]:ring-2",
        tone === "room"
          ? "text-room-muted hover:bg-white/10 hover:text-room-foreground has-[:focus-visible]:ring-room-accent"
          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground has-[:focus-visible]:ring-ring",
        className,
      )}
    >
      <Globe className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">{t("language.label")}</span>
      <span aria-hidden className="max-sm:hidden">
        {LOCALE_NAMES[locale as keyof typeof LOCALE_NAMES] ?? locale}
      </span>
      <select
        value={locale}
        aria-label={t("language.choose")}
        onChange={(event) => {
          document.cookie = `${LOCALE_COOKIE}=${event.target.value}; path=/; max-age=31536000; samesite=lax`
          router.refresh()
        }}
        // Laid over the label: the whole of it opens the list, and the list is the system's own.
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {ENABLED_LOCALES.map((value) => (
          <option key={value} value={value} lang={value}>
            {LOCALE_NAMES[value]}
          </option>
        ))}
      </select>
    </label>
  )
}
