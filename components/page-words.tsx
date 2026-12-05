import type React from "react"
import { LocaleProvider } from "@/components/locale-provider"
import { PAGE_NAMESPACES, type Namespace } from "@/lib/i18n"
import { dashboardLocale } from "@/lib/i18n-server"

/**
 * Gives a group of signed-in pages the files of messages their own components
 * ask for, on top of the frame's (the header and menus, from the layout above
 * them). Each folder of pages names its files in a `layout.tsx`, so a page
 * sends the browser its own words and not every page's.
 *
 * A component in the browser that asks for a file its page did not name shows
 * the message's key instead of its text: when a page starts using a component
 * from another part of the site, add that component's file to the page's list.
 */
export async function PageWords({ names, children }: { names: readonly Namespace[]; children: React.ReactNode }) {
  return (
    <LocaleProvider locale={await dashboardLocale()} namespaces={[...PAGE_NAMESPACES.dashboard, ...names]}>
      {children}
    </LocaleProvider>
  )
}
