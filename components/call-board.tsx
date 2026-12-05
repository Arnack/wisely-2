"use client"

import type React from "react"
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Eraser, Highlighter, Pencil, Trash2, Type, Undo2 } from "lucide-react"
import { BOARD_HEIGHT, BOARD_WIDTH, type BoardItem, type CallBoardState } from "@/hooks/use-call-board"
import { cn } from "@/lib/utils"

/**
 * Ink is content, not theme: a red line must be the same red on both screens,
 * whatever theme each person uses. So these are fixed, like the sheet itself.
 * `key` is the colour's name among the messages (board: colors.*).
 */
const COLORS = [
  { key: "black", value: "#1f1b16" },
  { key: "green", value: "#1f7a63" },
  { key: "red", value: "#c8372d" },
  { key: "amber", value: "#c9820f" },
] as const
const PAPER = "#fbfaf6"

type Tool = "pen" | "marker" | "text" | "eraser"

/** Each tool's name is a message (board: tools.*). */
const TOOLS: { value: Tool; icon: typeof Pencil }[] = [
  { value: "pen", icon: Pencil },
  { value: "marker", icon: Highlighter },
  { value: "text", icon: Type },
  { value: "eraser", icon: Eraser },
]

const PEN_SIZE = 5
const MARKER_SIZE = 30
const TEXT_SIZE = 40
/** A new point is kept once the pointer has moved this far, in sheet units. */
const STEP = 3
/** How often points go to the other side while a line is being drawn. */
const SEND_EVERY_MS = 60

/** A line through the points, rounded at the corners. */
function pathOf(pts: number[]): string {
  if (pts.length < 2) return ""
  // A tap: a line too short to see, which round ends turn into a dot.
  if (pts.length === 2) return `M${pts[0]} ${pts[1]}l0.01 0`
  let d = `M${pts[0]} ${pts[1]}`
  for (let i = 2; i < pts.length - 2; i += 2) {
    d += `Q${pts[i]} ${pts[i + 1]} ${(pts[i] + pts[i + 2]) / 2} ${(pts[i + 1] + pts[i + 3]) / 2}`
  }
  return `${d}L${pts[pts.length - 2]} ${pts[pts.length - 1]}`
}

function distanceToSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length))
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
}

