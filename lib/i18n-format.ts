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
