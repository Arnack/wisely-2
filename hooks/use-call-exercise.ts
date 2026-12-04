"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { isBlank, isKind, judge, keyOf, readAnswer, readView, safeLink, studentView, unitCount, LIMITS, type Answer, type Item, type Kind, type Mark, type View } from "@/lib/exercises"

/** An exercise as the tutor's side holds it: with its answers. */
export interface RunExercise {
  id: string
  kind: Kind
  title: string
  instruction: string
  lesson: string
  passage: string
  link: string
  items: Item[]
}

/** The exercise that is on in this call, as one side sees it. */
export interface ExerciseRun {
  /** Changes with every showing, so answers to an earlier one cannot land on this one. */
  run: string
  /** "tutor": this side showed it and holds the answers. "student": this side answers it. */
  role: "tutor" | "student"
  /** Its place among the exercises being gone through: 2 of 6. */
  n: number
  of: number
  kind: Kind
  title: string
  instruction: string
  passage: string
  link: string
  view: View
  answers: (Answer | null)[]
  marks: (Mark | null)[]
  /** The right answers, once the tutor has shown them. */
  shown: Answer[] | null
  /** Tutor only: more than one message of a call can carry, so the student never got it. */
  tooLarge: boolean
  /** Tutor only: which exercise of the library this is, to give it as homework. */
  exerciseId: string | null
}

/**
 * What travels between the two sides.
 *   hello / hi  "I can do exercises." A tab opened before they existed never answers.
 *   show        the tutor puts an exercise on: what the student may see of it, never the answers.
 *   intro       the text and the link that stand above it (apart, to keep `show` small).
 *   answer      the student answered one blank, pair, sentence or word.
 *   mark        the tutor's side has judged that answer.
 *   state       everything answered and marked so far, sent again when the link reopens,
 *               because only the tutor's side remembers it.
 *   reveal      the right answers. Nothing can be answered after this.
 *   reset       start again: answers, marks and shown answers are gone.
 *   end         the exercise is off.
 * Every message is safe to receive twice.
 */
type Wire =
  | { op: "hello" }
  | { op: "hi" }
  | { op: "show"; run: string; n: number; of: number; kind: Kind; title: string; instruction: string; view: View }
  | { op: "intro"; run: string; passage: string; link: string }
  | { op: "answer"; run: string; unit: number; value: Answer }
  | { op: "mark"; run: string; unit: number; state: Mark | null }
  | { op: "state"; run: string; from: number; answers: (Answer | null)[]; marks: (Mark | null)[] }
  | { op: "reveal"; run: string; key: Answer[] }
  | { op: "reset"; run: string }
  | { op: "end" }

const TOPIC = "exercise"
/** Units per `state` message: small enough whatever was typed into them. */
const STATE_CHUNK = 24
/** What one message may weigh; the call's own limit is 14,000 characters. */
const MESSAGE_ROOM = 13_500

const newId = () => Math.random().toString(36).slice(2, 12)
const isMark = (value: unknown): value is Mark => value === "right" || value === "wrong"
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "")
const place = (value: unknown, max: number) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < max ? value : -1)

interface Link {
  /** How many times the direct link has opened. Changes on every (re)connection. */
  linkCount: number
  sendApp: (topic: string, body: unknown) => boolean
  subscribeApp: (topic: string, handler: (body: unknown) => void) => () => void
}

/**
 * Exercises in a call. One side shows an exercise and becomes its tutor: it
 * holds the answers and judges. The other side gets the exercise without its
 * answers, and a mark for each thing it answers. The right answers cross only
 * when the tutor shows them.
 *
 * Who is the tutor is decided by who shows the exercise, not by who someone
 * is: in a booked call only the expert is offered the list, and the database
 * hands that list to an expert on Pro and to nobody else.
 *
 * Nothing is saved: it lives while the tutor's tab is open. If the link drops,
 * the tutor's side sends the exercise again with everything answered so far.
 */
