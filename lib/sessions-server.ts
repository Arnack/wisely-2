import { call, type BookingServer } from "@/lib/booking-db"

/**
 * Server only: sessions an expert puts in their own schedule, for a time agreed
 * outside the site. They are confirmed as they are added and never go through a
 * card. The database does the checking (public.session_add).
 */

/** Why a time was left out: it has passed, is over a year away, clashes with a booking, or is a day off in a series. */
export type SkipReason = "past" | "far" | "taken" | "day-off"

export interface SessionsInput {
  /** One of the expert's clients, or null to make one from the name. */
  clientId: string | null
  name: string | null
  email: string | null
  contact: string | null
  /** One of the expert's lesson types, or null for a one-off with a title and a length. */
  serviceId: string | null
  title: string | null
  minutes: number | null
  /** One start, or one for each week of a series. */
  starts: string[]
  /** Owed to the expert directly; 0 for no charge; null for the lesson type's own price. */
  priceCents: number | null
  /** A call link for these sessions only; null for the expert's usual place. */
  callUrl: string | null
  note: string | null
}

export interface SessionsAdded {
  client_id: string
  minutes: number
  /** Each with the secret part of the client's own link to it. Not for anyone but the expert who added them. */
  added: { id: string; token: string; starts_at: string }[]
  skipped: { starts_at: string; reason: SkipReason }[]
}

export function addSessions(server: BookingServer, actorId: string, input: SessionsInput): Promise<SessionsAdded> {
  return call<SessionsAdded>(server, "session_add", {
    p_actor_id: actorId,
    p_client_id: input.clientId,
    p_name: input.name,
    p_email: input.email,
    p_contact: input.contact,
    p_service_id: input.serviceId,
    p_title: input.title,
    p_minutes: input.minutes,
    p_starts: input.starts,
    p_price_cents: input.priceCents,
    p_call_url: input.callUrl,
    p_note: input.note,
  })
}

/** For the form, before anything is added: which of these times could be taken. */
export function checkSessionTimes(
  server: BookingServer,
  actorId: string,
  starts: string[],
  minutes: number,
): Promise<{ starts_at: string; state: SkipReason | "free" }[]> {
  return call(server, "session_times_check", { p_actor_id: actorId, p_starts: starts, p_minutes: minutes })
}

/** The starts sent by the form, as instants. Null when any of them is not a time. */
export function readStarts(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 26) return null
  const starts: string[] = []
  for (const item of value) {
    const at = typeof item === "string" ? new Date(item) : null
    if (!at || Number.isNaN(at.getTime())) return null
    starts.push(at.toISOString())
  }
  return starts
}
