import { cookies, headers } from "next/headers"
import { getRequestConfig } from "next-intl/server"
import { DEFAULT_LOCALE, LOCALE_COOKIE, NAMESPACES, isLocale, pickLocale, type AppLocale } from "@/lib/i18n"

type Catalogue = Record<string, unknown>

/** One language's messages, file by file. A file that is not there yet counts as empty. */
async function load(locale: string): Promise<Catalogue> {
  const files = await Promise.all(
    NAMESPACES.map(async (namespace) => {
      try {
        return [namespace, (await import(`../messages/${locale}/${namespace}.json`)).default] as const
      } catch {
        return [namespace, {}] as const
      }
    }),
  )
  return Object.fromEntries(files)
}

/** English underneath, the language on top: a message not translated yet shows in English, not as its key. */
function over(base: Catalogue, top: Catalogue): Catalogue {
  const out: Catalogue = { ...base }
  for (const [key, value] of Object.entries(top)) {
    const under = out[key]
    out[key] =
      value && typeof value === "object" && under && typeof under === "object" ? over(under as Catalogue, value as Catalogue) : value
  }
  return out
}

/** For development: every message in brackets, so that text left in a component stands out on the page. */
function bracketed(messages: Catalogue): Catalogue {
  return Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [key, typeof value === "string" ? `⟦${value}⟧` : bracketed(value as Catalogue)]),
  )
}

/**
 * The language of a request. Asked for by name (a tree that is kept in
 * English until it is translated), it is that one. Otherwise it is what the
 * visitor picked with the switch, or failing that their browser's language.
 */
export default getRequestConfig(async ({ locale: asked }) => {
  let locale: AppLocale | null = isLocale(asked) ? asked : null
  const development = process.env.NODE_ENV === "development"
  // In production a tree asked for by name never reads the request: its pages can stay static.
  const saved = !locale || development ? (await cookies()).get(LOCALE_COOKIE)?.value : undefined
  const marked = development && saved === "xx"
  if (!locale) locale = isLocale(saved) ? saved : marked ? DEFAULT_LOCALE : pickLocale((await headers()).get("accept-language"))

  const english = await load(DEFAULT_LOCALE)
  const messages = locale === DEFAULT_LOCALE ? english : over(english, await load(locale))
  return {
    locale,
    messages: marked ? bracketed(messages) : messages,
    // Times are shown in the visitor's own zone by the browser; the server only needs a fixed one.
    timeZone: "UTC",
  }
})
