"use client"

import { useEffect, useState } from "react"
import type { Locale } from "date-fns"

/**
 * The month and weekday names for the calendar, in the page's language. They
 * come from date-fns, one small file a language, fetched only when a page in
 * that language shows a calendar. English is built in and needs none.
 */
const LOADERS: Record<string, () => Promise<Locale>> = {
  ru: () => import("date-fns/locale/ru").then((module) => module.ru),
  uk: () => import("date-fns/locale/uk").then((module) => module.uk),
  es: () => import("date-fns/locale/es").then((module) => module.es),
  pt: () => import("date-fns/locale/pt-BR").then((module) => module.ptBR),
  fr: () => import("date-fns/locale/fr").then((module) => module.fr),
  de: () => import("date-fns/locale/de").then((module) => module.de),
  vi: () => import("date-fns/locale/vi").then((module) => module.vi),
  th: () => import("date-fns/locale/th").then((module) => module.th),
  ja: () => import("date-fns/locale/ja").then((module) => module.ja),
  "zh-Hans": () => import("date-fns/locale/zh-CN").then((module) => module.zhCN),
}

/** Undefined for English, and until the language's names have arrived (the calendar is in English for that moment). */
export function useCalendarLocale(locale: string): Locale | undefined {
  const [names, setNames] = useState<Locale | undefined>(undefined)
  useEffect(() => {
    let current = true
    const load = LOADERS[locale]
    if (!load) {
      setNames(undefined)
      return
    }
    load()
      .then((loaded) => current && setNames(loaded))
      .catch(() => current && setNames(undefined))
    return () => {
      current = false
    }
  }, [locale])
  return names
}
