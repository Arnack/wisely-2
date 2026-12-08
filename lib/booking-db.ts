import type { SupabaseClient } from "@supabase/supabase-js"
import { createServerDbClient } from "@/lib/billing-server"

/**
 * Server only: how the web server reaches the booking and payout functions in
 * the database. They are called with the public key plus a server secret, and
 * raise errors with codes that say why something was refused.
 */

export type BookingErrorReason =
  | "slot-taken"
  | "slot-invalid"
  | "forbidden"
  | "not-now"
  | "changed"
  | "limit"
  | "hold-lost"
  | "payment-unavailable"
  | "failed"

/** Why a booking request could not be carried out. `detail` is safe to show to the person. */
export class BookingError extends Error {
  constructor(
    public readonly reason: BookingErrorReason,
    public readonly detail?: string,
  ) {
    super(detail ?? reason)
  }
}

/** Database error codes raised by the booking functions, as reasons. */
function fromDatabase(error: { code?: string; message: string }): BookingError {
  switch (error.code) {
    case "23505":
    // The table's own rule against two bookings at one time.
    case "23P01":
      return new BookingError("slot-taken")
    case "54000":
      return new BookingError("limit", error.message)
    case "23514":
      return new BookingError("slot-invalid", error.message)
    case "42501":
      return new BookingError("forbidden")
    case "55000":
      return new BookingError("not-now", error.message)
    case "40001":
      return new BookingError("changed")
    default:
      console.error("[bookings] database error", error.code, error.message)
      return new BookingError("failed")
  }
}

/** The database as the server sees it: no signed-in user, plus the secret the booking functions ask for. */
export interface BookingServer {
  db: SupabaseClient
  secret: string
}

/** Null when this deployment has no server secret; bookings then go the old way, as the signed-in person. */
export function bookingServer(): BookingServer | null {
  const secret = process.env.BILLING_SERVER_SECRET
  const db = createServerDbClient()
  return secret && db ? { db, secret } : null
}

/** Call one of the secret-guarded database functions. Throws a BookingError when it refuses. */
export async function call<T>(server: BookingServer, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await server.db.rpc(fn, { p_secret: server.secret, ...args })
  if (error) throw fromDatabase(error)
  return data as T
}

/**
 * A booking as the server reads it (booking_by_token, booking_context): all a
 * page or an email about it needs, both people included. What each of them is
 * shown is decided where it is used; never hand this whole to a browser.
 */
export interface BookingView {
  id: string
  /** The secret part of the booking's own link. */
  token: string | null
  status: "pending" | "approved" | "declined" | "completed" | "cancelled"
  payment_status: "none" | "awaiting" | "authorized" | "captured" | "released" | "refunded"
  livemode: boolean | null
  title: string
  note: string | null
  scheduled_at: string
  ends_at: string
  duration_minutes: number
  price_cents: number
  service_fee_cents: number
  refunded_cents: number | null
  /** A lesson settled directly between the two: the price that was shown. */
  direct_price_cents: number | null
  direct_paid: boolean
  currency: string
  is_trial: boolean
  auto_confirm: boolean
  cancelled_by: "client" | "expert" | "system" | null
  hold_expires_at: string | null
  checkout_session: string | null
  /** The client's account, when the booking is on one. */
  user_id: string | null
  room_key: string
  external_call_url: string | null
  /** When and by whom it was last moved to another time, and how many times it has been. Null if never. */
  moved: { from: string; at: string; by: "client" | "expert"; count: number } | null
  expert: {
    id: string
    user_id: string
    handle: string
    name: string
    email: string
    avatar_url: string | null
    timezone: string
    field: string
    contact_note: string
    pay_note: string
  }
  client: { id: string; user_id: string | null; name: string; email: string | null; contact: string }
  service: { id: string; name: string; slug: string } | null
  /** The package this lesson is one of, if it is. Its link (`token`) is the client's: never show it to the expert. */
  package: {
    id: string
    token: string | null
    status: "awaiting" | "active" | "released"
    lessons: number
    left: number
    /** Which of the package's lessons this is, counting those used; 0 when it does not use one (given back). */
    number: number
    price_cents: number
    service_fee_cents: number
    lesson_cents: number
    expires_at: string | null
  } | null
}