export function useCallExercise({ linkCount, sendApp, subscribeApp }: Link, onPeerShowed: () => void, onPeerEnded: () => void) {
  const [run, setRunState] = useState<ExerciseRun | null>(null)
  /** true: the other tab can do exercises. false: it is connected and never answered. null: not known yet. */
  const [peerCan, setPeerCan] = useState<boolean | null>(null)
  const runRef = useRef<ExerciseRun | null>(null)
  /** Tutor only: the exercise with its answers, and the ones it is being gone through with. */
  const source = useRef<{ kind: Kind; items: Item[] } | null>(null)
  const queue = useRef<{ list: RunExercise[]; at: number }>({ list: [], at: 0 })
  const dropTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const peerShowed = useRef(onPeerShowed)
  peerShowed.current = onPeerShowed
  const peerEnded = useRef(onPeerEnded)
  peerEnded.current = onPeerEnded

  const setRun = useCallback((change: (now: ExerciseRun | null) => ExerciseRun | null) => {
    runRef.current = change(runRef.current)
    setRunState(runRef.current)
  }, [])

  const send = useCallback((message: Wire) => sendApp(TOPIC, message), [sendApp])

  /** Tutor: the whole of the exercise that is on, for a student who has just (re)connected. */
  const sendRun = useCallback(() => {
    const now = runRef.current
    if (!now || now.role !== "tutor" || now.tooLarge) return
    send({ op: "show", run: now.run, n: now.n, of: now.of, kind: now.kind, title: now.title, instruction: now.instruction, view: now.view })
    if (now.passage || now.link) send({ op: "intro", run: now.run, passage: now.passage, link: now.link })
    for (let from = 0; from < now.answers.length; from += STATE_CHUNK) {
      const answers = now.answers.slice(from, from + STATE_CHUNK)
      const marks = now.marks.slice(from, from + STATE_CHUNK)
      if (answers.some((answer) => !isBlank(answer))) send({ op: "state", run: now.run, from, answers, marks })
    }
    if (now.shown) send({ op: "reveal", run: now.run, key: now.shown })
  }, [send])

  // What the other side says.
  useEffect(
    () =>
      subscribeApp(TOPIC, (body) => {
        const message = body as Wire
        if (!message || typeof message !== "object" || typeof message.op !== "string") return
        setPeerCan(true)
        const now = runRef.current

        if (message.op === "hello") {
          send({ op: "hi" })
          // The tutor's tab has started afresh. If it still has the exercise it sends it at once;
          // if nothing comes, it was reloaded and the exercise went with it.
          if (now?.role === "student") {
            if (dropTimer.current) clearTimeout(dropTimer.current)
            dropTimer.current = setTimeout(() => {
              if (runRef.current?.role !== "student") return
              setRun(() => null)
              peerEnded.current()
            }, 2500)
          }
          return
        }

        if (message.op === "show") {
          const view = readView(message.view)
          if (!view || !isKind(message.kind) || view.kind !== message.kind || typeof message.run !== "string") return
          if (dropTimer.current) clearTimeout(dropTimer.current)
          const total = unitCount(view)
          const head = {
            n: Math.max(1, place(message.n, 1000)),
            of: Math.max(1, place(message.of, 1000)),
            title: text(message.title, LIMITS.title),
            instruction: text(message.instruction, LIMITS.instruction),
          }
          // The same showing again (the link reopened): what is answered stays.
          if (now?.role === "student" && now.run === message.run) {
            setRun((old) => (old ? { ...old, ...head } : old))
            return
          }
          source.current = null
          queue.current = { list: [], at: 0 }
          setRun(() => ({
            run: message.run.slice(0, 40),
            role: "student",
            ...head,
            kind: view.kind,
            passage: "",
            link: "",
            view,
            answers: Array<Answer | null>(total).fill(null),
            marks: Array<Mark | null>(total).fill(null),
            shown: null,
            tooLarge: false,
            exerciseId: null,
          }))
          peerShowed.current()
          return
        }

        if (message.op === "end") {
          if (now?.role !== "student") return
          setRun(() => null)
          peerEnded.current()
          return
        }

        // Everything else is about one showing, and only the one that is on.
        if (!now || !("run" in message) || message.run !== now.run) return
        const total = now.answers.length

        if (now.role === "tutor") {
          if (message.op !== "answer" || now.shown) return
          const unit = place(message.unit, total)
          const value = readAnswer(message.value)
          if (unit < 0 || value === null || !source.current) return
          const mark = isBlank(value) ? null : judge(source.current, now.view, unit, value)
          setRun((old) => {
            if (!old) return old
            const answers = [...old.answers]
            const marks = [...old.marks]
            answers[unit] = value
            marks[unit] = mark
            return { ...old, answers, marks }
          })
          send({ op: "mark", run: now.run, unit, state: mark })
          return
        }

        if (message.op === "intro") {
          setRun((old) => (old ? { ...old, passage: text(message.passage, LIMITS.passage), link: safeLink(text(message.link, LIMITS.link)) ?? "" } : old))
        } else if (message.op === "mark") {
          const unit = place(message.unit, total)
          if (unit < 0) return
          setRun((old) => {
            if (!old) return old
            const marks = [...old.marks]
            marks[unit] = isMark(message.state) ? message.state : null
            return { ...old, marks }
          })
        } else if (message.op === "state" && Array.isArray(message.answers) && Array.isArray(message.marks)) {
          const from = place(message.from, total)
          if (from < 0) return
          setRun((old) => {
            if (!old) return old
            const answers = [...old.answers]
            const marks = [...old.marks]
            message.answers.slice(0, STATE_CHUNK).forEach((value, index) => {
              if (from + index >= total) return
              answers[from + index] = value === null ? null : readAnswer(value)
              marks[from + index] = isMark(message.marks[index]) ? message.marks[index] : null
            })
            return { ...old, answers, marks }
          })
        } else if (message.op === "reveal" && Array.isArray(message.key) && message.key.length === total) {
          const key = message.key.map((value) => readAnswer(value) ?? "")
          setRun((old) => (old ? { ...old, shown: key } : old))
        } else if (message.op === "reset") {
          setRun((old) => (old ? { ...old, answers: old.answers.map(() => null), marks: old.marks.map(() => null), shown: null } : old))
        }
      }),
    [subscribeApp, send, setRun],
  )

  // The link has opened (the first time, or again after a drop).
  useEffect(() => {
    if (linkCount === 0) return
    setPeerCan(null)
    send({ op: "hello" })
    sendRun()
    // A tab from before exercises existed stays silent.
    const timer = setTimeout(() => setPeerCan((answer) => answer ?? false), 3000)
    return () => clearTimeout(timer)
  }, [linkCount, send, sendRun])

  useEffect(
    () => () => {
      if (dropTimer.current) clearTimeout(dropTimer.current)
    },
    [],
  )

  const showAt = (list: RunExercise[], at: number) => {
    const exercise = list[at]
    if (!exercise) return
    const id = newId()
    const view = studentView(exercise, id)
    const total = unitCount(view)
    const message: Wire = { op: "show", run: id, n: at + 1, of: list.length, kind: exercise.kind, title: exercise.title, instruction: exercise.instruction, view }
    source.current = { kind: exercise.kind, items: exercise.items }
    queue.current = { list, at }
    setRun(() => ({
      run: id,
      role: "tutor",
      n: at + 1,
      of: list.length,
      kind: exercise.kind,
      title: exercise.title,
      instruction: exercise.instruction,
      passage: exercise.passage,
      link: safeLink(exercise.link) ?? "",
      view,
      answers: Array<Answer | null>(total).fill(null),
      marks: Array<Mark | null>(total).fill(null),
      shown: null,
      // Said to the tutor instead of being dropped without a word on the way.
      tooLarge: JSON.stringify({ t: "app", topic: TOPIC, body: message }).length > MESSAGE_ROOM,
      exerciseId: exercise.id,
    }))
    sendRun()
  }

  return {
    run,
    peerCan,
    /** Tutor: the right answers of the exercise that is on, to look at on this side only. */
    key: (): Answer[] | null => {
      const now = runRef.current
      return now?.role === "tutor" && source.current ? keyOf(source.current, now.view) : null
    },
    /** Tutor: put these exercises on, starting with the one at `at`. */
    start: (list: RunExercise[], at = 0) => showAt(list, at),
    /** Tutor: the next exercise of the ones being gone through, or the one before. */
    go: (by: -1 | 1) => {
      if (runRef.current?.role !== "tutor") return
      showAt(queue.current.list, queue.current.at + by)
    },
    /** Tutor: show the student the right answers. */
    reveal: () => {
      const now = runRef.current
      if (now?.role !== "tutor" || !source.current) return
      const key = keyOf(source.current, now.view)
      setRun((old) => (old ? { ...old, shown: key } : old))
      send({ op: "reveal", run: now.run, key })
    },
    /** Tutor: clear what was answered, on both sides. */
    reset: () => {
      const now = runRef.current
      if (now?.role !== "tutor") return
      setRun((old) => (old ? { ...old, answers: old.answers.map(() => null), marks: old.marks.map(() => null), shown: null } : old))
      send({ op: "reset", run: now.run })
    },
    /** Tutor: take the exercise off. */
    end: () => {
      if (runRef.current?.role !== "tutor") return
      source.current = null
      queue.current = { list: [], at: 0 }
      setRun(() => null)
      send({ op: "end" })
    },
    /** Student: answer one thing. The mark comes back from the tutor's side. */
    answer: (unit: number, value: Answer) => {
      const now = runRef.current
      if (now?.role !== "student" || now.shown || unit < 0 || unit >= now.answers.length) return
      setRun((old) => {
        if (!old) return old
        const answers = [...old.answers]
        const marks = [...old.marks]
        answers[unit] = value
        // Until the new answer is judged, the old mark says nothing about it.
        marks[unit] = null
        return { ...old, answers, marks }
      })
      send({ op: "answer", run: now.run, unit, value })
    },
  }
}

export type CallExerciseState = ReturnType<typeof useCallExercise>
