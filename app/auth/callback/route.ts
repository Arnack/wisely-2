import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { createClient } from "@/lib/supabase/server"
import { AUTH_NEXT_COOKIE, SIGNUP_ROLE_COOKIE, safeNextPath } from "@/lib/auth"
import { siteOrigin } from "@/lib/site"

/**
 * Where Google, Apple and email-confirmation links land.
 * Swaps the one-time code for a session, then sends the person on.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const origin = siteOrigin(request)
  const code = url.searchParams.get("code")

  const cookieStore = await cookies()
  // Where the person was before signing in: from the link, or remembered in a cookie.
  const remembered = cookieStore.get(AUTH_NEXT_COOKIE)?.value
  const next = safeNextPath(url.searchParams.get("next") ?? (remembered ? decodeURIComponent(remembered) : null))
  cookieStore.delete(AUTH_NEXT_COOKIE)
  const wantsExpert = cookieStore.get(SIGNUP_ROLE_COOKIE)?.value === "expert"
  cookieStore.delete(SIGNUP_ROLE_COOKIE)

  // No code: the person cancelled at the provider, or the provider refused.
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=sign-in-failed`)
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.exchangeCodeForSession(code)

  if (error || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=sign-in-failed`)
  }

  if (wantsExpert) {
    // Best effort. If it fails the account still works, as a client.
    await supabase.rpc("become_expert")
  }

  // Apple sends no name over the web flow, so ask for it once.
  const { data: profile } = await supabase.from("users").select("full_name").eq("id", data.user.id).maybeSingle()

  if (!profile?.full_name?.trim()) {
    return NextResponse.redirect(`${origin}/welcome?next=${encodeURIComponent(next)}`)
  }

  return NextResponse.redirect(`${origin}${next}`)
}
