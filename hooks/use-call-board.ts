"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/** The sheet both people draw on, in its own units. Every screen scales it to fit. */
export const BOARD_WIDTH = 1600
export const BOARD_HEIGHT = 1000

export type BoardItem =
  | {
      id: string
      kind: "pen"
      /** Drawn on this side. Undo takes back only one's own. */
      mine: boolean
      color: string
      size: number
      /** A highlighter: wide and see-through. */
      soft: boolean
      /** x0, y0, x1, y1, … in sheet units. */
      pts: number[]
    }
  | { id: string; kind: "text"; mine: boolean; color: string; x: number; y: number; text: string }

/**
 * What travels between the two sides.
 *   hello / hi  "I have a board." A tab opened before the board existed never answers.
 *   open        "I have put the board on my screen": the other side shows it too.
 *   pen         points of a line, from index `at`. Sent while drawing, and again in
 *               full whenever the link opens, so the same message twice changes nothing.
 *   text        a typed line. Sent again with the same id, it replaces itself.
 *   erase       these are gone. Remembered, so a late `pen` cannot bring one back.
 *   clear       everything is gone.
 */
type Wire =
  | { op: "hello" }
  | { op: "hi" }
  | { op: "open" }
  | { op: "pen"; id: string; color: string; size: number; soft: boolean; at: number; pts: number[] }
  | { op: "text"; id: string; color: string; x: number; y: number; text: string }
  | { op: "erase"; ids: string[] }
  | { op: "clear" }

const TOPIC = "board"
/** Numbers per `pen` message: 150 points, about 1.5 KB. */
const CHUNK = 300
const MAX_ITEMS = 2000
const MAX_TEXT = 200

const newId = () => Math.random().toString(36).slice(2, 12)

const isColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
const coordinate = (value: unknown, max: number) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0)

interface Link {
  /** How many times the direct link has opened. Changes on every (re)connection. */
  linkCount: number
  sendApp: (topic: string, body: unknown) => boolean
  subscribeApp: (topic: string, handler: (body: unknown) => void) => () => void
}

/**
 * The whiteboard of a call: what is on it, and keeping the two sides the same.
 *
 * It lives for as long as the room is open, whether or not the board is on
 * screen, so nothing drawn by the other person is missed while one looks at
 * the video. It is not saved anywhere: leaving the call ends it.
 *
 * Messages are dropped while nobody is connected, so the whole board is sent
 * again each time the link opens. Every message is safe to receive twice.
 */
