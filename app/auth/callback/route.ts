import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { createClient } from "@/lib/supabase/server"
import { SIGNUP_ROLE_COOKIE, safeNextPath } from "@/lib/auth"

/**
 * Where Google, Apple and email-confirmation links land.
 * Swaps the one-time code for a session, then sends the person on.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const origin = siteOrigin(request, url)
  const next = safeNextPath(url.searchParams.get("next"))
  const code = url.searchParams.get("code")

  const cookieStore = await cookies()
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

/** Behind a proxy (Vercel and the like) the public host arrives in a header. */
function siteOrigin(request: Request, url: URL): string {
  const forwardedHost = request.headers.get("x-forwarded-host")
  if (process.env.NODE_ENV !== "development" && forwardedHost) {
    return `https://${forwardedHost}`
  }
  return url.origin
}
