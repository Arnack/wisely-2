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

/**
 * The link a person asked for before they had an account (on the landing page or
 * while signing up), kept for a day so the first-run setup can offer it.
 */
export const WISHED_HANDLE_COOKIE = "speakpick_handle"

/** Set by "Finish later" on the first-run setup, so the schedule stops sending the person back to it. */
export const SETUP_LATER_COOKIE = "speakpick_setup_later"

/**
 * What a person types as their link, made into the shape a handle has:
 * "Anna Maria!" -> "anna-maria". While it is being typed a hyphen may end it
 * ("anna-" is on the way to "anna-maria"); pass `whole` for text that is finished.
 */
export function handleFrom(input: string, whole = false): string {
  const shaped = input
    .toLowerCase()
    .normalize("NFKD")
    // The accent that NFKD splits off a letter goes, so "renée" is "renee" and not "rene-e".
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 30)
  return whole ? shaped.replace(/-+$/, "") : shaped
}
