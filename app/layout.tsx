import type React from "react"
import type { Metadata, Viewport } from "next"
import { Inter } from "next/font/google"
import localFont from "next/font/local"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toaster"
import { BRAND } from "@/lib/brand"

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" })

// Cal Sans (SIL Open Font License 1.1, github.com/calcom/font). One weight only.
const calSans = localFont({
  src: "./fonts/CalSans-Latin.woff2",
  weight: "400",
  variable: "--font-heading",
  display: "swap",
})
const calSansExt = localFont({
  src: "./fonts/CalSans-LatinExt.woff2",
  weight: "400",
  variable: "--font-heading-ext",
  display: "swap",
  preload: false,
})

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name} — ${BRAND.tagline}`,
    template: `%s · ${BRAND.name}`,
  },
  description: BRAND.description,
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcfbf9" },
    { media: "(prefers-color-scheme: dark)", color: "#12100e" },
  ],
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${calSans.variable} ${calSansExt.variable} font-sans`}>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}