export function useCallBoard({ linkCount, sendApp, subscribeApp }: Link, onPeerOpened: () => void) {
  const [items, setItems] = useState<BoardItem[]>([])
  /** true: the other tab has a board. false: it is connected and never answered. null: not known yet. */
  const [peerHasBoard, setPeerHasBoard] = useState<boolean | null>(null)
  const itemsRef = useRef<BoardItem[]>([])
  const gone = useRef(new Set<string>())
  const peerOpened = useRef(onPeerOpened)
  peerOpened.current = onPeerOpened

  const update = useCallback((change: (list: BoardItem[]) => BoardItem[]) => {
    itemsRef.current = change(itemsRef.current)
    setItems(itemsRef.current)
  }, [])

  const send = useCallback((message: Wire) => sendApp(TOPIC, message), [sendApp])

  const sendItem = useCallback(
    (item: BoardItem) => {
      if (item.kind === "text") {
        send({ op: "text", id: item.id, color: item.color, x: item.x, y: item.y, text: item.text })
        return
      }
      for (let at = 0; at < item.pts.length; at += CHUNK) {
        send({ op: "pen", id: item.id, color: item.color, size: item.size, soft: item.soft, at, pts: item.pts.slice(at, at + CHUNK) })
      }
    },
    [send],
  )

  // What the other side says.
  useEffect(
    () =>
      subscribeApp(TOPIC, (body) => {
        const message = body as Wire
        if (!message || typeof message !== "object" || typeof message.op !== "string") return
        setPeerHasBoard(true)

        if (message.op === "hello") {
          send({ op: "hi" })
        } else if (message.op === "open") {
          peerOpened.current()
        } else if (message.op === "clear") {
          itemsRef.current.forEach((item) => gone.current.add(item.id))
          update(() => [])
        } else if (message.op === "erase" && Array.isArray(message.ids)) {
          const ids = new Set(message.ids.filter((id): id is string => typeof id === "string"))
          ids.forEach((id) => gone.current.add(id))
          update((list) => list.filter((item) => !ids.has(item.id)))
        } else if (message.op === "text" && typeof message.id === "string" && isColor(message.color) && typeof message.text === "string") {
          const { id } = message
          if (gone.current.has(id)) return
          const item: BoardItem = {
            id,
            kind: "text",
            mine: false,
            color: message.color,
            x: coordinate(message.x, BOARD_WIDTH),
            y: coordinate(message.y, BOARD_HEIGHT),
            text: message.text.slice(0, MAX_TEXT),
          }
          update((list) => (list.some((other) => other.id === id) ? list.map((other) => (other.id === id ? { ...item, mine: other.mine } : other)) : [...list, item].slice(-MAX_ITEMS)))
        } else if (message.op === "pen" && typeof message.id === "string" && isColor(message.color) && Array.isArray(message.pts)) {
          const { id } = message
          if (gone.current.has(id)) return
          const pts = message.pts.slice(0, CHUNK).map((value, index) => coordinate(value, index % 2 === 0 ? BOARD_WIDTH : BOARD_HEIGHT))
          const at = typeof message.at === "number" && message.at >= 0 ? Math.floor(message.at) : 0
          update((list) => {
            const known = list.find((item) => item.id === id)
            if (!known) {
              const size = typeof message.size === "number" ? Math.max(1, Math.min(60, message.size)) : 4
              return [...list, { id, kind: "pen" as const, mine: false, color: message.color, size, soft: message.soft === true, pts }].slice(-MAX_ITEMS)
            }
            if (known.kind !== "pen") return list
            // The same points again (a resend) land where they were; new ones go on the end.
            const next = at <= known.pts.length ? known.pts.slice(0, at).concat(pts) : known.pts.concat(pts)
            return next.length >= known.pts.length ? list.map((item) => (item === known ? { ...known, pts: next } : item)) : list
          })
        }
      }),
    [subscribeApp, send, update],
  )

  // The link has opened (the first time, or again after a drop): say hello and send everything.
  useEffect(() => {
    if (linkCount === 0) return
    setPeerHasBoard(null)
    send({ op: "hello" })
    itemsRef.current.forEach(sendItem)
    // Only the newest are sent: a message has a size limit, and the oldest have long arrived.
    const erased = [...gone.current].slice(-400)
    if (erased.length) send({ op: "erase", ids: erased })
    // A tab from before the board existed stays silent.
    const timer = setTimeout(() => setPeerHasBoard((answer) => answer ?? false), 3000)
    return () => clearTimeout(timer)
  }, [linkCount, send, sendItem])

  return {
    items,
    peerHasBoard,
    /** Tells the other side the board is on this screen, so theirs shows it too. */
    announce: () => send({ op: "open" }),
    /** A new line's id. Its points go out while it is drawn, with `penPoints`. */
    newId,
    /** Points of a line still being drawn: sent to the other side, not yet kept here. */
    penPoints: (id: string, color: string, size: number, soft: boolean, at: number, pts: number[]) => {
      send({ op: "pen", id, color, size, soft, at, pts })
    },
    /** The line is finished: keep it. Its points have gone out already. */
    addPen: (id: string, color: string, size: number, soft: boolean, pts: number[]) => {
      update((list) => [...list, { id, kind: "pen" as const, mine: true, color, size, soft, pts }].slice(-MAX_ITEMS))
    },
    addText: (color: string, x: number, y: number, text: string) => {
      const item: BoardItem = { id: newId(), kind: "text", mine: true, color, x, y, text: text.slice(0, MAX_TEXT) }
      update((list) => [...list, item].slice(-MAX_ITEMS))
      sendItem(item)
    },
    erase: (ids: string[]) => {
      if (ids.length === 0) return
      const wanted = new Set(ids)
      wanted.forEach((id) => gone.current.add(id))
      update((list) => list.filter((item) => !wanted.has(item.id)))
      send({ op: "erase", ids })
    },
    /** Takes back the last thing drawn or typed on this side. */
    undo: () => {
      const last = [...itemsRef.current].reverse().find((item) => item.mine)
      if (!last) return
      gone.current.add(last.id)
      update((list) => list.filter((item) => item.id !== last.id))
      send({ op: "erase", ids: [last.id] })
    },
    clear: () => {
      itemsRef.current.forEach((item) => gone.current.add(item.id))
      update(() => [])
      send({ op: "clear" })
    },
  }
}

export type CallBoardState = ReturnType<typeof useCallBoard>
