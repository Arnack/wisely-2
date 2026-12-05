"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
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
  const t = useTranslations("builder")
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
            {t("editor.preview.startAgain")}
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
/** How many drafts a month holds, to say it; the database keeps the count. */
const DRAFTS_A_MONTH = 100

/** The message for each answer the drafting route gives when no draft comes back. */
function draftErrorKey(code: unknown) {
  switch (code) {
    case "not-configured":
      return "draft.error.notConfigured"
    case "topic":
      return "draft.error.topic"
    case "pro":
      return "draft.error.pro"
    case "limit-month":
      return "draft.error.limitMonth"
    case "limit-pace":
      return "draft.error.limitPace"
    case "no-draft":
      return "draft.error.noDraft"
    default:
      return "draft.error.failed"
  }
}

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
  const t = useTranslations("builder")
  const locale = useLocale()
  const [topic, setTopic] = useState("")
  const [level, setLevel] = useState<string>("Any level")
  const [language, setLanguage] = useState("English")
  const [count, setCount] = useState<number>(6)
  const [material, setMaterial] = useState("")
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState("")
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
        // What the server says is in English; in another language it is said from its code.
        setProblem(locale === "en" ? (typeof body?.detail === "string" ? body.detail : t("draft.error.failed")) : t(draftErrorKey(body?.error), { total: DRAFTS_A_MONTH }))
        return
      }
      onDraft(body.draft as DraftAnswer, typeof body.left === "number" ? body.left : null)
    } catch {
      setProblem(t("draft.error.failed"))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("draft.title")}</DialogTitle>
          <DialogDescription>{t("draft.description", { kind: t(`kind.${kind}.name`) })}</DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void ask()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="draft-topic">{t("draft.topic.label")}</Label>
            <Input
              id="draft-topic"
              value={topic}
              maxLength={160}
              autoFocus
              placeholder={t("draft.topic.placeholder")}
              onChange={(event) => setTopic(event.target.value)}
            />
          </div>
          <div className={cn("grid gap-3", kind === "groups" ? "grid-cols-2" : "grid-cols-3")}>
            <div className="space-y-1.5">
              <Label htmlFor="draft-level">{t("draft.level.label")}</Label>
              <Select value={level} onValueChange={setLevel}>
                <SelectTrigger id="draft-level">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DRAFT_LEVELS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value === "Any level" ? t("draft.level.any") : value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="draft-language">{t("draft.language.label")}</Label>
              <Input id="draft-language" value={language} maxLength={40} onChange={(event) => setLanguage(event.target.value)} />
            </div>
            {kind !== "groups" && (
              <div className="space-y-1.5">
                <Label htmlFor="draft-count">{kind === "bank" ? t("draft.count.gaps") : kind === "pairs" ? t("draft.count.pairs") : t("draft.count.lines")}</Label>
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
            <Label htmlFor="draft-text">{t.rich("draft.material.label", { hint: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}</Label>
            <Textarea id="draft-text" value={material} rows={3} maxLength={3000} onChange={(event) => setMaterial(event.target.value)} />
          </div>

          <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("draft.privacy")}</p>
          {replaces && <p className="text-[0.8125rem] leading-5 text-warning-soft-foreground">{t("draft.replaces")}</p>}
          <p role="alert" className={cn("text-[0.8125rem] leading-5 text-destructive", !problem && "hidden")}>
            {problem}
          </p>

          <DialogFooter className="items-center gap-3 sm:justify-between">
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">
              {left === null ? t("draft.left.unknown", { total: DRAFTS_A_MONTH }) : left === 0 ? t("draft.left.none") : t("draft.left.some", { left, total: DRAFTS_A_MONTH })}
            </p>
            <Button type="submit" variant="pen" disabled={!ready}>
              {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
              {pending ? t("draft.writing") : t("draft.submit")}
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
  const t = useTranslations("builder")
  // A new exercise starts with the instruction we suggest for its kind, in the tutor's language: their students read it.
  const [draft, setDraft] = useState<ExerciseDraft>(() =>
    initial.id === null ? { ...initial, instruction: t(`kind.${initial.kind}.instruction`) } : initial,
  )
  const [drafting, setDrafting] = useState(false)
  const [draftsLeft, setDraftsLeft] = useState(drafts.left)
  const [more, setMore] = useState(initial.passage !== "" || initial.link !== "")
  const [mode, setMode] = useState<"student" | "answers">("student")
  const [pane, setPane] = useState<"write" | "preview">("write")
  const [pending, setPending] = useState(false)
  const [tried, setTried] = useState(false)
  const router = useRouter()
  const { toast } = useToast()
  const tc = useTranslations("common")
  const locale = useLocale()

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
    // The instruction follows the kind until the tutor has written their own. The one we suggest is in the
    // tutor's language (their students read it); an exercise begun in English may still hold the English one.
    const suggested = [kind.instruction, t(`kind.${draft.kind}.instruction`)]
    const own = draft.instruction.trim() !== "" && !suggested.includes(draft.instruction)
    set({ kind: next, instruction: own ? draft.instruction : t(`kind.${next}.instruction`), sequence: next === "order" ? draft.sequence : false })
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
          ? t("editor.save.pro.title")
          : error.code === "54000"
            ? t("editor.save.full.title")
            : error.code === "22023"
              ? t("editor.save.refused.title")
              : t("editor.save.failed.title")
      const description =
        error.code === "PRO01"
          ? t("editor.save.pro.text")
          : error.code === "54000"
            ? t("editor.save.full.text")
            : error.code === "22023"
              ? // What the database says is in English; in another language one general line says it.
                locale === "en"
                ? error.message
                : t("editor.save.refused.text")
              : t("editor.save.failed.text")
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
            {t("editor.back")}
          </Link>
          <h1 className="type-h2 mt-1">{draft.id ? t("editor.heading.change") : t("editor.heading.new")}</h1>
        </div>
        <div className="flex items-center gap-3">
          {tried && !canSave && (
            <p role="alert" className="max-w-[16rem] text-right text-[0.8125rem] leading-5 text-destructive">
              {titleBad ? t("editor.notReady.title") : empty ? t("editor.notReady.empty") : linkBad ? t("editor.more.linkBad") : t("editor.notReady.problems")}
            </p>
          )}
          {drafts.on && (
            <Button variant="outline" onClick={() => setDrafting(true)}>
              <Sparkles aria-hidden />
              {t("editor.draftWithAi")}
            </Button>
          )}
          <Button variant="pen" onClick={save} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden />}
            {pending ? tc("actions.saving") : tc("actions.save")}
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
            toast({ title: t("editor.drafted.title"), description: t("editor.drafted.text") })
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className={field}>
          <Label htmlFor="exercise-title">{t("editor.title.label")}</Label>
          <Input
            id="exercise-title"
            value={draft.title}
            maxLength={LIMITS.title}
            placeholder={t("editor.title.placeholder")}
            aria-invalid={tried && titleBad}
            onChange={(event) => set({ title: event.target.value })}
          />
        </div>
        <div className={field}>
          <Label htmlFor="exercise-lesson">{t.rich("editor.lesson.label", { hint: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}</Label>
          <Input
            id="exercise-lesson"
            value={draft.lesson}
            maxLength={LIMITS.lesson}
            list="exercise-lessons"
            placeholder={t("editor.lesson.placeholder")}
            onChange={(event) => set({ lesson: event.target.value })}
          />
          <datalist id="exercise-lessons">
            {lessons.map((lesson) => (
              <option key={lesson} value={lesson} />
            ))}
          </datalist>
        </div>
      </div>

      <div role="radiogroup" aria-label={t("editor.kindLabel")} className="grid grid-cols-3 gap-2 lg:grid-cols-6">
        {KINDS.map((entry) => {
          const Icon = KIND_ICONS[entry.value]
          const active = entry.value === draft.kind
          return (
            <button
              key={entry.value}
              type="button"
              role="radio"
              aria-checked={active}
              title={t(`kind.${entry.value}.hint`)}
              onClick={() => changeKind(entry.value)}
              className={cn(
                "flex h-10 items-center justify-center gap-2 rounded-lg border px-2 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:justify-start sm:px-3 sm:text-sm",
                active ? "border-brand bg-brand-soft text-brand-soft-foreground" : "bg-card text-muted-foreground hover:border-input hover:text-foreground",
              )}
            >
              <Icon className="size-4 shrink-0 max-sm:hidden" aria-hidden />
              <span className="truncate">{t(`kind.${entry.value}.name`)}</span>
            </button>
          )
        })}
      </div>

      {/* On a phone: one of the two at a time. */}
      <div role="tablist" aria-label={t("editor.pane.label")} className="inline-flex rounded-lg bg-muted p-0.5 lg:hidden">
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
            {t(`editor.pane.${name}`)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <section aria-label={t("editor.pane.write")} className={cn("min-w-0 space-y-4", pane !== "write" && "max-lg:hidden")}>
          <div className={field}>
            <Label htmlFor="exercise-source">{t(`kind.${draft.kind}.hint`)}</Label>
            <Textarea
              id="exercise-source"
              value={draft.source}
              rows={draft.kind === "bank" ? 7 : 6}
              maxLength={LIMITS.source}
              placeholder={t(`kind.${draft.kind}.example`)}
              spellCheck={false}
              aria-describedby="exercise-how exercise-problems"
              aria-invalid={problems.length > 0}
              onChange={(event) => set({ source: event.target.value })}
              className="min-h-36 resize-y font-mono text-[0.875rem] leading-6"
            />
            <p id="exercise-how" className={fine}>
              {t(`kind.${draft.kind}.how`)}{" "}
              {empty && (
                <button
                  type="button"
                  onClick={() => set({ source: t(`kind.${draft.kind}.example`) })}
                  className="font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("editor.source.startFromExample")}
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
                {t("editor.source.sequence")}
              </label>
            )}
            <ul id="exercise-problems" aria-live="polite" className="space-y-1">
              {problems.map((problem, index) => {
                // Said from its code, so that it reads in the page's language; in English it is the parser's own sentence.
                const text = t(`problem.${problem.code}`, problem.values)
                return (
                  <li key={index} className="text-[0.8125rem] leading-5 text-destructive">
                    {problem.line > 0
                      ? t.rich("editor.source.problemAtLine", {
                          line: String(problem.line),
                          problem: text,
                          b: (chunks) => <span className="font-medium">{chunks}</span>,
                        })
                      : text}
                  </li>
                )
              })}
            </ul>
          </div>

          <div className={field}>
            <Label htmlFor="exercise-instruction">{t("editor.instruction.label")}</Label>
            <Input
              id="exercise-instruction"
              value={draft.instruction}
              maxLength={LIMITS.instruction}
              placeholder={t(`kind.${draft.kind}.instruction`)}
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
              {t("editor.more.toggle")}
            </button>
            {more && (
              <div className="mt-3 space-y-4">
                <div className={field}>
                  <Label htmlFor="exercise-passage">{t("editor.more.passage")}</Label>
                  <Textarea
                    id="exercise-passage"
                    value={draft.passage}
                    rows={4}
                    maxLength={LIMITS.passage}
                    onChange={(event) => set({ passage: event.target.value })}
                  />
                </div>
                <div className={field}>
                  <Label htmlFor="exercise-link">{t("editor.more.link")}</Label>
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
                    {linkBad ? t("editor.more.linkBad") : t("editor.more.linkHelp")}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        <section aria-label={t("editor.pane.preview")} className={cn("min-w-0", pane !== "preview" && "max-lg:hidden")}>
          <div className="rounded-xl border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="type-overline">{t("editor.pane.preview")}</p>
                <h2 className="type-h3 mt-1 break-words">{draft.title.trim() || t("editor.preview.untitled")}</h2>
              </div>
              <div role="group" aria-label={t("editor.preview.modeLabel")} className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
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
                    {t(`editor.preview.mode.${name}`)}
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
                  {empty ? t("editor.preview.empty") : t("editor.preview.nothing")}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
