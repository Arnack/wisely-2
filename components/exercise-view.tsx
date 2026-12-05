"use client"

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { DndContext, DragOverlay, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core"
import { Check, ExternalLink, GripVertical, X } from "lucide-react"
import { fold, isWhole, safeLink, unitOffsets, youtubeId, type Answer, type Mark, type View } from "@/lib/exercises"
import { cn } from "@/lib/utils"

/**
 * The one player of an exercise. It draws what a student may see and reports
 * what they do; it never knows the right answers and never marks anything
 * itself. Whoever holds the key (the builder's preview, the tutor's side of a
 * call, the server for homework) passes the marks back in.
 *
 * Words are moved by dragging, or by tapping a word and then the place for it,
 * which is also how it works from a keyboard.
 */
interface ExercisePlayerProps {
  view: View
  /** What has been answered, by unit: a blank, a pair, a sentence to order, a word to sort. */
  answers: readonly (Answer | null | undefined)[]
  marks: readonly (Mark | null | undefined)[]
  /** The right answers, once they are shown. Nothing can be changed after that. */
  shown?: readonly Answer[] | null
  /** May be called twice in a row (two words swapping places): keep answers with a functional update. */
  onAnswer?: (unit: number, answer: Answer) => void
  /** Looked at, not answered: the tutor's copy of what the student is doing. */
  readOnly?: boolean
  /**
   * When a typed answer counts. "pause" (the default): once the student stops
   * typing for a moment, leaves the field or presses Enter, so a word is not
   * marked letter by letter. "each": at every letter, for a page where nothing
   * is marked until a button is pressed.
   */
  typing?: "pause" | "each"
  className?: string
}

type From =
  | { from: "pool"; index: number; text: string; unit?: number }
  | { from: "slot"; unit: number; text: string }
  | { from: "seq"; unit: number; at: number; text: string }
type To = { to: "slot"; unit: number } | { to: "pool"; unit?: number } | { to: "line"; unit: number } | { to: "seq"; unit: number; at: number } | { to: "group"; name: string }

/**
 * Where a dragged word lands: on the place under the pointer. Gaps are small
 * and close together, and a word is often wider than its gap, so going by how
 * much of the word covers which gap would pick the wrong one. Only when the
 * pointer is over nothing does the word's own outline decide.
 */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length > 0 ? hits : rectIntersection(args)
}

const TONE: Record<Mark, string> = {
  right: "border-success bg-success-soft text-success-soft-foreground",
  wrong: "border-destructive bg-destructive-soft text-destructive-soft-foreground",
}

function MarkIcon({ mark, className }: { mark: Mark | null; className?: string }) {
  const t = useTranslations("exercise")
  if (!mark) return null
  const Icon = mark === "right" ? Check : X
  return (
    <>
      <Icon className={cn("size-3.5 shrink-0", mark === "right" ? "text-success" : "text-destructive", className)} aria-hidden />
      <span className="sr-only">{mark === "right" ? t("mark.right") : t("mark.wrong")}</span>
    </>
  )
}

/** Which words of a pool are already placed. By count: the same word may be there twice. */
function usedFlags(pool: readonly string[], taken: readonly string[]): boolean[] {
  const left = new Map<string, number>()
  for (const word of taken) left.set(word, (left.get(word) ?? 0) + 1)
  return pool.map((word) => {
    const count = left.get(word) ?? 0
    if (count > 0) left.set(word, count - 1)
    return count > 0
  })
}

const chipFace = "inline-flex min-h-8 max-w-full select-none items-center gap-1 rounded-md border bg-card py-1 pl-1 pr-2.5 text-left text-[0.9375rem] leading-5 shadow-xs"

