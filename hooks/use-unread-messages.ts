"use client"

import { useEffect, useSyncExternalStore } from "react"

/**
 * What a signed-in expert has not read yet, in all and by client: for the
 * badge on the Clients tab and the dots beside clients and bookings.
 *
 * One request serves every component on the page that asks, made after the
 * page is there (never while it renders), and again each minute the page is
 * in view. `refreshUnreadMessages()` asks at once: after a conversation was
 * opened and read.
 */

export interface UnreadMessages {
  unread: number
  byClient: Record<string, number>
}

const NONE: UnreadMessages = { unread: 0, byClient: {} }
let state: UnreadMessages = NONE
let users = 0
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

async function load() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return
  try {
    const response = await fetch("/api/messages", { cache: "no-store" })
    if (!response.ok) return
    const body = (await response.json()) as Partial<UnreadMessages> | null
    const next: UnreadMessages = { unread: Number(body?.unread) || 0, byClient: body?.byClient ?? {} }
    if (next.unread === state.unread && JSON.stringify(next.byClient) === JSON.stringify(state.byClient)) return
    state = next
    listeners.forEach((listener) => listener())
  } catch {
    // Offline for a moment: the next round asks again.
  }
}

export function refreshUnreadMessages() {
  void load()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** `on`: only an expert has an inbox to count; for anyone else nothing is asked. */
export function useUnreadMessages(on: boolean): UnreadMessages {
  const value = useSyncExternalStore(
    subscribe,
    () => state,
    () => NONE,
  )

  useEffect(() => {
    if (!on) return
    users += 1
    if (users === 1) {
      void load()
      timer = setInterval(load, 60_000)
      document.addEventListener("visibilitychange", load)
    }
    return () => {
      users -= 1
      if (users === 0) {
        if (timer) clearInterval(timer)
        timer = null
        document.removeEventListener("visibilitychange", load)
      }
    }
  }, [on])

  return on ? value : NONE
}
