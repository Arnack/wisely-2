import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { getOwnExpert, getViewer } from "@/lib/viewer"
import type { CallPlace, ConfirmMode } from "@/lib/scheduling"

/** Server only: the signed-in person's own booking page, for the pages that set it up. */

export interface OwnExpert {
  id: string
  user_id: string
  handle: string
  field: string
  title: string
  timezone: string
  confirm_mode: ConfirmMode
  min_notice_minutes: number
  horizon_days: number
  buffer_minutes: number
  call_place: CallPlace
  listed: boolean
  is_available: boolean
  subscription_type: "free" | "premium"
}

/** The signed-in person and their booking page. Sends away anyone who is not signed in or has no page. */
export async function requireExpert() {
  const supabase = await createClient()
  const user = await getViewer()
  if (!user) redirect("/login")

  const data = await getOwnExpert()
  if (!data) redirect("/")

  return { supabase, user, expert: data as OwnExpert }
}
