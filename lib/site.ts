/**
 * The public origin of the site for this request, for building absolute URLs.
 * Behind a proxy (Vercel and the like) the public host arrives in a header.
 */
export function siteOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")
  if (process.env.NODE_ENV !== "development" && forwardedHost) {
    return `https://${forwardedHost}`
  }
  return new URL(request.url).origin
}
