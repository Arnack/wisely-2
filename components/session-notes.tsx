"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, LoaderCircle, RotateCcw, Send } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { EMPTY_NOTES, NOTES_LIMITS, hasNotes, listLines, readNotes, wordPair, type SessionNotes } from "@/lib/session-notes"
import { cn } from "@/lib/utils"

/** What a page showing the editor may want to know about it. */
export interface NotesStatus {
  hasText: boolean
  sent: boolean
}

interface SessionNotesEditorProps {
  appointmentId: string
  /** The client's first name, or a word for them ("your client"). */
  clientName: string
  /** The lesson, session… as this expert's pages call it. */
  meeting: string
  /** "room": on the dark side panel of a call. "page": in a dialog on the site. */
  tone?: "page" | "room"
  onStatus?: (status: NotesStatus) => void
}

const SAVE_AFTER_MS = 900

/**
 * Where an expert writes up a session for the person they met: notes, new
 * words, homework. It saves by itself a moment after the typing stops, and
 * once more when it is closed or the page goes away, so the last lines are not
 * lost. The client sees nothing until "Send" is pressed.
 */
export function SessionNotesEditor({ appointmentId, clientName, meeting, tone = "page", onStatus }: SessionNotesEditorProps) {
  const t = useTranslations("card.notesEditor")
  const common = useTranslations("common")
  const locale = useLocale()
  const [value, setValue] = useState<SessionNotes>(EMPTY_NOTES)
  const [loaded, setLoaded] = useState<"loading" | "ready" | "failed">("loading")
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">("idle")
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState("")
  const [emailed, setEmailed] = useState(false)

  // What is on screen and what the server has, for the save that runs when the editor goes away.
  const current = useRef(value)
  current.current = value
  const kept = useRef<Pick<SessionNotes, "notes" | "words" | "homework">>(EMPTY_NOTES)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusRef = useRef(onStatus)
  statusRef.current = onStatus

  const dirty = () => {
    const now = current.current
    return now.notes !== kept.current.notes || now.words !== kept.current.words || now.homework !== kept.current.homework
  }

  const load = useCallback(async () => {
    setLoaded("loading")
    const { data, error } = await createClient()
      .from("session_notes")
      .select("notes, words, homework, shared_at")
      .eq("appointment_id", appointmentId)
      .maybeSingle()
    if (error) {
      setLoaded("failed")
      return
    }
    const notes = readNotes(data) ?? EMPTY_NOTES
    kept.current = notes
    setValue(notes)
    setLoaded("ready")
  }, [appointmentId])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    statusRef.current?.({ hasText: hasNotes(value), sent: Boolean(value.sharedAt) })
  }, [value])

  const post = (body: Record<string, unknown>, lastWords = false) =>
    fetch("/api/sessions/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appointmentId, ...body }),
      // Lets the request finish after the page has gone.
      keepalive: lastWords,
    })

  // Why the server refused. Its own words (`detail`) are in English: they stay for an English reader; in
  // another language a known reason is said in that language. With no reason, the line under the fields says it was not saved.
  const refusal = (body: { error?: unknown; detail?: unknown } | null): string => {
    if (locale === "en") return typeof body?.detail === "string" ? body.detail : ""
    if (body?.error === "too-long") return t("refused.tooLong")
    if (body?.error === "empty") return t("refused.empty")
    if (body?.error === "not-confirmed") return t("refused.notConfirmed")
    return ""
  }

  const save = async (send = false) => {
    if (timer.current) clearTimeout(timer.current)
    const sent = { notes: current.current.notes, words: current.current.words, homework: current.current.homework }
    setSaving("saving")
    setProblem("")
    try {
      const response = await post({ ...sent, send })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setSaving("failed")
        setProblem(refusal(body))
        return false
      }
      kept.current = sent
      if (typeof body?.sharedAt === "string") setValue((now) => ({ ...now, sharedAt: body.sharedAt }))
      if (body?.emailed === true) setEmailed(true)
      // Typed on while it was saving: that goes in the next save.
      setSaving(dirty() ? "idle" : "saved")
      if (dirty()) timer.current = setTimeout(() => save(), SAVE_AFTER_MS)
      return true
    } catch {
      setSaving("failed")
      return false
    }
  }

  const change = (part: "notes" | "words" | "homework", text: string) => {
    setValue((now) => ({ ...now, [part]: text }))
    setSaving("idle")
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => save(), SAVE_AFTER_MS)
  }

  // Closing the panel, leaving the call, closing the tab: what is not saved yet goes now.
  useEffect(() => {
    const lastSave = () => {
      if (timer.current) clearTimeout(timer.current)
      if (!dirty()) return
      const now = current.current
      kept.current = { notes: now.notes, words: now.words, homework: now.homework }
      post({ notes: now.notes, words: now.words, homework: now.homework }, true).catch(() => {})
    }
    window.addEventListener("pagehide", lastSave)
    return () => {
      window.removeEventListener("pagehide", lastSave)
      lastSave()
    }
    // Mounted once for one session; the refs carry what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointmentId])

  const send = async () => {
    setSending(true)
    await save(true)
    setSending(false)
  }

  const room = tone === "room"
  const field = cn(
    "block w-full resize-y rounded-md border px-3 py-2 text-sm leading-6 transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 disabled:opacity-60",
    room
      ? "border-white/15 bg-room text-room-foreground placeholder:text-room-muted focus-visible:ring-room-accent"
      : "border-input bg-card focus-visible:ring-ring",
  )
  const label = cn("block text-sm font-medium", room && "text-room-foreground")
  const quiet = room ? "text-room-muted" : "text-muted-foreground"

  if (loaded === "failed") {
    return (
      <div className={cn("space-y-2 text-sm", quiet)}>
        <p>{t("failed")}</p>
        <button
          type="button"
          onClick={load}
          className={cn("inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline", room ? "text-room-accent" : "text-brand")}
        >
          <RotateCcw className="size-3.5" aria-hidden />
          {common("actions.tryAgain")}
        </button>
      </div>
    )
  }

  const ready = loaded === "ready"
  const sent = Boolean(value.sharedAt)

  // Beside a call the fields scroll and Send stays in view, however short the screen.
  return (
    <div className={cn(room ? "flex h-full min-h-0 flex-col" : "space-y-3.5")}>
      <div className={cn("space-y-3.5", room && "-mr-1.5 min-h-0 flex-1 overflow-y-auto pr-1.5")}>
      <div className="space-y-1.5">
        <label htmlFor={`notes-${appointmentId}`} className={label}>
          {t("notes.label")}
        </label>
        <textarea
          id={`notes-${appointmentId}`}
          rows={room ? 4 : 3}
          maxLength={NOTES_LIMITS.notes}
          disabled={!ready}
          value={value.notes}
          onChange={(event) => change("notes", event.target.value)}
          placeholder={ready ? t("notes.placeholder") : t("opening")}
          className={field}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`words-${appointmentId}`} className={label}>
          {t.rich("words.label", { hint: (chunks) => <span className={cn("font-normal", quiet)}>{chunks}</span> })}
        </label>
        <textarea
          id={`words-${appointmentId}`}
          rows={3}
          maxLength={NOTES_LIMITS.words}
          disabled={!ready}
          value={value.words}
          onChange={(event) => change("words", event.target.value)}
          placeholder={t("words.placeholder")}
          className={field}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`homework-${appointmentId}`} className={label}>
          {t.rich("homework.label", { hint: (chunks) => <span className={cn("font-normal", quiet)}>{chunks}</span> })}
        </label>
        <textarea
          id={`homework-${appointmentId}`}
          rows={3}
          maxLength={NOTES_LIMITS.homework}
          disabled={!ready}
          value={value.homework}
          onChange={(event) => change("homework", event.target.value)}
          placeholder={t("homework.placeholder")}
          className={field}
        />
      </div>

      </div>

      <div className={cn("space-y-2", room && "mt-3 shrink-0 border-t border-white/10 pt-3")}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p aria-live="polite" className={cn("flex min-h-5 items-center gap-1.5 text-[0.8125rem] leading-5", saving === "failed" ? (room ? "text-warning" : "text-destructive") : quiet)}>
          {saving === "saving" && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
          {saving === "saved" && <Check className="size-3.5" aria-hidden />}
          {saving === "saving" ? common("actions.saving") : saving === "saved" ? common("actions.saved") : saving === "failed" ? problem || t("notSaved") : ""}
        </p>
        {!sent && (
          <button
            type="button"
            onClick={send}
            disabled={!ready || sending || !hasNotes(value)}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50",
              room
                ? "bg-room-accent text-room-accent-foreground hover:bg-room-accent/90 focus-visible:ring-room-accent"
                : "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring",
            )}
          >
            {sending ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
            {t("send", { name: clientName })}
          </button>
        )}
      </div>

      <p className={cn("text-[0.8125rem] leading-5", quiet)}>
        {sent
          ? emailed
            ? t("sentEmailed", { name: capital(clientName), meeting })
            : t("sent", { name: capital(clientName), meeting })
          : t("draft", { name: capital(clientName), meeting })}
      </p>
      </div>
    </div>
  )
}

// The name where it opens a sentence.
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The notes as the client reads them. */
export function SessionNotesView({ notes, className }: { notes: Pick<SessionNotes, "notes" | "words" | "homework">; className?: string }) {
  const t = useTranslations("guest.notes")
  const words = listLines(notes.words).map(wordPair)
  const homework = listLines(notes.homework)
  const text = notes.notes.trim()

  return (
    <div className={cn("space-y-5", className)}>
      {text && <p className="max-w-prose whitespace-pre-line leading-7">{text}</p>}
      {words.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">{t("words")}</h3>
          <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {words.map((word, index) => (
              <div key={`${word.term}-${index}`} className="min-w-0">
                <dt className="font-medium">{word.term}</dt>
                {word.meaning && <dd className="text-sm text-muted-foreground">{word.meaning}</dd>}
              </div>
            ))}
          </dl>
        </div>
      )}
      {homework.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">{t("homework")}</h3>
          <ul className="mt-2 space-y-1.5">
            {homework.map((task, index) => (
              <li key={`${task}-${index}`} className="flex items-start gap-2.5">
                <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-brand" />
                <span className="min-w-0">{task}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
