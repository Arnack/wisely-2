import { NextResponse } from "next/server"
import { BookingError, type BookingErrorReason } from "@/lib/bookings-server"

/** Server only: how booking failures are reported to the browser. */

const STATUS: Record<BookingErrorReason, number> = {
  "slot-taken": 409,
  "slot-invalid": 409,
  forbidden: 403,
  "not-now": 409,
  changed: 409,
  limit: 429,
  "hold-lost": 409,
  "payment-unavailable": 503,
  failed: 500,
}

export function bookingErrorResponse(error: unknown, context: string) {
  if (error instanceof BookingError) {
    return NextResponse.json({ error: error.reason, detail: error.detail ?? null }, { status: STATUS[error.reason] })
  }
  console.error(`[bookings] ${context}`, error)
  return NextResponse.json({ error: "failed", detail: null }, { status: 500 })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[0-9a-f]{64}$/

/** The secret part of a booking's own link (/b/<token>). */
export function isBookingToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value)
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}
