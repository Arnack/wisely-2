import type { BookingView } from "@/lib/booking-db"
import { BRAND } from "@/lib/brand"
import { fieldArgs } from "@/lib/expert-field"

/** Calendar files and links for a booking, so it can sit in the calendar a person already uses. */

/** What the event says, in the language of the person who adds it to their calendar. */
export interface CalendarWords {
  /** "Conversation practice with Anna" */
  summary: string
  /** "Join, change or cancel: https://…" */
  details: string
}

// The typed translators only accept keys that exist; here they are asked by plain name.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Words = (key: any, values?: any) => string

/**
 * The event's words for the person who booked. `guest` and `common` are the
 * translators of those two files of messages, in that person's language.
 */
export function calendarWords(guest: Words, common: Words, view: BookingView, url: string): CalendarWords {
  const field = fieldArgs(view.expert.field)
  return {
    summary: guest("calendar.event.summary", {
      what: view.service?.name ?? guest("calendar.event.meeting", field),
      name: view.expert.name || common("pro.your", field),
    }),
    details: guest("calendar.event.details", { url }),
  }
}

/** 2026-12-24T09:00:00.000Z -> 20261224T090000Z */
function stamp(iso: string | Date): string {
  const date = typeof iso === "string" ? new Date(iso) : iso
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")
}

/** Text as RFC 5545 wants it inside a property value. */
function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n")
}

/** Lines longer than 75 octets are folded; folding by characters at a safe width keeps to that for any script. */
function fold(line: string): string {
  if (line.length <= 60) return line
  const parts: string[] = []
  for (let i = 0; i < line.length; i += 60) parts.push(line.slice(i, i + 60))
  return parts.join("\r\n ")
}

/** A one-event calendar file. `url` is the page the person manages or joins the booking from. */
export function bookingIcs(view: BookingView, url: string, words: CalendarWords): string {
  const status = view.status === "cancelled" || view.status === "declined" ? "CANCELLED" : view.status === "pending" ? "TENTATIVE" : "CONFIRMED"
  const where = view.status === "approved" && view.external_call_url ? view.external_call_url : url
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${BRAND.name}//Bookings//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${view.id}@${new URL(BRAND.url).hostname.replace(/^www\./, "")}`,
    `DTSTAMP:${stamp(new Date())}`,
    // Each move is a newer version of the same event, so a calendar updates it in place.
    `SEQUENCE:${view.moved?.count ?? 0}`,
    `DTSTART:${stamp(view.scheduled_at)}`,
    `DTEND:${stamp(view.ends_at)}`,
    `SUMMARY:${escapeText(words.summary)}`,
    `DESCRIPTION:${escapeText(words.details)}`,
    `LOCATION:${escapeText(where)}`,
    `URL:${url}`,
    `STATUS:${status}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
  return lines.map(fold).join("\r\n") + "\r\n"
}

/** A link that opens Google Calendar with the booking filled in. */
export function googleCalendarUrl(view: BookingView, url: string, words: CalendarWords): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: words.summary,
    dates: `${stamp(view.scheduled_at)}/${stamp(view.ends_at)}`,
    details: words.details,
    location: view.status === "approved" && view.external_call_url ? view.external_call_url : url,
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}
