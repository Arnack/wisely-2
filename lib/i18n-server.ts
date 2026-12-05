import { cache } from "react"
import { getLocale } from "next-intl/server"
import { DEFAULT_LOCALE, type AppLocale } from "@/lib/i18n"
import { getOwnExpert } from "@/lib/viewer"

/**
 * Server only: the language of the signed-in part of the site.
 *
 * What an expert works in (schedule, clients, set-up) is not translated yet.
 * So that they do not get a page half in one language and half in another,
 * someone with a booking page of their own sees English throughout; everyone
 * else (a student with an account) gets their own language on the pages that
 * are translated. Once the expert's side is translated this becomes simply
 * the visitor's language.
 */
export const appLocale = cache(async (): Promise<AppLocale> => ((await getOwnExpert()) ? DEFAULT_LOCALE : ((await getLocale()) as AppLocale)))
