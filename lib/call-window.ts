/** A call opens 15 minutes before the start and stays open 30 minutes past the end. */
export const CALL_OPENS_BEFORE_MIN = 15
export const CALL_CLOSES_AFTER_MIN = 30

export type CallWindowState = "early" | "open" | "over"

export function callWindow(scheduledAt: string, durationMinutes?: number | null) {
  const start = new Date(scheduledAt).getTime()
  const end = start + (durationMinutes || 60) * 60_000
  return {
    start,
    end,
    opensAt: start - CALL_OPENS_BEFORE_MIN * 60_000,
    closesAt: end + CALL_CLOSES_AFTER_MIN * 60_000,
  }
}

export function callWindowState(
  scheduledAt: string,
  durationMinutes?: number | null,
  now: number = Date.now(),
): CallWindowState {
  const { opensAt, closesAt } = callWindow(scheduledAt, durationMinutes)
  if (now < opensAt) return "early"
  if (now > closesAt) return "over"
  return "open"
}

interface Timed {
  status: string
  scheduled_at: string
  duration_minutes?: number | null
}

/**
 * A booking that is still to come or under way: a request whose time has not
 * come, or a confirmed session whose call has not closed. Every list of
 * "upcoming" things uses this, so a session nobody marked as completed does
 * not stay upcoming for ever.
 */
export function isAhead(appointment: Timed, now: number = Date.now()): boolean {
  const { start, closesAt } = callWindow(appointment.scheduled_at, appointment.duration_minutes)
  if (appointment.status === "pending") return start > now
  return appointment.status === "approved" && closesAt > now
}

/** A session that has taken place: marked completed, or confirmed and past the close of its call. */
export function tookPlace(appointment: Timed, now: number = Date.now()): boolean {
  return (
    appointment.status === "completed" ||
    (appointment.status === "approved" &&
      callWindow(appointment.scheduled_at, appointment.duration_minutes).closesAt <= now)
  )
}

/** A request nobody answered before its time came. */
export function wentUnanswered(appointment: Timed, now: number = Date.now()): boolean {
  return appointment.status === "pending" && new Date(appointment.scheduled_at).getTime() <= now
}

/** Room names: `appointment-<id>` for bookings, `test-<slug>` for test calls. */
export const APPOINTMENT_ROOM_PREFIX = "appointment-"
export const TEST_ROOM_PREFIX = "test-"

export function appointmentRoomName(appointmentId: string) {
  return `${APPOINTMENT_ROOM_PREFIX}${appointmentId}`
}

export function appointmentCallUrl(appointmentId: string) {
  return `/call/${appointmentRoomName(appointmentId)}?appointmentId=${appointmentId}`
}