/** Is the eraser, at this point, on the item? */
function touches(item: BoardItem, x: number, y: number): boolean {
  if (item.kind === "text") {
    return x >= item.x - 12 && x <= item.x + item.text.length * TEXT_SIZE * 0.6 + 12 && y >= item.y - TEXT_SIZE - 6 && y <= item.y + 16
  }
  const reach = item.size / 2 + 14
  const { pts } = item
  if (pts.length === 2) return Math.hypot(pts[0] - x, pts[1] - y) <= reach
  for (let i = 0; i + 3 < pts.length; i += 2) {
    if (distanceToSegment(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= reach) return true
  }
  return false
}

interface CallBoardProps {
  board: CallBoardState
  /** The two are connected right now. */
  connected: boolean
  /** The other person's first name, when known. */
  peerName: string
  className?: string
}

/**
 * The whiteboard on the stage of a call: one sheet both people draw and type
 * on. What is on it comes from `useCallBoard`; this draws it and turns the
 * pointer into lines.
 *
 * The line under the pointer is drawn straight onto the page, not through
 * React, so drawing stays smooth however much is on the sheet.
 */
export function CallBoard({ board, connected, peerName, className }: CallBoardProps) {
  const t = useTranslations("board")
  const [tool, setTool] = useState<Tool>("pen")
  const [color, setColor] = useState<string>(COLORS[0].value)
  const [confirmClear, setConfirmClear] = useState(false)
  const [typing, setTyping] = useState<{ x: number; y: number; left: number; top: number; size: number } | null>(null)
  const [draft, setDraft] = useState("")

  const frame = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const livePath = useRef<SVGPathElement>(null)
  const live = useRef<{ id: string; color: string; size: number; soft: boolean; pts: number[]; sent: number; sentAt: number } | null>(null)
  const erasing = useRef(false)
  const itemsRef = useRef(board.items)
  itemsRef.current = board.items

  // The finished line is now drawn from the list: take the one under the pointer away.
  useEffect(() => {
    if (!live.current) livePath.current?.setAttribute("d", "")
  }, [board.items])

  /** Where on the sheet a pointer is. */
  const toSheet = (event: { clientX: number; clientY: number }): [number, number] | null => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return null
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return [Math.max(0, Math.min(BOARD_WIDTH, Math.round(point.x))), Math.max(0, Math.min(BOARD_HEIGHT, Math.round(point.y)))]
  }

  const sendLive = (force: boolean) => {
    const line = live.current
    if (!line || line.pts.length === line.sent) return
    const now = performance.now()
    if (!force && now - line.sentAt < SEND_EVERY_MS) return
    for (let at = line.sent; at < line.pts.length; at += 300) {
      board.penPoints(line.id, line.color, line.size, line.soft, at, line.pts.slice(at, at + 300))
    }
    line.sent = line.pts.length
    line.sentAt = now
  }

  const eraseAt = (x: number, y: number) => {
    const hit = itemsRef.current.filter((item) => touches(item, x, y)).map((item) => item.id)
    if (hit.length) board.erase(hit)
  }

  const commitText = () => {
    const text = draft.trim()
    if (typing && text) board.addText(color, typing.x, typing.y, text)
    setTyping(null)
    setDraft("")
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return
    const at = toSheet(event)
    if (!at) return
    setConfirmClear(false)
    // A line being typed is kept before anything else is done on the sheet.
    if (typing) commitText()

    if (tool === "text") {
      const matrix = svg.current!.getScreenCTM()!
      const box = frame.current!.getBoundingClientRect()
      const size = TEXT_SIZE * matrix.a
      setTyping({ x: at[0], y: at[1], left: event.clientX - box.left, top: event.clientY - box.top - size * 0.85, size })
      setDraft("")
      event.preventDefault()
      return
    }

    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Without capture the line simply ends at the edge of the sheet.
    }

    if (tool === "eraser") {
      erasing.current = true
      eraseAt(at[0], at[1])
      return
    }

    const soft = tool === "marker"
    live.current = { id: board.newId(), color, size: soft ? MARKER_SIZE : PEN_SIZE, soft, pts: [at[0], at[1]], sent: 0, sentAt: 0 }
    const path = livePath.current
    if (path) {
      path.setAttribute("stroke", color)
      path.setAttribute("stroke-width", String(live.current.size))
      path.setAttribute("opacity", soft ? "0.35" : "1")
      path.setAttribute("d", pathOf(live.current.pts))
    }
    sendLive(true)
  }

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!erasing.current && !live.current) return
    const at = toSheet(event)
    if (!at) return
    if (erasing.current) {
      eraseAt(at[0], at[1])
      return
    }
    const line = live.current!
    const { pts } = line
    if (Math.hypot(at[0] - pts[pts.length - 2], at[1] - pts[pts.length - 1]) < STEP) return
    pts.push(at[0], at[1])
    livePath.current?.setAttribute("d", pathOf(pts))
    sendLive(false)
  }

  const onPointerEnd = () => {
    erasing.current = false
    const line = live.current
    if (!line) return
    sendLive(true)
    live.current = null
    board.addPen(line.id, line.color, line.size, line.soft, line.pts)
  }

  const note =
    board.peerHasBoard === false
      ? peerName
        ? t("note.peerOld", { name: peerName })
        : t("note.peerOldNoName")
      : !connected
        ? peerName
          ? t("note.alone", { name: peerName })
          : t("note.aloneNoName")
        : t("note.notSaved")

  const button = (on: boolean) =>
    cn(
      "flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent [&_svg]:size-[1.125rem] [@media(pointer:coarse)]:size-10",
      on ? "bg-room-accent text-room-accent-foreground" : "text-room-foreground hover:bg-white/15",
    )

  const divider = "mx-1 h-6 w-px shrink-0 bg-white/15 sm:mx-0 sm:my-1 sm:h-px sm:w-6"

  return (
    <div ref={frame} className={cn("relative", className)}>
      <svg
        ref={svg}
        role="img"
        aria-label={t("label")}
        viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}
        className={cn("size-full touch-none select-none", tool === "text" ? "cursor-text" : tool === "eraser" ? "cursor-cell" : "cursor-crosshair")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <rect width={BOARD_WIDTH} height={BOARD_HEIGHT} rx={14} fill={PAPER} />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {board.items.map((item) =>
            item.kind === "pen" ? (
              <path key={item.id} d={pathOf(item.pts)} stroke={item.color} strokeWidth={item.size} opacity={item.soft ? 0.35 : 1} />
            ) : (
              <text key={item.id} x={item.x} y={item.y} fill={item.color} stroke="none" fontSize={TEXT_SIZE} fontWeight={500} style={{ fontFamily: "inherit" }}>
                {item.text}
              </text>
            ),
          )}
          {/* The line being drawn. */}
          <path ref={livePath} d="" />
        </g>
      </svg>

      {typing && (
        <input
          autoFocus
          value={draft}
          maxLength={200}
          aria-label={t("textLabel")}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitText()
            if (event.key === "Escape") {
              setTyping(null)
              setDraft("")
            }
          }}
          className="absolute z-10 min-w-24 rounded-sm bg-transparent font-medium outline-none ring-2 ring-room-accent/70"
          style={{ left: typing.left, top: typing.top, fontSize: typing.size, lineHeight: 1.2, color, width: `${Math.max(6, draft.length + 2)}ch`, maxWidth: `calc(100% - ${typing.left}px)` }}
        />
      )}

      {/* Along the top on a phone; down the left margin on a wide screen, clear of the sheet. */}
      <div className="absolute left-2 top-2 z-10 max-w-[calc(100%-1rem)]">
        <div
          role="toolbar"
          aria-label={t("toolsLabel")}
          aria-orientation="vertical"
          className="flex flex-wrap items-center gap-0.5 rounded-xl bg-room/90 p-1 shadow-lg ring-1 ring-white/10 backdrop-blur sm:flex-col sm:flex-nowrap"
        >
          {TOOLS.map(({ value, icon: Icon }) => (
            <button key={value} type="button" aria-label={t(`tools.${value}`)} title={t(`tools.${value}`)} aria-pressed={tool === value} onClick={() => setTool(value)} className={button(tool === value)}>
              <Icon aria-hidden />
            </button>
          ))}
          <span aria-hidden className={divider} />
          {COLORS.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-label={t(`colors.${item.key}`)}
              title={t(`colors.${item.key}`)}
              aria-pressed={color === item.value}
              onClick={() => {
                setColor(item.value)
                if (tool === "eraser") setTool("pen")
              }}
              className={button(false)}
            >
              <span
                aria-hidden
                className={cn("block size-5 rounded-full ring-1 ring-white/40", color === item.value && "outline outline-2 outline-offset-2 outline-room-accent")}
                style={{ backgroundColor: item.value }}
              />
            </button>
          ))}
          <span aria-hidden className={divider} />
          <button type="button" aria-label={t("undo.label")} title={t("undo.title")} onClick={board.undo} disabled={!board.items.some((item) => item.mine)} className={cn(button(false), "disabled:opacity-40")}>
            <Undo2 aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t("clear.label")}
            title={t("clear.label")}
            aria-expanded={confirmClear}
            onClick={() => setConfirmClear(!confirmClear)}
            disabled={board.items.length === 0}
            className={cn(button(confirmClear), "disabled:opacity-40")}
          >
            <Trash2 aria-hidden />
          </button>
        </div>

        {/* Clearing takes the other person's work too, so it is asked first. */}
        {confirmClear && (
          <div
            role="alertdialog"
            aria-label={t("clear.label")}
            className="absolute left-0 top-full z-20 mt-1 flex items-center gap-1 whitespace-nowrap rounded-xl bg-room/95 p-1.5 pl-3 shadow-lg ring-1 ring-white/10 backdrop-blur sm:bottom-0 sm:left-full sm:top-auto sm:ml-1 sm:mt-0"
          >
            <span className="mr-1.5 text-[0.8125rem] text-room-foreground">{t("clear.question")}</span>
            <button
              type="button"
              onClick={() => {
                board.clear()
                setConfirmClear(false)
              }}
              className="h-9 rounded-lg bg-room-foreground px-3 text-[0.8125rem] font-medium text-room transition-colors hover:bg-room-foreground/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
            >
              {t("clear.confirm")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="h-9 rounded-lg px-3 text-[0.8125rem] font-medium text-room-foreground transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
            >
              {t("clear.keep")}
            </button>
          </div>
        )}
      </div>

      <p
        role={board.peerHasBoard === false ? "alert" : undefined}
        className={cn(
          // On a phone the two video tiles sit along the bottom edge, so the note goes above them.
          "pointer-events-none absolute bottom-[4.75rem] left-2 z-10 max-w-[calc(100%-1rem)] rounded-md px-2.5 py-1 text-[0.8125rem] leading-5 backdrop-blur sm:bottom-2 sm:max-w-[calc(100%-12rem)]",
          board.peerHasBoard === false ? "bg-warning text-warning-foreground" : "bg-room/80 text-room-muted",
        )}
      >
        {note}
      </p>
    </div>
  )
}
