/**
 * Booking pages: lesson types, hours and times. Safe to import in the browser.
 *
 * The database works out which times are open (public.open_times) and checks
 * everything that is saved; this file only describes and formats.
 */

/** A lesson type, as the database lists it. */
export interface Service {
  id: string
  expert_id: string
  slug: string
  name: string
  description: string
  duration_minutes: number
  price_cents: number
  /** Paid by card through the site when the expert can be paid; otherwise settled directly. */
  pay_online: boolean
  /** A trial: for someone's first booking with this expert. Offered while the expert is on Pro. */
  newcomers_only: boolean
  is_active: boolean
  position: number
  /** Packages of its lessons on offer: up to three sizes, each with a discount (see lib/packages.ts). */
  packages?: unknown
}

/** One stretch of the weekly hours. Minutes count from midnight in the expert's time zone. */
export interface HoursRule {
  /** 1 is Monday, 7 is Sunday. */
  weekday: number
  start: number
  end: number
}

/** A single day that differs from the weekly hours. No minutes: closed all day. */
export interface DayOverride {
  day: string
  start_minute: number | null
  end_minute: number | null
}

export type ConfirmMode = "instant" | "approval"
export type CallPlace = "room" | "link"

export const WEEKDAYS: readonly { n: number; label: string; short: string }[] = [
  { n: 1, label: "Monday", short: "Mon" },
  { n: 2, label: "Tuesday", short: "Tue" },
  { n: 3, label: "Wednesday", short: "Wed" },
  { n: 4, label: "Thursday", short: "Thu" },
  { n: 5, label: "Friday", short: "Fri" },
  { n: 6, label: "Saturday", short: "Sat" },
  { n: 7, label: "Sunday", short: "Sun" },
]

/** The lengths offered when making a lesson type. */
export const DURATIONS: readonly number[] = [15, 20, 25, 30, 45, 50, 60, 75, 90, 120]

/** 570 -> "09:30", as a time input wants it. 1440 -> "24:00" is written "00:00" by inputs, so it is kept as 23:55 there. */
export function minutesToTime(minutes: number): string {
  const m = Math.min(Math.max(minutes, 0), 1440)
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
}

/** "09:30" -> 570. Null when it is not a time. */
export function timeToMinutes(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!match) return null
  const minutes = Number(match[1]) * 60 + Number(match[2])
  return minutes >= 0 && minutes <= 1440 ? minutes : null
}

/** 570 -> "9:30 am", for reading. */
export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`
}

/** 50 -> "50 min", 60 -> "1 hour", 90 -> "1 h 30 min". */
export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (rest === 0) return hours === 1 ? "1 hour" : `${hours} hours`
  return `${hours} h ${rest} min`
}

/** A handle as the database accepts it. The database also refuses names the site uses. */
export const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/

export function looksLikeHandle(value: string): boolean {
  return HANDLE_PATTERN.test(value) && !value.includes("--")
}

/** "Conversation practice!" -> "conversation-practice", for a lesson type's link. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    // Accents go with the letter kept: "Español" is "espanol", not "espan-ol".
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "")
}

/** The visitor's own time zone, by its IANA name. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

/** Every time zone the browser knows, for a picker. */
export function timeZones(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
    const zones = supported ? supported("timeZone") : []
    return zones.includes("UTC") ? zones : ["UTC", ...zones]
  } catch {
    return ["UTC"]
  }
}

/** "Europe/Berlin" -> "Europe/Berlin (GMT+1)". */
export function zoneLabel(zone: string, at: Date = new Date()): string {
  try {
    const offset = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value
    return offset ? `${zone.replace(/_/g, " ")} (${offset})` : zone.replace(/_/g, " ")
  } catch {
    return zone
  }
}

/** The calendar day an instant falls on in a time zone, as "2026-12-24". */
export function dayKeyInZone(iso: string | Date, zone: string): string {
  const date = typeof iso === "string" ? new Date(iso) : iso
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

/** How far into its day an instant falls in a time zone, in minutes: 18:30 is 1110. */
export function minutesInZone(iso: string | Date, zone: string): number {
  const date = typeof iso === "string" ? new Date(iso) : iso
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(date)
    const part = (type: string) => Number(parts.find((x) => x.type === type)?.value)
    return part("hour") * 60 + part("minute")
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes()
  }
}

/** A date or time in a time zone, in the reader's own language. */
export function formatInZone(iso: string | Date, zone: string, options: Intl.DateTimeFormatOptions, locale?: string): string {
  const date = typeof iso === "string" ? new Date(iso) : iso
  // Without a language it is written the browser's own way; a translated page names the language it is in.
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(date)
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(date)
  }
}

/**
 * The instant a wall-clock time falls on in a zone: "2026-12-10", 1200 minutes
 * after midnight, "Asia/Bangkok". Where the clocks skip an hour the time after
 * the gap is given; where they repeat one, the first of the two.
 */
export function instantInZone(day: string, minutes: number, zone: string): string {
  const [y, m, d] = day.split("-").map(Number)
  const wall = Date.UTC(y, m - 1, d, 0, minutes)
  const offsetAt = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(at))
    const part = (type: string) => Number(parts.find((x) => x.type === type)?.value)
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - at
  }
  try {
    // The offset at a first guess, then again at the instant that guess gives: right on both sides of a clock change.
    const first = wall - offsetAt(wall)
    return new Date(wall - offsetAt(first)).toISOString()
  } catch {
    return new Date(wall).toISOString()
  }
}

/** "2026-12-24" plus days, as the same kind of key. Works on calendar days, not instants. */
export function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

/** The path of an expert's booking page, or of one lesson type on it. */
export function bookingPath(handle: string, slug?: string): string {
  return slug ? `/${handle}/${slug}` : `/${handle}`
}

/** A call link's host, for naming where a lesson is held: "Zoom", "Google Meet", or the host itself. */
export function callPlaceName(url: string | null | undefined): string {
  if (!url) return "the lesson room"
  try {
    const host = new URL(url).hostname.replace(/^www\./, "")
    if (host.endsWith("zoom.us") || host.endsWith("zoom.com")) return "Zoom"
    if (host === "meet.google.com") return "Google Meet"
    if (host.endsWith("teams.microsoft.com") || host.endsWith("teams.live.com")) return "Microsoft Teams"
    if (host.endsWith("skype.com")) return "Skype"
    if (host.endsWith("whereby.com")) return "Whereby"
    if (host.endsWith("discord.gg") || host.endsWith("discord.com")) return "Discord"
    if (host === "t.me" || host.endsWith("telegram.org")) return "Telegram"
    return host
  } catch {
    return "another call service"
  }
}

/** Only https links are ever opened or stored as a place to meet. */
export function safeCallUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === "https:" && parsed.href.length <= 500 ? parsed.href : null
  } catch {
    return null
  }
}
