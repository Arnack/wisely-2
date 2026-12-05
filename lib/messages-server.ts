import type { BookingServer } from "@/lib/booking-db"

/**
 * Server only: messages between an expert and a client.
 *
 * Nobody reads the table from the browser. The database functions behind this
 * file decide what each asker may see:
 *   a booking's link    only what was written about that booking;
 *   the account booked  the whole conversation with that expert;
 *   the expert          the whole conversation with one of their clients.
 * Routes work out who is asking (a link, or a signed-in account) and pass it
 * here as a `MessageAccess`; nothing else reaches the functions.
 */

export type MessageAccess =
  /** Whoever holds the booking's own link. */
  | { token: string }
  /** The account that made the booking. */
  | { appointmentId: string; userId: string }
  /** The expert (by their account), with one of their clients. `about`: the booking a new message is about. */
  | { clientId: string; userId: string; about?: string | null }

export interface Message {
  id: string
  sender: "expert" | "client"
  body: string
  /** When it was written, as an ISO instant. */
  at: string
  /** The other side has had it on their screen. */
  read: boolean
  /** The booking it was written about, when that still exists. */
  appointment: string | null
}

export interface Thread {
  /** Whether the asker may write here (a booking never paid for, or declined, may only read). */
  canSend: boolean
  /** How many of the other side's messages the asker has not seen. */
  unread: number
  /** Oldest first; the latest two hundred. */
  messages: Message[]
}

export type SendFailure = "forbidden" | "closed" | "invalid" | "limit" | "failed"

const byExpert = (access: MessageAccess): access is Extract<MessageAccess, { clientId: string }> => "clientId" in access

const clientArgs = (access: Exclude<MessageAccess, { clientId: string }>) =>
  "token" in access
    ? { p_token: access.token, p_appointment_id: null, p_user_id: null }
    : { p_token: null, p_appointment_id: access.appointmentId, p_user_id: access.userId }

function readMessage(value: unknown): Message | null {
  const row = value as Partial<Record<keyof Message, unknown>> | null
  if (!row || typeof row.id !== "string" || typeof row.body !== "string" || typeof row.at !== "string") return null
  if (row.sender !== "expert" && row.sender !== "client") return null
  return {
    id: row.id,
    sender: row.sender,
    body: row.body,
    at: row.at,
    read: row.read === true,
    appointment: typeof row.appointment === "string" ? row.appointment : null,
  }
}

function readThreadValue(value: unknown): Thread | null {
  const data = value as { can_send?: unknown; unread?: unknown; messages?: unknown } | null
  if (!data || !Array.isArray(data.messages)) return null
  return {
    canSend: data.can_send === true,
    unread: Number(data.unread) || 0,
    messages: data.messages.map(readMessage).filter((message): message is Message => message !== null),
  }
}

/** The conversation as the asker may have it. Null: not theirs to read. */
export async function readThread(server: BookingServer, access: MessageAccess): Promise<Thread | null> {
  const { data, error } = byExpert(access)
    ? await server.db.rpc("messages_for_expert", { p_secret: server.secret, p_user_id: access.userId, p_client_id: access.clientId })
    : await server.db.rpc("messages_for_client", { p_secret: server.secret, ...clientArgs(access) })
  if (error) {
    console.error("[messages] could not be read", error.code)
    return null
  }
  return readThreadValue(data)
}

/** Writes one message. The reason, when it was refused, is a code for the route to word. */
export async function sendMessage(
  server: BookingServer,
  access: MessageAccess,
  body: string,
): Promise<{ ok: true; message: Message } | { ok: false; reason: SendFailure }> {
  const { data, error } = byExpert(access)
    ? await server.db.rpc("message_send_expert", {
        p_secret: server.secret,
        p_user_id: access.userId,
        p_client_id: access.clientId,
        p_appointment_id: access.about ?? null,
        p_body: body,
      })
    : await server.db.rpc("message_send_client", { p_secret: server.secret, ...clientArgs(access), p_body: body })
  if (error) {
    const reason: SendFailure =
      error.code === "42501" ? "forbidden" : error.code === "55000" ? "closed" : error.code === "22023" ? "invalid" : error.code === "LIM01" ? "limit" : "failed"
    if (reason === "failed") console.error("[messages] could not be sent", error.code)
    return { ok: false, reason }
  }
  const message = readMessage(data)
  return message ? { ok: true, message } : { ok: false, reason: "failed" }
}

/** The asker has the other side's messages on their screen. Says how many were new. */
export async function markSeen(server: BookingServer, access: MessageAccess): Promise<number> {
  const { data, error } = byExpert(access)
    ? await server.db.rpc("messages_seen_by_expert", { p_secret: server.secret, p_user_id: access.userId, p_client_id: access.clientId })
    : await server.db.rpc("messages_seen_by_client", { p_secret: server.secret, ...clientArgs(access) })
  if (error) {
    console.error("[messages] could not be marked as seen", error.code)
    return 0
  }
  return Number(data) || 0
}

/** For an expert's badges: what they have not read, in all and by client. Null: this account has no booking page. */
export async function unreadForExpert(server: BookingServer, userId: string): Promise<{ unread: number; byClient: Record<string, number> } | null> {
  const { data, error } = await server.db.rpc("messages_for_expert", { p_secret: server.secret, p_user_id: userId, p_client_id: null })
  if (error) {
    console.error("[messages] unread could not be counted", error.code)
    return null
  }
  const value = data as { unread?: unknown; by_client?: unknown } | null
  if (!value) return null
  const byClient: Record<string, number> = {}
  if (value.by_client && typeof value.by_client === "object") {
    for (const [client, count] of Object.entries(value.by_client as Record<string, unknown>)) byClient[client] = Number(count) || 0
  }
  return { unread: Number(value.unread) || 0, byClient }
}
