/**
 * The languages the site speaks, and how one is chosen for a visitor.
 * Safe to import in the browser.
 *
 * HOW TEXT IS WRITTEN (read this before adding a string to a translated page)
 *
 * Text lives in `messages/<language>/<namespace>.json`, never in a component.
 * English (`messages/en`) is the source; the other languages are translated
 * from it and fall back to it, message by message, where one is missing.
 *
 *   const t = useTranslations("guest")          // client or server component
 *   const t = await getTranslations("guest")    // async server code
 *   t("cancel.title")                            // "Cancel this booking?"
 *
 * Rules, because the same message is read in eleven languages:
 *  1. A message is a whole sentence or label. Never glue words or sentences
 *     together in code ("Your " + word + "s"): other languages order and
 *     inflect them differently.
 *  2. Words that depend on what the expert does come from ICU `select`, with
 *     the arguments of `fieldArgs(field)` (lib/expert-field.ts):
 *       "{meeting, select, lesson {Your lesson is booked} other {Your session is booked}}"
 *     `meeting` is lesson | session, `pro` is tutor | coach | consultant | expert,
 *     `client` is student | client. Always end a select with `other`.
 *  3. Numbers that change the wording use ICU `plural`:
 *       "{count, plural, one {# exercise} other {# exercises}}"
 *  4. A person's name is put in as it is ({name}). It cannot be inflected, so
 *     the sentence around it has to read right with the bare name.
 *  5. Links and emphasis inside a sentence are tags, filled by `t.rich`:
 *       "Read the <link>terms</link>."
 *  6. The apostrophe is ’ (U+2019), never '. In ICU a ' before { hides the
 *     placeholder, and nothing warns about it.
 *  7. Dates, times and money are formatted in code with the visitor's
 *     language (`dateLocale(locale)`), not written into messages.
 *
 * `messages/catalogue.test.mjs` checks every language against English: the
 * same keys, the same arguments and tags, and that each message parses.
 */

export const LOCALES = ["en", "ru", "uk", "es", "pt", "fr", "de", "vi", "th", "ja", "zh-Hans"] as const
export type AppLocale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: AppLocale = "en"

/** Each language's name, in that language: how it is offered in the switch. */
export const LOCALE_NAMES: Record<AppLocale, string> = {
  en: "English",
  ru: "Русский",
  uk: "Українська",
  es: "Español",
  pt: "Português",
  fr: "Français",
  de: "Deutsch",
  vi: "Tiếng Việt",
  th: "ไทย",
  ja: "日本語",
  "zh-Hans": "简体中文",
}

/**
 * The languages that are switched on. A language is added here once its
 * messages are complete; until then visitors get English.
 */
export const ENABLED_LOCALES: readonly AppLocale[] = LOCALES

/** The files of messages each language has. */
export const NAMESPACES = [
  "common",
  // what a student uses
  "booking",
  "guest",
  "lobby",
  "call",
  "board",
  "exercise",
  "homework",
  // the site's front
  "site",
  "landing",
  "hero",
  "auth",
  "email",
  // what an expert works in
  "nav",
  "schedule",
  "card",
  "offer",
  "clients",
  "builder",
  "profile",
  "setup",
  "money",
  // the public directory of experts
  "directory",
  // messages between an expert and a client
  "chat",
  // our own lines on Stripe's checkout page (server only)
  "pay",
] as const
export type Namespace = (typeof NAMESPACES)[number]

/**
 * Which files a kind of page sends to the browser. Code on the server can use
 * any of them; the browser is given only what the components on the page ask
 * for, so the landing's long texts do not travel with a call room, nor the
 * call room's with the landing.
 */
export const PAGE_NAMESPACES = {
  /** What a student uses: booking, the booking's own page, the room, exercises. `nav` is for the header of someone signed in. */
  app: ["common", "nav", "booking", "guest", "lobby", "call", "board", "exercise", "homework", "chat"],
  /**
   * The frame of the signed-in pages: the header, the menus, shared buttons.
   * What a page adds for its own components is named beside it (see
   * `PageWords` and `PAGE_WORDS`).
   */
  dashboard: ["common", "nav"],
  /** The public directory of experts (/experts). */
  directory: ["common", "site", "directory"],
  /** The landing page. */
  landing: ["common", "site", "landing", "hero"],
  /** Signing in and signing up. */
  auth: ["common", "auth"],
} as const satisfies Record<string, readonly Namespace[]>

