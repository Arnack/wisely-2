import { BRAND } from "@/lib/brand"

/**
 * The public origin of the site for this request, for building absolute URLs
 * and for checking that a request came from our own pages.
 */
export function siteOrigin(request: Request): string {
  const url = new URL(request.url)

  if (process.env.NODE_ENV === "development") {
    // The dev server names itself "localhost" whatever address the browser
    // used (127.0.0.1, a LAN address), so go by the Host header instead.
    const host = request.headers.get("host")
    return host ? `${url.protocol}//${host}` : url.origin
  }

  // Behind a proxy (Vercel and the like) the public host and scheme arrive in
  // headers the proxy sets. The scheme is https there; a production build run
  // locally reports http, and must not be mistaken for https.
  const forwardedHost = request.headers.get("x-forwarded-host")
  if (!forwardedHost) return url.origin
  const scheme = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https"
  return `${scheme}://${forwardedHost}`
}

/** The site's own address when there is no request to read it from: links in emails and calendar files. */
export function publicOrigin(): string {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "")
  return process.env.NODE_ENV === "development" ? "http://localhost:3000" : BRAND.url
}
