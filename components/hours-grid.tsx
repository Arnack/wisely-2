"use client"

import type React from "react"
import { useEffect, useMemo, useRef } from "react"
import { useLocale, useTranslations } from "next-intl"
import { dateLocale } from "@/lib/i18n"
import { WEEKDAYS } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

/** A stretch of open time in a day, in minutes from midnight. */
export interface Range {
  start: number
  end: number
}
/** Open stretches by weekday: 1 is Monday, 7 is Sunday. Each day is sorted and its stretches never touch. */
export type Week = Record<number, Range[]>

/** The grid marks time in half hours; stretches themselves can sit on any five minutes. */
const STEP = 30
/** Pixels to a half hour. */
const ROW = 22

/** A day's stretches with one more added: whatever it overlaps or touches becomes one stretch. */
export function addRange(ranges: Range[], add: Range): Range[] {
  const all = [...ranges, add].sort((a, b) => a.start - b.start)
  const merged: Range[] = []
  for (const range of all) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}

/** A day's stretches with a piece of time taken out. Stretches it does not reach are left exactly as they were. */
export function removeRange(ranges: Range[], cut: Range): Range[] {
  return ranges.flatMap((range) => {
    if (range.end <= cut.start || range.start >= cut.end) return [range]
    const left = range.start < cut.start ? [{ start: range.start, end: cut.start }] : []
    const right = range.end > cut.end ? [{ start: cut.end, end: range.end }] : []
    return [...left, ...right]
  })
}

const covers = (ranges: Range[], piece: Range) => ranges.some((range) => range.start <= piece.start && range.end >= piece.end)

/** How many hours a set of stretches comes to: 8.5. Nothing open is 0. */
export function hoursOpen(ranges: Range[]): number {
  const minutes = ranges.reduce((sum, range) => sum + range.end - range.start, 0)
  return Math.round((minutes / 60) * 100) / 100
}

/**
 * The names of the weekdays, the times of day and the numbers of hours, as
 * the page's language writes them. All of it comes from Intl; in English it
 * is what it was: "Monday", "Mon", "09:00".
 */
export function useWeekWords() {
  const locale = useLocale()
  return useMemo(() => {
    const tag = dateLocale(locale)
    const long = new Intl.DateTimeFormat(tag, { weekday: "long", timeZone: "UTC" })
    const short = new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" })
    const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" })
    // The end of a day is "24:00", which only the clock that counts 1 to 24 writes.
    const dayEnd = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h24", timeZone: "UTC" })
    const number = new Intl.NumberFormat(tag)
    // 1 January 2024 was a Monday.
    const at = (weekday: number, minutes = 0) => new Date(Date.UTC(2024, 0, weekday, 0, minutes))
    return {
      /** 1 -> "Monday". */
      day: (weekday: number) => long.format(at(weekday)),
      /** 1 -> "Mon". */
      dayShort: (weekday: number) => short.format(at(weekday)),
      /** 570 -> "09:30", 1440 -> "24:00". */
      clock: (minutes: number) => {
        const m = Math.min(Math.max(minutes, 0), 1440)
        return (m === 1440 ? dayEnd : time).format(at(1, m))
      },
      /** 8.5 -> "8.5". */
      hours: (hours: number) => number.format(hours),
    }
  }, [locale])
}

interface HoursGridProps {
  week: Week
  onChange: (next: Week) => void
  /** Show from midnight to midnight; otherwise 06:00 to 22:00. */
  wholeDay: boolean
}

/**
 * The weekly hours as a week you paint on. Press on an empty time and drag to
 * mark hours, across several days at once; start on marked time and the drag
 * clears instead. Each cell is also a button, so a tap or the keyboard switches
 * one half hour at a time.
 */
