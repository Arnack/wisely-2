import type { BookingView } from "@/lib/booking-db"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldWords } from "@/lib/expert-field"

/** Calendar files and links for a booking, so it can sit in the calendar a person already uses. */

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

function summary(view: BookingView, side: "client" | "expert"): string {
  const words = fieldWords(view.expert.field)
  const what = view.service?.name ?? capitalise(words.meeting)
  return side === "client" ? `${what} with ${view.expert.name || `your ${words.pro}`}` : `${what}: ${view.client.name}`
}

/** A one-event calendar file. `url` is the page the person manages or joins the booking from. */
export function bookingIcs(view: BookingView, url: string, side: "client" | "expert" = "client"): string {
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
    `DTSTART:${stamp(view.scheduled_at)}`,
    `DTEND:${stamp(view.ends_at)}`,
    `SUMMARY:${escapeText(summary(view, side))}`,
    `DESCRIPTION:${escapeText(`Join, change or cancel: ${url}`)}`,
    `LOCATION:${escapeText(where)}`,
    `URL:${url}`,
    `STATUS:${status}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
  return lines.map(fold).join("\r\n") + "\r\n"
}

/** A link that opens Google Calendar with the booking filled in. */
export function googleCalendarUrl(view: BookingView, url: string, side: "client" | "expert" = "client"): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: summary(view, side),
    dates: `${stamp(view.scheduled_at)}/${stamp(view.ends_at)}`,
    details: `Join, change or cancel: ${url}`,
    location: view.status === "approved" && view.external_call_url ? view.external_call_url : url,
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}
