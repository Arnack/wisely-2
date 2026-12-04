"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { looksLikeHandle } from "@/lib/scheduling"

/**
 * What can be said of a link as it is typed.
 *   empty     nothing typed
 *   shape     not the shape of a link (too short, a hyphen at the end)
 *   own       the link this person has now
 *   checking  asked, no answer yet
 *   free      nobody has it and the site allows it
 *   taken     someone has it
 *   kept      a word the site keeps for its own pages
 *   unknown   the question could not be asked; saving will tell
 */
export type HandleState = "empty" | "shape" | "own" | "checking" | "free" | "taken" | "kept" | "unknown"

/**
 * Whether a link can be had. The database is asked a moment after the typing
 * stops, with the rule it enforces on saving, so the answer here and the answer
 * on saving agree. `own` is the link the person already has.
 */
export function useHandleState(handle: string, own?: string): HandleState {
  const [answer, setAnswer] = useState<{ handle: string; state: "free" | "taken" | "kept" | "unknown" } | null>(null)

  useEffect(() => {
    if (!looksLikeHandle(handle) || handle === own) return
    let stale = false
    const timer = setTimeout(async () => {
      const { data, error } = await createClient().rpc("handle_state", { p_handle: handle })
      if (stale) return
      setAnswer({ handle, state: error ? "unknown" : data === "free" ? "free" : data === "taken" ? "taken" : "kept" })
    }, 350)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [handle, own])

  if (handle === "") return "empty"
  if (!looksLikeHandle(handle)) return "shape"
  if (handle === own) return "own"
  return answer?.handle === handle ? answer.state : "checking"
}
