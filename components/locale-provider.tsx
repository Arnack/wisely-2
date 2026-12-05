import type React from "react"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { LocaleLang } from "@/components/locale-lang"
import type { AppLocale } from "@/lib/i18n"

/**
 * Gives the pages inside it their language and its messages. Every translated
 * component has to sit under one of these (the public pages, the signed-in
 * pages and the home page each have one); outside it, asking for a message is
 * an error.
 *
 * `locale` fixes the language (see `appLocale`); without it, it is the visitor's own.
 * `fixed`: this person cannot change it here (an expert, kept in English for now),
 * so the language switch stays out of sight wherever it would otherwise show.
 */
export async function LocaleProvider({ locale, fixed = false, children }: { locale?: AppLocale; fixed?: boolean; children: React.ReactNode }) {
  const chosen = locale ?? ((await getLocale()) as AppLocale)
  // Asked for by name only when it is fixed: the visitor's own language is worked out once, with its messages.
  const messages = locale ? await getMessages({ locale }) : await getMessages()
  return (
    <NextIntlClientProvider locale={chosen} messages={messages}>
      <LocaleLang locale={chosen} fixed={fixed}>
        {children}
      </LocaleLang>
    </NextIntlClientProvider>
  )
}
