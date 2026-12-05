"use client"

import type React from "react"
import { createContext, useContext, useEffect } from "react"

/** True where the language is fixed for this person, so offering them a switch would do nothing. */
const LocaleFixed = createContext(false)
export const useLocaleFixed = () => useContext(LocaleFixed)

/** How deep this provider sits: a translated page inside the English signed-in layout is one deeper. */
const Depth = createContext(0)

/** The providers on the page now. The innermost one names the page's language. */
const active: { depth: number; locale: string }[] = []
let original: string | null = null

function apply() {
  if (typeof document === "undefined") return
  const root = document.documentElement
  if (original === null) original = root.lang
  const innermost = active.reduce<{ depth: number; locale: string } | null>((best, entry) => (!best || entry.depth >= best.depth ? entry : best), null)
  root.lang = innermost ? innermost.locale : original
}

/**
 * Says on the page itself which language it is in. The root of the document
 * is written before the language is known (it is shared with pages that are
 * always English), so it is set here: for screen readers, for the browser's
 * own offer to translate, and for dialogs and toasts, which are drawn outside
 * the page's own wrapper.
 */
export function LocaleLang({ locale, fixed = false, children }: { locale: string; fixed?: boolean; children: React.ReactNode }) {
  const depth = useContext(Depth) + 1
  useEffect(() => {
    const entry = { depth, locale }
    active.push(entry)
    apply()
    return () => {
      active.splice(active.indexOf(entry), 1)
      apply()
    }
  }, [depth, locale])
  return (
    <Depth.Provider value={depth}>
      <LocaleFixed.Provider value={fixed}>{children}</LocaleFixed.Provider>
    </Depth.Provider>
  )
}
