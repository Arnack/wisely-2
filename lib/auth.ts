/** Carries the role picked on the sign-up page across a Google or Apple round trip. */
export const SIGNUP_ROLE_COOKIE = "wisely_signup_role"

/** Only paths on this site survive; anything else falls back to the home page. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/"
  return next
}
