import { cache } from "react"
import { createClient } from "@/lib/supabase/server"

/**
 * Server only: who is signed in, asked once for each page that is drawn.
 *
 * A page is put together from several pieces (the layout, the header, the page
 * itself), and each needs to know who is looking. Asked separately, that was
 * the same question to the sign-in service three times over, one after the
 * other, before anything else could start. React's `cache` keeps an answer for
 * the length of one request and never longer, so nothing here is shared
 * between two people or two page loads.
 */
export const getViewer = cache(async () => {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
})

/** The signed-in person's own row in `users`, or null. Read once for a request. */
export const getOwnProfile = cache(async () => {
  const user = await getViewer()
  if (!user) return null
  const supabase = await createClient()
  const { data } = await supabase.from("users").select("*").eq("id", user.id).single()
  return data
})

/** The signed-in person's booking page, or null when they have none. Read once for a request. */
export const getOwnExpert = cache(async () => {
  const user = await getViewer()
  if (!user) return null
  const supabase = await createClient()
  const { data } = await supabase.from("expert_profiles").select("*").eq("user_id", user.id).maybeSingle()
  return data
})