/** Remembers the language someone picked with the switch. */
export const LOCALE_COOKIE = "speakpick_locale"

export function isLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && (ENABLED_LOCALES as readonly string[]).includes(value)
}

/** A browser's language tag as one of ours, or null: "pt-BR" is pt, any Chinese is zh-Hans. */
function match(tag: string): AppLocale | null {
  const lower = tag.trim().toLowerCase()
  if (!lower || lower === "*") return null
  const primary = lower.split("-")[0]
  const found = primary === "zh" ? "zh-Hans" : LOCALES.find((locale) => locale.toLowerCase() === primary)
  return found && isLocale(found) ? found : null
}

/** The first language of a browser's Accept-Language list that the site speaks; English otherwise. */
export function pickLocale(acceptLanguage: string | null | undefined): AppLocale {
  if (!acceptLanguage) return DEFAULT_LOCALE
  const wanted = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.split(";")
      const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="))
      return { tag, q: quality ? Number(quality.slice(2)) || 0 : 1 }
    })
    .sort((a, b) => b.q - a.q)
  for (const { tag } of wanted) {
    const found = match(tag)
    if (found) return found
  }
  return DEFAULT_LOCALE
}

/**
 * The language of a request, from its own headers: what the visitor picked
 * with the switch (the cookie), or else their browser's language. For code
 * that has the request in hand and no page around it, such as a route.
 */
export function requestLocale(headers: Headers): AppLocale {
  const cookie = (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
  const saved = cookie ? decodeURIComponent(cookie.slice(LOCALE_COOKIE.length + 1)) : null
  return isLocale(saved) ? saved : pickLocale(headers.get("accept-language"))
}

/**
 * The tag to format dates, times and numbers with. English keeps the form
 * each place used before translation (day before month and a 24-hour clock in
 * most, `en-US` where a page asks for it); Portuguese is Brazil's.
 */
export function dateLocale(locale: string, english: "en-GB" | "en-US" = "en-GB"): string {
  if (locale === "en") return english
  if (locale === "pt") return "pt-BR"
  return locale
}

/** The languages Stripe's checkout page can be shown in (Stripe's own list, as of 2026-12). */
export const CHECKOUT_LOCALES = [
  "auto", "bg", "cs", "da", "de", "el", "en", "en-GB", "es", "es-419", "et", "fi", "fil", "fr", "fr-CA", "hr", "hu",
  "id", "it", "ja", "ko", "lt", "lv", "ms", "mt", "nb", "nl", "pl", "pt", "pt-BR", "ro", "ru", "sk", "sl", "sv",
  "th", "tr", "vi", "zh", "zh-HK", "zh-TW",
] as const
export type CheckoutLocale = (typeof CHECKOUT_LOCALES)[number]

const CHECKOUT_LOCALE: Record<AppLocale, CheckoutLocale> = {
  en: "en",
  ru: "ru",
  // Stripe has no Ukrainian: the browser's language decides, which is never forced to be Russian.
  uk: "auto",
  es: "es",
  pt: "pt-BR",
  fr: "fr",
  de: "de",
  vi: "vi",
  th: "th",
  ja: "ja",
  "zh-Hans": "zh",
}

/**
 * The language for Stripe's checkout page. Only values from Stripe's own list
 * come out: one it does not know would make the checkout, and so the booking, fail.
 */
export function checkoutLocale(locale: string): CheckoutLocale {
  return isLocale(locale) ? CHECKOUT_LOCALE[locale] : "auto"
}

/**
 * What each group of signed-in pages adds to the frame (`PAGE_NAMESPACES.dashboard`)
 * for the components it shows in the browser. A booking card brings the notes
 * view (`guest`) and the exercise player (`exercise`) with it.
 */
export const PAGE_WORDS = {
  /** An expert's schedule: bookings, the week, adding a session, what they offer. */
  schedule: ["schedule", "card", "offer", "guest", "exercise", "chat"],
  /** A student's own home and their bookings. */
  bookings: ["card", "guest", "exercise", "chat"],
  clients: ["clients", "card", "schedule", "guest", "exercise", "chat"],
  exercises: ["builder", "exercise"],
  availability: ["offer"],
  money: ["money"],
  profile: ["profile"],
  setup: ["setup"],
} as const satisfies Record<string, readonly Namespace[]>
