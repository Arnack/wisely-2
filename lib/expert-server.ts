import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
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
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect("/login")

  const { data } = await supabase.from("expert_profiles").select("*").eq("user_id", user.id).maybeSingle()
  if (!data) redirect("/")

  return { supabase, user, expert: data as OwnExpert }
}
