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

/** Room names: `appointment-<id>` for bookings, `test-<slug>` for test calls. */
export const APPOINTMENT_ROOM_PREFIX = "appointment-"
export const TEST_ROOM_PREFIX = "test-"

export function appointmentRoomName(appointmentId: string) {
  return `${APPOINTMENT_ROOM_PREFIX}${appointmentId}`
}

export function appointmentCallUrl(appointmentId: string) {
  return `/call/${appointmentRoomName(appointmentId)}?appointmentId=${appointmentId}`
}
