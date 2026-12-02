/** Carries the role picked on the sign-up page across a Google or Apple round trip. */
export const SIGNUP_ROLE_COOKIE = "wisely_signup_role"

/**
 * Carries the page a visitor was on (an expert's profile, say) across signing
 * up or in, so they land back on it. A cookie, not a query string, so it does
 * not depend on which redirect addresses the sign-in provider accepts.
 */
export const AUTH_NEXT_COOKIE = "wisely_next"

/** Remember where to return to, for ten minutes. Browser only. */
export function rememberNextPath(next: string | null | undefined): void {
  const path = safeNextPath(next)
  document.cookie =
    path === "/"
      ? `${AUTH_NEXT_COOKIE}=; path=/; max-age=0; samesite=lax`
      : `${AUTH_NEXT_COOKIE}=${encodeURIComponent(path)}; path=/; max-age=600; samesite=lax`
}

/** Only paths on this site survive; anything else falls back to the home page. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/"
  return next
}
