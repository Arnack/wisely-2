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
