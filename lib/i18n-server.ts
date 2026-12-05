import { cache } from "react"
import { getLocale } from "next-intl/server"
import type { AppLocale } from "@/lib/i18n"

/**
 * Server only: the language of the signed-in pages (the schedule, clients,
 * set-up, a student's list of bookings). It is the visitor's own: what they
 * picked with the switch, or failing that their browser's language.
 *
 * The layout of the signed-in pages gives it to the components in the
 * browser. Server code in those pages asks for it by name, so that the whole
 * page is decided in one place:
 *
 *   const t = await getTranslations({ locale: await dashboardLocale(), namespace: "schedule" })
 *
 * (Until 5 December 2026 this was English for everyone, while those pages
 * were still being translated. If they ever need a language of their own
 * again, a setting on the account for one, this is the place.)
 */
export const dashboardLocale = cache(async (): Promise<AppLocale> => (await getLocale()) as AppLocale)

/**
 * Server only: the language of a signed-in page that sets its own (the call
 * room, the homework page). The same as the rest of the signed-in pages.
 */
export const appLocale = dashboardLocale
