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
      return new BookingError("slot-taken")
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