function Chip({
  id,
  data,
  text,
  mark = null,
  used = false,
  locked = false,
  picked = false,
  onTap,
}: {
  id: string
  data: From
  text: string
  mark?: Mark | null
  used?: boolean
  locked?: boolean
  picked?: boolean
  onTap?: () => void
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, data, disabled: locked || used })
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      onClick={(event) => {
        // A word inside a gap: the tap is for the word, not for the gap around it.
        event.stopPropagation()
        onTap?.()
      }}
      disabled={used || (locked && !onTap)}
      aria-pressed={picked || undefined}
      aria-disabled={locked || used || undefined}
      tabIndex={locked || used ? -1 : 0}
      className={cn(
        chipFace,
        "touch-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        used && "border-dashed bg-transparent text-muted-foreground/45 shadow-none",
        !locked && !used && "cursor-grab hover:border-input active:cursor-grabbing",
        locked && "cursor-default",
        picked && "border-brand ring-2 ring-brand/40",
        isDragging && "opacity-40",
        mark && TONE[mark],
      )}
    >
      <GripVertical className={cn("size-3.5 shrink-0", used ? "text-muted-foreground/30" : "text-muted-foreground/60")} aria-hidden />
      <span className="min-w-0 break-words">{text}</span>
      <MarkIcon mark={mark} />
    </button>
  )
}

/** A place that takes one word: empty it is a button, filled it holds the word. */
function Slot({
  id,
  to,
  filled,
  hot,
  locked,
  inline,
  label,
  onTap,
  children,
}: {
  id: string
  to: To
  filled: boolean
  /** A word is picked and waiting for a place. */
  hot: boolean
  locked: boolean
  inline?: boolean
  label: string
  onTap: () => void
  children?: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data: to, disabled: locked })
  const shape = cn(
    "min-h-8 items-center justify-center rounded-md align-middle transition-colors duration-150",
    inline ? "mx-1 inline-flex min-w-[4.5rem]" : "flex min-w-0",
    !filled && "border border-dashed border-input",
    !filled && hot && "border-brand bg-brand-soft/60",
    isOver && "border-brand bg-brand-soft ring-2 ring-brand/30",
  )
  if (filled) {
    return (
      <span ref={setNodeRef} className={cn(shape, !inline && "justify-start")}>
        {children}
      </span>
    )
  }
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onTap}
      disabled={locked}
      aria-label={label}
      className={cn(shape, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !inline && "h-9 w-full", hot && "cursor-pointer")}
    />
  )
}

function Zone({ id, to, locked, onTap, className, children }: { id: string; to: To; locked: boolean; onTap?: () => void; className?: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data: to, disabled: locked })
  return (
    <div ref={setNodeRef} onClick={onTap} className={cn(className, isOver && "ring-2 ring-brand/40")}>
      {children}
    </div>
  )
}

/** A word already in a sentence being put in order: it can be dragged, and another dropped before it. */
function SeqChip({ id, data, to, text, locked, onTap }: { id: string; data: From; to: To; text: string; locked: boolean; onTap: () => void }) {
  const drag = useDraggable({ id, data, disabled: locked })
  const drop = useDroppable({ id: `on-${id}`, data: to, disabled: locked })
  return (
    <button
      ref={(node) => {
        drag.setNodeRef(node)
        drop.setNodeRef(node)
      }}
      type="button"
      {...drag.attributes}
      {...drag.listeners}
      onClick={onTap}
      aria-disabled={locked || undefined}
      tabIndex={locked ? -1 : 0}
      className={cn(
        chipFace,
        "touch-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        locked ? "cursor-default" : "cursor-grab hover:border-input active:cursor-grabbing",
        drag.isDragging && "opacity-40",
        drop.isOver && !drag.isDragging && "border-brand ring-2 ring-brand/40",
      )}
    >
      <GripVertical className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
      <span className="min-w-0 break-words">{text}</span>
    </button>
  )
}

/** How long a student may stop typing before what is there counts as their answer. */
const TYPING_PAUSE_MS = 1500

/**
 * A typed answer. It counts when the student pauses, leaves the field or
 * presses Enter (or at every letter, where the page asks for that), so that
 * a button pressed straight from the field already has what was typed.
 */
