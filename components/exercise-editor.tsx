"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowDownUp, ChevronDown, Columns3, LoaderCircle, Link2, ListChecks, MousePointerClick, PenLine, RotateCcw, Sparkles } from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ExerciseIntro, ExercisePlayer, ExerciseProgress } from "@/components/exercise-view"
import { KINDS, LIMITS, isWhole, judge, keyOf, parse, safeLink, studentView, tally, type Answer, type Item, type Kind, type Mark, type View } from "@/lib/exercises"
import { cn } from "@/lib/utils"

export interface ExerciseDraft {
  id: string | null
  kind: Kind
  title: string
  instruction: string
  lesson: string
  source: string
  sequence: boolean
  passage: string
  link: string
}

const KIND_ICONS: Record<Kind, LucideIcon> = {
  choice: ListChecks,
  gaps: PenLine,
  bank: MousePointerClick,
  pairs: Link2,
  order: ArrowDownUp,
  groups: Columns3,
}

const kindOf = (kind: Kind) => KINDS.find((entry) => entry.value === kind) ?? KINDS[0]

export const NEW_EXERCISE: ExerciseDraft = {
  id: null,
  kind: "choice",
  title: "",
  instruction: kindOf("choice").instruction,
  lesson: "",
  source: "",
  sequence: false,
  passage: "",
  link: "",
}

/** The preview as a student would have it: answered here, marked here, nothing saved. */
function Preview({ kind, items, view, mode }: { kind: Kind; items: Item[]; view: View; mode: "student" | "answers" }) {
  const [answers, setAnswers] = useState<(Answer | null)[]>([])
  const marks: (Mark | null)[] = answers.map((answer, unit) => (isWhole(view, unit, answer) ? judge({ kind, items }, view, unit, answer as Answer) : null))
  const key = useMemo(() => keyOf({ kind, items }, view), [kind, items, view])
  const state = tally(view, answers, marks)
  const touched = answers.some((answer) => answer != null && answer.length > 0)

  return (
    <div className="space-y-4">
      {mode === "student" && (
        <div className="flex items-center gap-3">
          <ExerciseProgress {...state} className="min-w-0 flex-1" />
          <button
            type="button"
            onClick={() => setAnswers([])}
            disabled={!touched}
            className="inline-flex items-center gap-1.5 rounded text-[0.8125rem] font-medium leading-5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Start again
          </button>
        </div>
      )}
      <ExercisePlayer
        view={view}
        answers={mode === "answers" ? [] : answers}
        marks={mode === "answers" ? [] : marks}
        shown={mode === "answers" ? key : null}
        onAnswer={(unit, value) =>
          setAnswers((now) => {
            const next = [...now]
            next[unit] = value
            return next
          })
        }
      />
    </div>
  )
}

const DRAFT_LEVELS = ["Any level", "A1", "A2", "B1", "B2", "C1", "C2"] as const
const DRAFT_COUNTS = [4, 6, 8, 10] as const

interface DraftAnswer {
  title: string
  instruction: string
  source: string
}

/**
 * Asks for a first draft from the AI. The tutor says what it is about; what
 * comes back fills the text box, to be read and changed like anything typed.
 */