export function HoursGrid({ week, onChange, wholeDay }: HoursGridProps) {
  const t = useTranslations("offer.grid")
  const words = useWeekWords()
  const first = wholeDay ? 0 : 360
  const last = wholeDay ? 1440 : 1320
  const rows = (last - first) / STEP

  // What each cell is called, open and closed, by weekday and row: worked out once, not on every step of a drag.
  const cellNames = useMemo(
    () =>
      WEEKDAYS.map(({ n }) =>
        Array.from({ length: rows }, (_, row) => {
          const day = words.day(n)
          const time = words.clock(first + row * STEP)
          return { open: t("cell", { day, time, state: "open" }), closed: t("cell", { day, time, state: "closed" }) }
        }),
      ),
    [t, words, first, rows],
  )

  // One stroke: where it began, what it does, and the hours as they were before it.
  const stroke = useRef<{ day: number; row: number; mode: "add" | "remove"; base: Week } | null>(null)
  /** A press already handled as a stroke must not be handled again as a click. */
  const pressed = useRef(false)

  useEffect(() => {
    const end = () => {
      stroke.current = null
    }
    window.addEventListener("pointerup", end)
    window.addEventListener("pointercancel", end)
    return () => {
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", end)
    }
  }, [])

  const cell = (row: number): Range => ({ start: first + row * STEP, end: first + (row + 1) * STEP })

  /** The stroke's rectangle, from where it began to this cell, applied to the hours as they were. */
  const paintTo = (day: number, row: number) => {
    const s = stroke.current
    if (!s) return
    const piece: Range = { start: cell(Math.min(s.row, row)).start, end: cell(Math.max(s.row, row)).end }
    const next: Week = { ...s.base }
    for (let d = Math.min(s.day, day); d <= Math.max(s.day, day); d += 1) {
      next[d] = s.mode === "add" ? addRange(s.base[d] ?? [], piece) : removeRange(s.base[d] ?? [], piece)
    }
    onChange(next)
  }

  const onPointerDown = (day: number, row: number, event: React.PointerEvent) => {
    // A finger scrolls the page; it marks hours with a tap, handled as a click.
    if (event.pointerType === "touch" || event.button !== 0) return
    event.preventDefault()
    pressed.current = true
    stroke.current = { day, row, mode: covers(week[day] ?? [], cell(row)) ? "remove" : "add", base: week }
    paintTo(day, row)
  }

  const onClick = (day: number, row: number) => {
    if (pressed.current) {
      pressed.current = false
      return
    }
    const piece = cell(row)
    const ranges = week[day] ?? []
    onChange({ ...week, [day]: covers(ranges, piece) ? removeRange(ranges, piece) : addRange(ranges, piece) })
  }

  const hours: number[] = []
  for (let minute = first; minute < last; minute += 60) hours.push(minute)

  return (
    <div className="select-none overflow-x-auto">
      <div className="grid min-w-[38rem] grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]">
        <div className="border-b" />
        {WEEKDAYS.map(({ n }) => {
          const open = hoursOpen(week[n] ?? [])
          return (
            <div key={n} className="border-b border-l px-1 py-2 text-center">
              <span className="block text-xs font-semibold uppercase leading-4 tracking-[0.04em]">{words.dayShort(n)}</span>
              <span className="block text-xs leading-4 tabular-nums text-muted-foreground">
                {open === 0 ? t("off") : t("hours", { hours: words.hours(open) })}
              </span>
            </div>
          )
        })}

        <div aria-hidden className="relative" style={{ height: rows * ROW }}>
          {hours.map((minute) => (
            <span
              key={minute}
              className="absolute right-2 text-[0.6875rem] leading-4 tabular-nums text-muted-foreground"
              style={{ top: ((minute - first) / STEP) * ROW + 3 }}
            >
              {words.clock(minute)}
            </span>
          ))}
        </div>

        {WEEKDAYS.map(({ n }, index) => {
          const ranges = week[n] ?? []
          return (
            <div key={n} role="group" aria-label={words.day(n)} className="relative border-l" style={{ height: rows * ROW }}>
              {/* The hours themselves, to the minute. They sit under the cells and take no clicks. */}
              {ranges.map((range) => {
                const from = Math.max(range.start, first)
                const to = Math.min(range.end, last)
                if (to <= from) return null
                const height = ((to - from) / STEP) * ROW
                return (
                  <div
                    key={range.start}
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 overflow-hidden bg-brand-soft shadow-[inset_3px_0_0_0_oklch(var(--brand))]"
                    style={{ top: ((from - first) / STEP) * ROW, height }}
                  >
                    {height >= 20 && (
                      <span className="block whitespace-nowrap pl-2.5 pt-[3px] text-[0.6875rem] font-semibold leading-4 tabular-nums text-brand-soft-foreground">
                        {t("range", { from: words.clock(range.start), to: words.clock(range.end) })}
                      </span>
                    )}
                  </div>
                )
              })}

              {Array.from({ length: rows }, (_, row) => {
                const piece = cell(row)
                const on = covers(ranges, piece)
                return (
                  <button
                    key={row}
                    type="button"
                    aria-pressed={on}
                    aria-label={cellNames[index][row][on ? "open" : "closed"]}
                    onPointerDown={(event) => onPointerDown(n, row, event)}
                    onPointerEnter={(event) => {
                      if (stroke.current && event.buttons === 1) paintTo(n, row)
                    }}
                    onClick={() => onClick(n, row)}
                    className={cn(
                      "relative block w-full cursor-crosshair border-t bg-transparent focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      row === 0 ? "border-t-0" : row % 2 === 0 ? "border-border" : "border-dashed border-border/60",
                      !on && "hover:bg-brand-soft/40",
                    )}
                    style={{ height: ROW }}
                  />
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
