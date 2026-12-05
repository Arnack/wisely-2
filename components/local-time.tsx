"use client"

import { useEffect, useState } from "react"
import { useLocale } from "next-intl"
import { dateLocale } from "@/lib/i18n"

type Variant = "date" | "time" | "datetime" | "weekday" | "long"

const OPTIONS: Record<Variant, Intl.DateTimeFormatOptions> = {
  date: { weekday: "short", day: "numeric", month: "short" },
  time: { hour: "2-digit", minute: "2-digit" },
  datetime: { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  weekday: { weekday: "long", day: "numeric", month: "long" },
  long: { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" },
}

// Roughly the width of the real value. Never shown: it only holds the space.
const PLACEHOLDER: Record<Variant, string> = {
  date: "Mon 00 Mon",
  time: "00:00",
  datetime: "Mon 00 Mon, 00:00",
  weekday: "Monday 00 Month",
  long: "Monday 00 Month 0000, 00:00",
}

function format(iso: string, variant: Variant, locale: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  // In English the browser's own form of it (day and month order, 12 or 24 hours); otherwise the page's language.
  return new Intl.DateTimeFormat(locale === "en" ? undefined : dateLocale(locale), OPTIONS[variant]).format(date)
}

/**
 * A date or time in the viewer's own time zone and locale.
 * The server knows neither, so the first paint only reserves the space with a
 * hidden placeholder (the same text on server and client), and the real value
 * appears once mounted.
 */
export function LocalTime({
  iso,
  variant = "datetime",
  className,
}: {
  iso: string
  variant?: Variant
  className?: string
}) {
  const locale = useLocale()
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    setText(format(iso, variant, locale))
  }, [iso, variant, locale])

  return (
    <time dateTime={iso} className={className} style={text === null ? { visibility: "hidden" } : undefined}>
      {text ?? PLACEHOLDER[variant]}
    </time>
  )
}
