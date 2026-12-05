import { cache } from "react"
import { getLocale } from "next-intl/server"
import { DEFAULT_LOCALE, type AppLocale } from "@/lib/i18n"
import { getOwnExpert } from "@/lib/viewer"

/**
 * Server only: the language of a signed-in page that is translated (the call
 * room, the homework page).
 *
 * What an expert works in (schedule, clients, set-up) is not translated yet,
 * and the layout of the signed-in pages keeps all of them in English. So that
 * an expert does not go from an English schedule into a room in another
 * language, someone with a booking page of their own gets English here too;
 * everyone else (a student with an account) gets their own language. Once the
 * expert's side is translated this becomes simply the visitor's language.
 */
export const appLocale = cache(async (): Promise<AppLocale> => ((await getOwnExpert()) ? DEFAULT_LOCALE : ((await getLocale()) as AppLocale)))

/**
 * Server only: the language of the signed-in pages themselves (the schedule,
 * clients, set-up, a student's list of bookings). English for everyone until
 * those pages are translated into every language; then it becomes the
 * visitor's own, here, in one place.
 *
 * The layout of the signed-in pages gives it to the components in the
 * browser. Server code in those pages has to ask for it by name, or it would
 * answer in the visitor's language while the rest of the page is English:
 *
 *   const t = await getTranslations({ locale: await dashboardLocale(), namespace: "schedule" })
 *
 * While developing it already follows the visitor, so that the pages can be
 * looked at in another language (and with `speakpick_locale=xx`, which puts
 * every message in brackets) before they are switched on for everyone.
 */
export const dashboardLocale = cache(
  async (): Promise<AppLocale> => (process.env.NODE_ENV === "development" ? ((await getLocale()) as AppLocale) : DEFAULT_LOCALE),
)
