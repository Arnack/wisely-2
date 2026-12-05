"use client"

import type React from "react"
import { createContext, useContext, useEffect } from "react"

/** True where the language is fixed for this person, so offering them a switch would do nothing. */
const LocaleFixed = createContext(false)
export const useLocaleFixed = () => useContext(LocaleFixed)

/**
 * Says on the page itself which language it is in. The root of the document
 * is written before the language is known (it is shared with pages that are
 * always English), so it is set here: for screen readers, for the browser's
 * own offer to translate, and for dialogs and toasts, which are drawn outside
 * the page's own wrapper.
 */
export function LocaleLang({ locale, fixed = false, children }: { locale: string; fixed?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const root = document.documentElement
    const before = root.lang
    root.lang = locale
    return () => {
      root.lang = before
    }
  }, [locale])
  return <LocaleFixed.Provider value={fixed}>{children}</LocaleFixed.Provider>
}
