import createNextIntlPlugin from "next-intl/plugin"

/**
 * Speak Pick Club, the free speaking club, used to live on this domain and now
 * lives on app.speakpick.com. Its old addresses (shared links, invitations,
 * search results) are sent there. None of these paths exist on this site.
 * Its /login, /terms and /privacy are this site's now and stay here.
 */
const CLUB_ORIGIN = "https://app.speakpick.com"

/** The club's pages, and its pages in other languages (English has no prefix). */
const CLUB_PAGES = [
  "/club",
  "/talks",
  "/talk/:path*",
  "/ai/:path*",
  "/calendar",
  "/friends",
  "/people/:path*",
  "/plans",
  "/progress",
  "/reports/:path*",
  "/settings",
  "/admin",
  "/lab/:path*",
  "/i/:path*",
  "/:locale(zh-Hans|ru|es|pt|fr|de|vi)",
  "/:locale(zh-Hans|ru|es|pt|fr|de|vi)/:path*",
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  async redirects() {
    // Temporary while the move settles; make them permanent once it has.
    return CLUB_PAGES.map((source) => ({
      source,
      destination: `${CLUB_ORIGIN}${source.replace(/:locale\([^)]*\)/, ":locale")}`,
      permanent: false,
    }))
  },
  async rewrites() {
    // Payment services post to the club's old webhook addresses until they are
    // changed; pass those posts on rather than lose them (they do not follow redirects).
    return [{ source: "/api/webhooks/:path*", destination: `${CLUB_ORIGIN}/api/webhooks/:path*` }]
  },
}

// Translations: which language a request is in, and its messages, are decided in i18n/request.ts.
export default createNextIntlPlugin("./i18n/request.ts")(nextConfig)
