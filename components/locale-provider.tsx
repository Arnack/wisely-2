import type React from "react"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { LocaleLang } from "@/components/locale-lang"
import { PAGE_NAMESPACES, type AppLocale, type Namespace } from "@/lib/i18n"

/**
 * Gives the pages inside it their language and its messages. Every translated
 * component has to sit under one of these (the public pages, the signed-in
 * pages and the home page each have one); outside it, asking for a message is
 * an error.
 *
 * `locale` names the language (see `dashboardLocale`); without it, it is the visitor's own.
 * `fixed`: the language cannot be changed here (a part of the site kept in one
 * language), so the language switch stays out of sight wherever it would otherwise show.
 */
export async function LocaleProvider({
  locale,
  fixed = false,
  namespaces = PAGE_NAMESPACES.app,
  children,
}: {
  locale?: AppLocale
  fixed?: boolean
  /** The files of messages the components inside ask for (see PAGE_NAMESPACES). */
  namespaces?: readonly Namespace[]
  children: React.ReactNode
}) {
  const chosen = locale ?? ((await getLocale()) as AppLocale)
  // Asked for by name only when it is fixed: the visitor's own language is worked out once, with its messages.
  const all = (locale ? await getMessages({ locale }) : await getMessages()) as Record<string, unknown>
  const messages = Object.fromEntries(namespaces.map((namespace) => [namespace, all[namespace] ?? {}]))
  return (
    // The browser gets part of the messages; the types describe all of them.
    <NextIntlClientProvider locale={chosen} messages={messages as never}>
      <LocaleLang locale={chosen} fixed={fixed}>
        {children}
      </LocaleLang>
    </NextIntlClientProvider>
  )
}