function DraftDialog({
  open,
  onOpenChange,
  kind,
  sequence,
  replaces,
  left,
  onDraft,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  kind: Kind
  sequence: boolean
  /** There is text in the box already, and a draft takes its place. */
  replaces: boolean
  left: number | null
  onDraft: (draft: DraftAnswer, left: number | null) => void
}) {
  const [topic, setTopic] = useState("")
  const [level, setLevel] = useState<string>("Any level")
  const [language, setLanguage] = useState("English")
  const [count, setCount] = useState<number>(6)
  const [material, setMaterial] = useState("")
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState("")
  const name = kindOf(kind).name
  const ready = topic.trim() !== "" && language.trim() !== "" && !pending && left !== 0

  const ask = async () => {
    if (!ready) return
    setPending(true)
    setProblem("")
    try {
      const response = await fetch("/api/exercises/draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, sequence, topic: topic.trim(), level, language: language.trim(), count, text: material.trim() }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.draft) {
        setProblem(typeof body?.detail === "string" ? body.detail : "No draft came back this time. Try again in a moment.")
        return
      }
      onDraft(body.draft as DraftAnswer, typeof body.left === "number" ? body.left : null)
    } catch {
      setProblem("No draft came back this time. Try again in a moment.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Draft with AI</DialogTitle>
          <DialogDescription>
            A first draft of a “{name}” exercise, to read and change before you save it.
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="draft-topic">What is it about?</Label>
            <Input
              id="draft-topic"
              value={topic}
              maxLength={160}
              autoFocus
              placeholder="Past simple or present perfect"
              onChange={(event) => setTopic(event.target.value)}
            />
          </div>
          <div className={cn("grid gap-3", kind === "groups" ? "grid-cols-2" : "grid-cols-3")}>
            <div className="space-y-1.5">
              <Label htmlFor="draft-level">Level</Label>
              <Select value={level} onValueChange={setLevel}>
                <SelectTrigger id="draft-level">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DRAFT_LEVELS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="draft-language">Language</Label>
              <Input id="draft-language" value={language} maxLength={40} onChange={(event) => setLanguage(event.target.value)} />
            </div>
            {kind !== "groups" && (
              <div className="space-y-1.5">
                <Label htmlFor="draft-count">{kind === "bank" ? "Gaps" : kind === "pairs" ? "Pairs" : "Lines"}</Label>
                <Select value={String(count)} onValueChange={(value) => setCount(Number(value))}>
                  <SelectTrigger id="draft-count">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DRAFT_COUNTS.map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="draft-text">
              A text to build it on <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id="draft-text" value={material} rows={3} maxLength={3000} onChange={(event) => setMaterial(event.target.value)} />
          </div>

          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            This goes to DeepSeek, the AI service that writes the draft: the topic, the level, and the text if you paste one. Nothing about you or
            your students. So leave names out of what you paste.
          </p>
          {replaces && <p className="text-[0.8125rem] leading-5 text-warning-soft-foreground">The draft takes the place of the text you have written.</p>}
          <p role="alert" className={cn("text-[0.8125rem] leading-5 text-destructive", !problem && "hidden")}>
            {problem}
          </p>

          <DialogFooter className="items-center gap-3 sm:justify-between">
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">
              {left === null ? "100 drafts a month" : left === 0 ? "This month's drafts are used. There are more on the 1st." : `${left} of 100 left this month`}
            </p>
            <Button type="submit" variant="pen" disabled={!ready}>
              {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
              {pending ? "Writing…" : "Write a draft"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Where an exercise is written. On the left, plain lines in a small notation;
 * on the right, the exercise as the student will have it, drawn as one types.
 * What cannot be read is said line by line, and nothing with a problem is saved.
 */
export function ExerciseEditor({
  initial,
  lessons,
  drafts,
}: {
  initial: ExerciseDraft
  lessons: string[]
  /** AI drafts: whether this site has them, and how many of the month's are left (null: none used yet, or unknown). */
  drafts: { on: boolean; left: number | null }
}) {
  const [draft, setDraft] = useState(initial)
  const [drafting, setDrafting] = useState(false)
  const [draftsLeft, setDraftsLeft] = useState(drafts.left)
  const [more, setMore] = useState(initial.passage !== "" || initial.link !== "")
  const [mode, setMode] = useState<"student" | "answers">("student")
  const [pane, setPane] = useState<"write" | "preview">("write")
  const [pending, setPending] = useState(false)
  const [tried, setTried] = useState(false)
  const router = useRouter()
  const { toast } = useToast()

  const kind = kindOf(draft.kind)
  const set = (change: Partial<ExerciseDraft>) => setDraft((now) => ({ ...now, ...change }))

  const parsed = useMemo(() => parse(draft.kind, draft.source, { sequence: draft.sequence }), [draft.kind, draft.source, draft.sequence])
  const view = useMemo(() => (parsed.items.length > 0 ? studentView({ kind: draft.kind, items: parsed.items }, "preview") : null), [draft.kind, parsed.items])
  // A new preview for a new exercise: answers given to the old one mean nothing.
  const previewKey = useMemo(() => JSON.stringify(parsed.items), [parsed.items])

  const empty = draft.source.trim() === ""
  const problems = empty ? [] : parsed.problems
  const linkBad = draft.link.trim() !== "" && safeLink(draft.link) === null
  const titleBad = draft.title.trim() === ""
  const canSave = !empty && parsed.problems.length === 0 && !linkBad && !titleBad

  const changeKind = (next: Kind) => {
    // The instruction follows the kind until the tutor has written their own.
    const own = draft.instruction.trim() !== "" && draft.instruction !== kind.instruction
    set({ kind: next, instruction: own ? draft.instruction : kindOf(next).instruction, sequence: next === "order" ? draft.sequence : false })
  }

  const save = async () => {
    setTried(true)
    if (!canSave || pending) return
    setPending(true)
    const { error } = await createClient().rpc("exercise_save", {
      p_id: draft.id,
      p_kind: draft.kind,
      p_title: draft.title.trim(),
      p_instruction: draft.instruction.trim(),
      p_lesson: draft.lesson.trim(),
      p_source: draft.source,
      p_sequence: draft.sequence,
      p_passage: draft.passage.trim(),
      p_link: safeLink(draft.link) ?? "",
      p_items: parsed.items,
    })
    if (error) {
      setPending(false)
      const title =
        error.code === "PRO01"
          ? "Exercises are part of Pro"
          : error.code === "54000"
            ? "Your library is full"
            : error.code === "22023"
              ? "This exercise can't be saved as it is"
              : "Couldn't save the exercise"
      const description =
        error.code === "PRO01"
          ? "Your plan has changed. Nothing was saved."
          : error.code === "54000"
            ? "Two hundred exercises is the most. Remove one you no longer use."
            : error.code === "22023"
              ? error.message
              : "Nothing changed. Try again in a moment."
      toast({ title, description, variant: "destructive" })
      return
    }
    router.push("/expert/exercises")
    router.refresh()
  }

  const field = "space-y-1.5"
  const fine = "text-[0.8125rem] leading-5 text-muted-foreground"

  return (
    <div className="space-y-5">
      {/* Stays in reach under the site's own header, however long the exercise gets. */}
      <div className="sticky top-14 z-30 -my-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 bg-background/95 py-2 backdrop-blur md:top-16">
        <div className="min-w-0">
          <Link
            href="/expert/exercises"
            className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Exercises
          </Link>
          <h1 className="type-h2 mt-1">{draft.id ? "Change an exercise" : "New exercise"}</h1>
        </div>
        <div className="flex items-center gap-3">
          {tried && !canSave && (
            <p role="alert" className="max-w-[16rem] text-right text-[0.8125rem] leading-5 text-destructive">
              {titleBad ? "Give it a title." : empty ? "Write the exercise first." : linkBad ? "The link has to start with https://." : "Put right what is marked below."}
            </p>
          )}
          {drafts.on && (
            <Button variant="outline" onClick={() => setDrafting(true)}>
              <Sparkles aria-hidden />
              Draft with AI
            </Button>
          )}
          <Button variant="pen" onClick={save} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden />}
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>

      {drafts.on && (
        <DraftDialog
          open={drafting}
          onOpenChange={setDrafting}
          kind={draft.kind}
          sequence={draft.sequence}
          replaces={!empty}
          left={draftsLeft}
          onDraft={(answer, left) => {
            // A title the tutor has already given stays theirs.
            set({ source: answer.source, instruction: answer.instruction || draft.instruction, title: draft.title.trim() ? draft.title : answer.title })
            setDraftsLeft(left)
            setDrafting(false)
            setTried(false)
            toast({ title: "A draft is in the builder", description: "Read it through and change what you like. Nothing is saved until you save." })
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className={field}>
          <Label htmlFor="exercise-title">Title</Label>
          <Input
            id="exercise-title"
            value={draft.title}
            maxLength={LIMITS.title}
            placeholder="Past simple or present perfect"
            aria-invalid={tried && titleBad}
            onChange={(event) => set({ title: event.target.value })}
          />
        </div>
        <div className={field}>
          <Label htmlFor="exercise-lesson">
            Lesson <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id="exercise-lesson"
            value={draft.lesson}
            maxLength={LIMITS.lesson}
            list="exercise-lessons"
            placeholder="Unit 3"
            onChange={(event) => set({ lesson: event.target.value })}
          />
          <datalist id="exercise-lessons">
            {lessons.map((lesson) => (
              <option key={lesson} value={lesson} />
            ))}
          </datalist>
        </div>
      </div>

      <div role="radiogroup" aria-label="Kind of exercise" className="grid grid-cols-3 gap-2 lg:grid-cols-6">
        {KINDS.map((entry) => {
          const Icon = KIND_ICONS[entry.value]
          const active = entry.value === draft.kind
          return (
            <button
              key={entry.value}
              type="button"
              role="radio"
              aria-checked={active}
              title={entry.hint}
              onClick={() => changeKind(entry.value)}
              className={cn(
                "flex h-10 items-center justify-center gap-2 rounded-lg border px-2 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:justify-start sm:px-3 sm:text-sm",
                active ? "border-brand bg-brand-soft text-brand-soft-foreground" : "bg-card text-muted-foreground hover:border-input hover:text-foreground",
              )}
            >
              <Icon className="size-4 shrink-0 max-sm:hidden" aria-hidden />
              <span className="truncate">{entry.name}</span>
            </button>
          )
        })}
      </div>

      {/* On a phone: one of the two at a time. */}
      <div role="tablist" aria-label="Write or preview" className="inline-flex rounded-lg bg-muted p-0.5 lg:hidden">
        {(["write", "preview"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={pane === name}
            onClick={() => setPane(name)}
            className={cn(
              "h-8 rounded-md px-4 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              pane === name ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
            )}
          >
            {name === "write" ? "Write" : "Preview"}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <section aria-label="Write" className={cn("min-w-0 space-y-4", pane !== "write" && "max-lg:hidden")}>
          <div className={field}>
            <Label htmlFor="exercise-source">{kind.hint}</Label>
            <Textarea
              id="exercise-source"
              value={draft.source}
              rows={draft.kind === "bank" ? 7 : 6}
              maxLength={LIMITS.source}
              placeholder={kind.example}
              spellCheck={false}
              aria-describedby="exercise-how exercise-problems"
              aria-invalid={problems.length > 0}
              onChange={(event) => set({ source: event.target.value })}
              className="min-h-36 resize-y font-mono text-[0.875rem] leading-6"
            />
            <p id="exercise-how" className={fine}>
              {kind.how}{" "}
              {empty && (
                <button
                  type="button"
                  onClick={() => set({ source: kind.example })}
                  className="font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Start from an example
                </button>
              )}
            </p>
            {draft.kind === "order" && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.sequence}
                  onChange={(event) => set({ sequence: event.target.checked })}
                  className="size-4 rounded border-input accent-[oklch(var(--brand))]"
                />
                The lines are one text: shuffle the lines, not the words
              </label>
            )}
            <ul id="exercise-problems" aria-live="polite" className="space-y-1">
              {problems.map((problem, index) => (
                <li key={index} className="text-[0.8125rem] leading-5 text-destructive">
                  {problem.line > 0 && <span className="font-medium">Line {problem.line}: </span>}
                  {problem.text}
                </li>
              ))}
            </ul>
          </div>

          <div className={field}>
            <Label htmlFor="exercise-instruction">What the student is asked to do</Label>
            <Input
              id="exercise-instruction"
              value={draft.instruction}
              maxLength={LIMITS.instruction}
              placeholder={kind.instruction}
              onChange={(event) => set({ instruction: event.target.value })}
            />
          </div>

          <div>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className={cn("size-4 transition-transform duration-150", more && "rotate-180")} aria-hidden />
              A text, a video or a recording above the exercise
            </button>
            {more && (
              <div className="mt-3 space-y-4">
                <div className={field}>
                  <Label htmlFor="exercise-passage">Text to read</Label>
                  <Textarea
                    id="exercise-passage"
                    value={draft.passage}
                    rows={4}
                    maxLength={LIMITS.passage}
                    onChange={(event) => set({ passage: event.target.value })}
                  />
                </div>
                <div className={field}>
                  <Label htmlFor="exercise-link">Link to a video or a recording</Label>
                  <Input
                    id="exercise-link"
                    value={draft.link}
                    maxLength={LIMITS.link}
                    inputMode="url"
                    placeholder="https://youtu.be/…"
                    aria-invalid={linkBad}
                    aria-describedby="exercise-link-help"
                    onChange={(event) => set({ link: event.target.value })}
                  />
                  <p id="exercise-link-help" className={cn(fine, linkBad && "text-destructive")}>
                    {linkBad ? "The link has to start with https://." : "A YouTube link plays on the page. An mp3 link gets a player. Anything else opens in a new tab."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        <section aria-label="Preview" className={cn("min-w-0", pane !== "preview" && "max-lg:hidden")}>
          <div className="rounded-xl border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="type-overline">Preview</p>
                <h2 className="type-h3 mt-1 break-words">{draft.title.trim() || "Untitled"}</h2>
              </div>
              <div role="group" aria-label="What the preview shows" className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
                {(["student", "answers"] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={mode === name}
                    onClick={() => setMode(name)}
                    className={cn(
                      "h-8 rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mode === name ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
                    )}
                  >
                    {name === "student" ? "As a student" : "With answers"}
                  </button>
                ))}
              </div>
            </div>
            {draft.instruction.trim() && <p className="mt-1 text-[0.9375rem] leading-6 text-muted-foreground">{draft.instruction.trim()}</p>}

            <div className="mt-4 space-y-4">
              <ExerciseIntro passage={draft.passage} link={linkBad ? "" : draft.link} />
              {view ? (
                <Preview key={previewKey} kind={draft.kind} items={parsed.items} view={view} mode={mode} />
              ) : (
                <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                  {empty ? "Your exercise appears here as you write it." : "Nothing to show yet: see what is marked under the text."}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
