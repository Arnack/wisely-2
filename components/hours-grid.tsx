"use client"

import type React from "react"
import { useEffect, useRef } from "react"
import { WEEKDAYS, minutesToTime } from "@/lib/scheduling"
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

/** 8.5 -> "8.5 h", 0 -> "Off". */
export function hoursLabel(ranges: Range[]): string {
  const minutes = ranges.reduce((sum, range) => sum + range.end - range.start, 0)
  if (minutes === 0) return "Off"
  const hours = Math.round((minutes / 60) * 100) / 100
  return `${hours} h`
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
  const first = wholeDay ? 0 : 360
  const last = wholeDay ? 1440 : 1320
  const rows = (last - first) / STEP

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
        {WEEKDAYS.map(({ n, short }) => (
          <div key={n} className="border-b border-l px-1 py-2 text-center">
            <span className="block text-xs font-semibold uppercase leading-4 tracking-[0.04em]">{short}</span>
            <span className="block text-xs leading-4 tabular-nums text-muted-foreground">{hoursLabel(week[n] ?? [])}</span>
          </div>
        ))}

        <div aria-hidden className="relative" style={{ height: rows * ROW }}>
          {hours.map((minute) => (
            <span
              key={minute}
              className="absolute right-2 text-[0.6875rem] leading-4 tabular-nums text-muted-foreground"
              style={{ top: ((minute - first) / STEP) * ROW + 3 }}
            >
              {minutesToTime(minute)}
            </span>
          ))}
        </div>

        {WEEKDAYS.map(({ n, label }) => {
          const ranges = week[n] ?? []
          return (
            <div key={n} role="group" aria-label={label} className="relative border-l" style={{ height: rows * ROW }}>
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
                        {minutesToTime(range.start)} – {minutesToTime(range.end)}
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
                    aria-label={`${label} ${minutesToTime(piece.start)}, ${on ? "open" : "closed"}`}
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
