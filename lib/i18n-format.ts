import { dateLocale } from "@/lib/i18n"
import { callPlaceName } from "@/lib/scheduling"

/**
 * Small pieces of text that several translated pages share, built from the
 * `common` messages. Each takes the translator of that namespace:
 * `useTranslations("common")` in a component, `await getTranslations("common")` on the server.
 */

// The typed translator only accepts keys that exist; here any key of `common` may be asked for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CommonT = (key: any, values?: any) => string

/** "50 min", "1 hour", "1 h 30 min", in the page's language. */
export function durationText(t: CommonT, minutes: number): string {
  if (minutes < 60) return t("duration.minutes", { count: minutes })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? t("duration.hours", { count: hours }) : t("duration.hoursMinutes", { hours, minutes: rest })
}

/** Where a call is held, by its link: the service's own name (Zoom, Google Meet), or words for one we cannot name. */
export function callPlaceText(t: CommonT, url: string | null | undefined): string {
  const name = callPlaceName(url)
  return name === "another call service" ? t("place.other") : name
}

/** The languages offered in the profile editor and the directory (stored by their English names), as language codes. */
const LANGUAGE_CODES: Record<string, string> = {
  English: "en",
  Spanish: "es",
  French: "fr",
  German: "de",
  Italian: "it",
  Portuguese: "pt",
  Russian: "ru",
  Ukrainian: "uk",
  Polish: "pl",
  Dutch: "nl",
  Swedish: "sv",
  Norwegian: "no",
  Danish: "da",
  Finnish: "fi",
  Czech: "cs",
  Greek: "el",
  Turkish: "tr",
  Arabic: "ar",
  Hebrew: "he",
  Hindi: "hi",
  "Mandarin Chinese": "zh",
  Cantonese: "yue",
  Japanese: "ja",
  Korean: "ko",
  Thai: "th",
  Vietnamese: "vi",
  Indonesian: "id",
}

/**
 * A language a person teaches or speaks, in the page's language: "German" is
 * "Deutsch", "немецкий". It is stored by its English name; one the person
 * typed themselves, which is not in the list, is shown as they wrote it.
 */
export function languageName(name: string, locale: string): string {
  const code = LANGUAGE_CODES[name]
  if (!code || locale === "en") return name
  try {
    const tag = dateLocale(locale)
    const text = new Intl.DisplayNames([tag], { type: "language" }).of(code)
    if (!text || text === code) return name
    return text.charAt(0).toLocaleUpperCase(tag) + text.slice(1)
  } catch {
    return name
  }
}

/** "Native" or "C1": a language level, short, for badges. `t` is the translator of `common`. */
export function levelShortText(t: CommonT, level: string): string {
  return level === "native" ? t("level.native") : level.toUpperCase()
}