function GapInput({ answer, mark, label, each, onCommit }: { answer: string; mark: Mark | null; label: string; each: boolean; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState(answer)
  const focused = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ draft, answer, onCommit })
  latest.current = { draft, answer, onCommit }
  // Answers put back from outside (the tutor cleared them, or the page was reopened) replace what is typed.
  useEffect(() => {
    if (!focused.current) setDraft(answer)
  }, [answer])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const changed = draft.trim() !== answer.trim()
  const commit = () => {
    if (timer.current) clearTimeout(timer.current)
    const now = latest.current
    if (now.draft.trim() !== now.answer.trim()) now.onCommit(now.draft.trim())
  }
  return (
    <>
      <input
        value={draft}
        onChange={(event) => {
          const text = event.target.value
          setDraft(text)
          if (timer.current) clearTimeout(timer.current)
          if (each) {
            if (text.trim() !== answer.trim()) onCommit(text.trim())
          } else {
            timer.current = setTimeout(commit, TYPING_PAUSE_MS)
          }
        }}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false
          commit()
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commit()
          }
        }}
        size={Math.min(28, Math.max(7, draft.length + 1))}
        maxLength={60}
        aria-label={label}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        className={cn(
          "mx-1 inline-block h-8 max-w-full rounded-md border border-input bg-card px-2 align-baseline text-base leading-6 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !changed && mark && TONE[mark],
        )}
      />
      {!changed && <MarkIcon mark={mark} className="-ml-0.5 mr-1 inline align-middle" />}
    </>
  )
}

const said = (answer: Answer | null | undefined) => (Array.isArray(answer) ? answer.join(", ") : (answer ?? ""))

/** A blank that is only looked at: what the student put there, or nothing yet. */
function Static({ answer, mark, block }: { answer: Answer | null | undefined; mark: Mark | null; block?: boolean }) {
  const t = useTranslations("exercise")
  const text = said(answer)
  return (
    <span
      className={cn(
        "min-h-8 items-center gap-1 rounded-md border px-2 align-middle text-[0.9375rem] leading-5",
        block ? "flex" : "mx-1 inline-flex min-w-[4.5rem]",
        text ? "bg-card" : "border-dashed border-input",
        mark && TONE[mark],
      )}
    >
      {text ? <span className="min-w-0 break-words py-1">{text}</span> : <span className="sr-only">{t("player.notAnswered")}</span>}
      <MarkIcon mark={mark} />
    </span>
  )
}

/** A blank once the answers are shown: theirs if it was right; otherwise theirs struck out, and the right one. */
function Shown({ answer, mark, right, block }: { answer: Answer | null | undefined; mark: Mark | null; right: Answer | undefined; block?: boolean }) {
  if (mark === "right") return <Static answer={answer} mark="right" block={block} />
  const theirs = said(answer)
  return (
    <span className={cn("items-center gap-1.5 align-middle", block ? "flex flex-wrap" : "mx-1 inline-flex flex-wrap")}>
      {theirs && <s className="text-destructive-soft-foreground decoration-destructive/70">{theirs}</s>}
      <span className="inline-flex min-h-8 items-center rounded-md border border-brand/50 bg-brand-soft px-2 py-1 text-[0.9375rem] leading-5 text-brand-soft-foreground">
        {said(right)}
      </span>
    </span>
  )
}

