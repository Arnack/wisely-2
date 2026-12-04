import { notFound, redirect } from "next/navigation"
import { isUuid } from "@/lib/bookings-http"
import { createClient } from "@/lib/supabase/server"

/**
 * The old address of an expert's page, by id. Every expert has a booking page
 * of their own now (speakpick.com/<handle>); old links land there.
 */
export default async function ExpertProfileRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()

  const supabase = await createClient()
  const { data: expert } = await supabase.from("expert_profiles").select("handle").eq("id", id).maybeSingle()
  if (!expert?.handle) notFound()

  // Not a permanent redirect: an expert can change their handle.
  redirect(`/${expert.handle}`)
}