export function ExercisePlayer({ view, answers, marks, shown = null, onAnswer, readOnly = false, typing = "pause", className }: ExercisePlayerProps) {
  const t = useTranslations("exercise")
  const dndId = useId()
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [picked, setPicked] = useState<From | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const locked = readOnly || shown !== null || !onAnswer

  const one = (unit: number) => {
    const value = answers[unit]
    return typeof value === "string" ? value : ""
  }
  const many = (unit: number) => {
    const value = answers[unit]
    return Array.isArray(value) ? value : []
  }
  /** A mark counts only for a whole answer: half a sentence is not wrong yet. */
  const markOf = (unit: number): Mark | null => (isWhole(view, unit, answers[unit]) ? (marks[unit] ?? null) : null)
  const answer = (unit: number, value: Answer) => {
    setPicked(null)
    onAnswer?.(unit, value)
  }

  const move = (from: From, to: To) => {
    if (locked) return
    if (view.kind === "bank" || view.kind === "pairs") {
      if (to.to === "slot") {
        if (from.from === "slot") {
          if (from.unit === to.unit) return
          // Two placed words change places.
          const there = one(to.unit)
          answer(to.unit, from.text)
          answer(from.unit, there)
        } else {
          answer(to.unit, from.text)
        }
      } else if (to.to === "pool" && from.from === "slot") {
        answer(from.unit, "")
      }
    } else if (view.kind === "groups") {
      if (from.from !== "pool") return
      if (to.to === "group") answer(from.index, to.name)
      else if (to.to === "pool") answer(from.index, "")
    } else if (view.kind === "order") {
      const unit = from.unit
      if (unit === undefined || ("unit" in to && to.unit !== unit)) return
      const now = many(unit)
      if (from.from === "pool") {
        if (to.to === "line") answer(unit, [...now, from.text])
        else if (to.to === "seq") answer(unit, [...now.slice(0, to.at), from.text, ...now.slice(to.at)])
      } else if (from.from === "seq") {
        const rest = now.filter((_, at) => at !== from.at)
        if (to.to === "pool") answer(unit, rest)
        else if (to.to === "line") answer(unit, [...rest, from.text])
        else if (to.to === "seq") answer(unit, [...rest.slice(0, to.at), from.text, ...rest.slice(to.at)])
      }
    }
  }

  const tapPool = (from: From & { from: "pool" }) => {
    if (locked) return
    // In a sentence the next word simply goes on the end.
    if (view.kind === "order" && from.unit !== undefined) answer(from.unit, [...many(from.unit), from.text])
    else setPicked((now) => (now?.from === "pool" && now.index === from.index && now.unit === from.unit ? null : from))
  }
  const tapSlot = (unit: number) => {
    if (locked) return
    if (picked) move(picked, { to: "slot", unit })
    else if (one(unit)) answer(unit, "")
  }

  const onDragEnd = (event: DragEndEvent) => {
    setDragged(null)
    const from = event.active.data.current as From | undefined
    const to = event.over?.data.current as To | undefined
    if (from && to) move(from, to)
  }

  const pool = (words: readonly string[], taken: readonly string[], unit?: number) => {
    const used = usedFlags(words, taken)
    return (
      <Zone id={`${dndId}-pool-${unit ?? "all"}`} to={{ to: "pool", unit }} locked={locked} className="flex flex-wrap gap-1.5 rounded-lg bg-muted/70 p-2">
        {words.map((word, index) => (
          <Chip
            key={index}
            id={`${dndId}-p-${unit ?? "all"}-${index}`}
            data={{ from: "pool", index, text: word, unit }}
            text={word}
            used={used[index]}
            locked={locked}
            picked={picked?.from === "pool" && picked.index === index && picked.unit === unit}
            onTap={() => tapPool({ from: "pool", index, text: word, unit })}
          />
        ))}
      </Zone>
    )
  }

  const slot = (unit: number, label: string, inline: boolean) => {
    if (shown) return <Shown answer={answers[unit]} mark={markOf(unit)} right={shown[unit]} block={!inline} />
    const word = one(unit)
    return (
      <Slot id={`${dndId}-s-${unit}`} to={{ to: "slot", unit }} filled={word !== ""} hot={picked !== null} locked={locked} inline={inline} label={label} onTap={() => tapSlot(unit)}>
        {word !== "" && (
          <Chip id={`${dndId}-in-${unit}`} data={{ from: "slot", unit, text: word }} text={word} mark={markOf(unit)} locked={locked} onTap={locked ? undefined : () => tapSlot(unit)} />
        )}
      </Slot>
    )
  }

  const blank = (unit: number, gap?: { options: string[]; pick: number }) => {
    const label = t("player.gap", { number: unit + 1 })
    if (shown) return <Shown answer={answers[unit]} mark={markOf(unit)} right={shown[unit]} />
    if (view.kind === "bank") return slot(unit, label, true)
    if (view.kind === "gaps") {
      return locked ? <Static answer={answers[unit]} mark={markOf(unit)} /> : <GapInput answer={one(unit)} mark={markOf(unit)} label={label} each={typing === "each"} onCommit={(text) => answer(unit, text)} />
    }
    if (!gap) return null
    if (gap.pick > 1) {
      const now = many(unit)
      const mark = markOf(unit)
      return (
        <span role="group" aria-label={t("player.gapChoose", { number: unit + 1, count: gap.pick })} className="mx-1 inline-flex flex-wrap items-center gap-1 rounded-md border border-dashed border-input px-1 py-0.5 align-middle">
          <span className="px-1 text-xs leading-4 text-muted-foreground">{t("player.choose", { count: gap.pick })}</span>
          {gap.options.map((option) => {
            const on = now.includes(option)
            return (
              <button
                key={option}
                type="button"
                aria-pressed={on}
                disabled={locked}
                // One more than asked for takes the place of the oldest.
                onClick={() => answer(unit, on ? now.filter((other) => other !== option) : [...now, option].slice(-gap.pick))}
                className={cn(
                  "min-h-7 rounded border bg-card px-2 text-[0.9375rem] leading-5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on && (mark ? TONE[mark] : "border-brand bg-brand-soft text-brand-soft-foreground"),
                )}
              >
                {option}
              </button>
            )
          })}
          <MarkIcon mark={mark} />
        </span>
      )
    }
    if (locked) return <Static answer={answers[unit]} mark={markOf(unit)} />
    const mark = markOf(unit)
    return (
      <>
        <select
          value={one(unit)}
          onChange={(event) => answer(unit, event.target.value)}
          aria-label={label}
          className={cn(
            "mx-1 inline-block h-8 max-w-full cursor-pointer rounded-md border border-input bg-card pl-2 pr-1 align-baseline text-base leading-6 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            mark && TONE[mark],
          )}
        >
          <option value="" disabled>
            …
          </option>
          {gap.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <MarkIcon mark={mark} className="-ml-0.5 mr-1 inline align-middle" />
      </>
    )
  }

  let body: ReactNode
  if (view.kind === "choice" || view.kind === "gaps" || view.kind === "bank") {
    const offsets = unitOffsets(view)
    const lines = view.items.map((item, at) => (
      <Fragment key={at}>
        {item.text.map((piece, index) => (
          <Fragment key={index}>
            {piece}
            {index < item.text.length - 1 && blank(offsets[at] + index, view.kind === "choice" ? view.items[at].gaps[index] : undefined)}
          </Fragment>
        ))}
      </Fragment>
    ))
    body = (
      <div className="space-y-3">
        {view.kind === "bank" && !shown && pool(view.bank, answers.filter((value): value is string => typeof value === "string" && value !== ""))}
        {lines.length === 1 ? (
          <p className="text-[1.0625rem] leading-10">{lines[0]}</p>
        ) : (
          <ol className="space-y-1">
            {lines.map((line, at) => (
              <li key={at} className="flex gap-2.5 text-[1.0625rem] leading-10">
                <span aria-hidden className="w-5 shrink-0 text-right text-sm leading-10 tabular-nums text-muted-foreground">
                  {at + 1}
                </span>
                <span className="min-w-0">{line}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    )
  } else if (view.kind === "pairs") {
    body = (
      <div className="space-y-3">
        {!shown && pool(view.rights, view.lefts.map((_, unit) => one(unit)).filter(Boolean))}
        <ul className="space-y-2">
          {view.lefts.map((left, unit) => (
            <li key={unit} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
              <span className="flex min-h-9 items-center rounded-md border bg-card px-3 py-1.5 text-[0.9375rem] leading-5">{left}</span>
              {slot(unit, t("player.matchFor", { item: left }), false)}
            </li>
          ))}
        </ul>
      </div>
    )
  } else if (view.kind === "order") {
    body = (
      <ol className="space-y-4">
        {view.items.map((item, unit) => {
          const placed = many(unit)
          const mark = markOf(unit)
          const long = item.parts.some((part) => part.length > 28)
          const key = shown?.[unit]
          return (
            <li key={unit} className="space-y-2">
              <Zone
                id={`${dndId}-line-${unit}`}
                to={{ to: "line", unit }}
                locked={locked}
                className={cn("flex min-h-11 gap-1.5 rounded-lg border border-dashed border-input p-1.5", long ? "flex-col items-stretch" : "flex-wrap items-center", mark && TONE[mark])}
              >
                {placed.length === 0 && (
                  <span className="px-1.5 py-1 text-sm leading-5 text-muted-foreground">{locked ? t("player.order.empty") : long ? t("player.order.hintLines") : t("player.order.hintWords")}</span>
                )}
                {placed.map((word, at) => (
                  <SeqChip
                    key={`${at}-${word}`}
                    id={`${dndId}-q-${unit}-${at}`}
                    data={{ from: "seq", unit, at, text: word }}
                    to={{ to: "seq", unit, at }}
                    text={word}
                    locked={locked}
                    onTap={() => !locked && answer(unit, placed.filter((_, other) => other !== at))}
                  />
                ))}
                <MarkIcon mark={mark} className="ml-1" />
              </Zone>
              {!shown && pool(item.parts, placed, unit)}
              {shown && mark !== "right" && Array.isArray(key) && (
                <p className="text-[0.9375rem] leading-6">
                  <span className="text-muted-foreground">{t("player.order.answer")} </span>
                  {long ? (
                    <span className="mt-1 block space-y-1">
                      {key.map((part, at) => (
                        <span key={at} className="block">
                          {at + 1}. {part}
                        </span>
                      ))}
                    </span>
                  ) : (
                    key.join(" ")
                  )}
                </p>
              )}
            </li>
          )
        })}
      </ol>
    )
  } else {
    const placedCount = view.pool.filter((_, index) => one(index) !== "").length
    body = (
      <div className="space-y-3">
        {!shown && (
          <Zone id={`${dndId}-pool-all`} to={{ to: "pool" }} locked={locked} className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-lg bg-muted/70 p-2">
            {view.pool.map(
              (word, index) =>
                one(index) === "" && (
                  <Chip
                    key={index}
                    id={`${dndId}-p-all-${index}`}
                    data={{ from: "pool", index, text: word }}
                    text={word}
                    locked={locked}
                    picked={picked?.from === "pool" && picked.index === index}
                    onTap={() => tapPool({ from: "pool", index, text: word })}
                  />
                ),
            )}
            {placedCount === view.pool.length && <span className="px-1.5 text-sm leading-5 text-muted-foreground">{t("player.groups.allSorted")}</span>}
          </Zone>
        )}
        <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", view.names.length === 3 && "lg:grid-cols-3", view.names.length >= 4 && "lg:grid-cols-4")}>
          {view.names.map((name, column) => (
            <Zone
              key={column}
              id={`${dndId}-g-${column}`}
              to={{ to: "group", name }}
              locked={locked}
              onTap={picked ? () => move(picked, { to: "group", name }) : undefined}
              className={cn("min-h-28 rounded-lg border bg-card p-2.5 transition-colors duration-150", picked && "cursor-pointer border-brand/60")}
            >
              <p className="type-overline">{name}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {view.pool.map((word, index) => {
                  const theirs = one(index)
                  const here = shown ? fold(said(shown[index])) === fold(name) : theirs !== "" && fold(theirs) === fold(name)
                  if (!here) return null
                  // With the answers shown, each word stands in its own group: green if that is where it was put.
                  const mark: Mark | null = shown ? (theirs === "" ? null : fold(theirs) === fold(name) ? "right" : "wrong") : markOf(index)
                  return (
                    <Chip
                      key={index}
                      id={`${dndId}-p-all-${index}`}
                      data={{ from: "pool", index, text: word }}
                      text={word}
                      mark={mark}
                      locked={locked}
                      onTap={locked ? undefined : () => answer(index, "")}
                    />
                  )
                })}
              </div>
              {picked && !locked && (
                <button
                  type="button"
                  className="mt-2 rounded text-[0.8125rem] font-medium leading-5 text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("player.groups.putHere", { word: picked.text })}
                </button>
              )}
            </Zone>
          ))}
        </div>
      </div>
    )
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={underPointer}
      onDragStart={(event) => {
        setPicked(null)
        setDragged((event.active.data.current as From | undefined)?.text ?? null)
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragged(null)}
      accessibility={{ screenReaderInstructions: { draggable: t("player.dragInstructions") } }}
    >
      <div className={className}>{body}</div>
      <DragOverlay dropAnimation={null}>
        {dragged !== null && (
          <span className={cn(chipFace, "cursor-grabbing border-brand shadow-md")}>
            <GripVertical className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
            <span className="min-w-0 break-words">{dragged}</span>
          </span>
        )}
      </DragOverlay>
    </DndContext>
  )
}

/** How an exercise stands, as a bar: green for right, red for wrong, the rest still to do. */
export function ExerciseProgress({ total, right, wrong, className }: { total: number; right: number; wrong: number; className?: string }) {
  const t = useTranslations("exercise")
  const share = (count: number) => `${(count / Math.max(1, total)) * 100}%`
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div
        role="img"
        aria-label={wrong > 0 ? t("progress.labelWithWrong", { right, total, wrong }) : t("progress.label", { right, total })}
        className="flex h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/10"
      >
        <span className="bg-success transition-[width] duration-300 ease-out" style={{ width: share(right) }} />
        <span className="bg-destructive transition-[width] duration-300 ease-out" style={{ width: share(wrong) }} />
      </div>
      <span aria-hidden className="shrink-0 text-xs leading-4 tabular-nums text-muted-foreground">
        {right}/{total}
      </span>
    </div>
  )
}

/** What stands above an exercise: a text to read, and a video or a recording to follow. */
export function ExerciseIntro({ passage, link, className }: { passage: string; link: string; className?: string }) {
  const t = useTranslations("exercise")
  const text = passage.trim()
  const safe = safeLink(link)
  const video = youtubeId(link)
  if (!text && !safe) return null

  let sound = false
  try {
    sound = safe !== null && /\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(new URL(safe).pathname)
  } catch {
    sound = false
  }

  return (
    <div className={cn("space-y-3", className)}>
      {video ? (
        <div className="aspect-video w-full max-w-xl overflow-hidden rounded-lg border bg-muted">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${video}`}
            title={t("intro.videoTitle")}
            loading="lazy"
            allow="encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            className="size-full"
          />
        </div>
      ) : sound && safe ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio controls preload="none" src={safe} className="w-full max-w-xl" />
      ) : (
        safe && (
          <a
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-full items-center gap-1.5 text-[0.9375rem] font-medium leading-6 text-brand underline-offset-4 hover:underline"
          >
            <ExternalLink className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{safe.replace(/^https:\/\//, "")}</span>
          </a>
        )
      )}
      {text && <p className="max-h-64 max-w-prose overflow-y-auto whitespace-pre-line rounded-lg bg-muted/60 px-3.5 py-3 text-[0.9375rem] leading-7">{text}</p>}
    </div>
  )
}
