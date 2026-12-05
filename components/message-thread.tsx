"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, LoaderCircle, MessageCircle, SendHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import type { ButtonProps } from "@/components/ui/button"
import { refreshUnreadMessages } from "@/hooks/use-unread-messages"
import { fieldArgs } from "@/lib/expert-field"
import { dateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/**
 * Whose conversation, as the page knows it. The server works out from this
 * (and from who is signed in) what may be read: see app/api/messages.
 *   token        a booking's own link: the messages about that booking
 *   appointment  a booking the signed-in account made: the whole conversation
 *   client       one of the signed-in expert's clients; `about`: the booking a new message is about
 */
export type ThreadAccess = { token: string } | { appointment: string } | { client: string; about?: string | null }

interface Message {
  id: string
  sender: "expert" | "client"
  body: string
  at: string
  read: boolean
}

interface Thread {
  canSend: boolean
  unread: number
  messages: Message[]
}

interface Shared {
  access: ThreadAccess
  /** Which side of the conversation this person is. */
  side: "expert" | "client"
  /** The other person's first name; empty when it is not known. */
  name: string
  /** What the expert does: it picks "tutor" or "coach", "student" or "client". */
  field?: string | null
}

const query = (access: ThreadAccess) =>
  "token" in access ? `token=${access.token}` : "appointment" in access ? `appointment=${access.appointment}` : `client=${access.client}`

const POLL_MS = 8000

/** Reads one conversation and keeps it fresh while it is in view. */
function useThread(access: ThreadAccess, on: boolean) {
  const [thread, setThread] = useState<Thread | null>(null)
  const [failed, setFailed] = useState(false)
  const key = query(access)

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/messages?${key}`, { cache: "no-store" })
      if (!response.ok) throw new Error(String(response.status))
      const next = (await response.json()) as Thread
      setFailed(false)
      // Kept as it is when nothing changed, so the list does not jump while someone reads or types.
      setThread((now) => (now && JSON.stringify(now) === JSON.stringify(next) ? now : next))
    } catch {
      setFailed(true)
    }
  }, [key])

  useEffect(() => {
    if (!on) return
    void load()
    const tick = () => {
      if (document.visibilityState === "visible") void load()
    }
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener("visibilitychange", tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [on, load])

  return { thread, setThread, failed, load }
}

/**
 * A conversation and the box to write in. Used on a client's record (the
 * expert's side), in the dialog a booking card opens, and on a booking's own
 * page (the client's side).
 */
export function MessageThread({ access, side, name, field, className, onSeen }: Shared & { className?: string; onSeen?: () => void }) {
  const t = useTranslations("chat")
  const common = useTranslations("common")
  const locale = useLocale()
  const { client, pro } = fieldArgs(field)
  const { thread, setThread, failed, load } = useThread(access, true)
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState("")
  const list = useRef<HTMLDivElement>(null)
  const count = thread?.messages.length ?? 0

  // English is written the browser's own way, as on the booking cards; another language, that language's way.
  const tag = locale === "en" ? undefined : dateLocale(locale)
  const formats = useMemo(
    () => ({
      time: new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" }),
      day: new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "short" }),
      key: new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }),
      near: new Intl.RelativeTimeFormat(dateLocale(locale), { numeric: "auto" }),
    }),
    [tag, locale],
  )

  // The newest message is what one came for: the list opens at its end, and follows new ones.
  useEffect(() => {
    const box = list.current
    if (box) box.scrollTop = box.scrollHeight
  }, [count])

  // What the other side wrote is on the screen now: say so, once per batch.
  const unread = thread?.unread ?? 0
  useEffect(() => {
    if (unread === 0 || document.visibilityState !== "visible") return
    const body = "token" in access ? { token: access.token } : "appointment" in access ? { appointment: access.appointment } : { client: access.client }
    fetch("/api/messages", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(() => {
        setThread((now) => (now ? { ...now, unread: 0 } : now))
        if (side === "expert") refreshUnreadMessages()
        onSeen?.()
      })
      .catch(() => {})
    // `access` is the same conversation for the life of this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread])

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setProblem("")
    try {
      const response = await fetch("/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...access, body }),
      })
      const reply = await response.json().catch(() => null)
      if (!response.ok || !reply?.message) {
        const code = typeof reply?.error === "string" && ["invalid", "limit", "closed", "forbidden"].includes(reply.error) ? reply.error : "failed"
        // The server's own words are in English: they stay for an English reader only.
        setProblem(locale === "en" && typeof reply?.detail === "string" ? reply.detail : t(`error.${code as "invalid" | "limit" | "closed" | "forbidden" | "failed"}`))
        return
      }
      setText("")
      setThread((now) => (now ? { ...now, messages: [...now.messages, reply.message as Message] } : now))
    } catch {
      setProblem(t("error.failed"))
    } finally {
      setSending(false)
    }
  }

  const today = formats.key.format(new Date())
  const dayLabel = (at: Date) => {
    const key = formats.key.format(at)
    if (key === today) {
      const word = formats.near.format(0, "day")
      return word.charAt(0).toLocaleUpperCase(dateLocale(locale)) + word.slice(1)
    }
    return formats.day.format(at)
  }
  // "Seen" goes under the last of one's own messages that was read.
  const lastSeen = thread ? [...thread.messages].reverse().find((message) => message.sender === side && message.read)?.id : undefined

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <div ref={list} className="min-h-24 flex-1 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/30 p-3" aria-live="polite">
        {!thread ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {failed ? t("failedLoad") : t("loading")}
            {failed && (
              <Button type="button" variant="link" size="sm" className="ml-1 h-auto p-0" onClick={() => void load()}>
                {common("actions.tryAgain")}
              </Button>
            )}
          </p>
        ) : thread.messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {side === "expert" ? t("empty.expert", { client }) : name ? t("empty.client", { name }) : t("empty.clientNoName", { pro })}
          </p>
        ) : (
          thread.messages.map((message, index) => {
            const at = new Date(message.at)
            const mine = message.sender === side
            const before = thread.messages[index - 1]
            const newDay = !before || formats.key.format(new Date(before.at)) !== formats.key.format(at)
            return (
              <div key={message.id}>
                {newDay && <p className="py-2 text-center text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">{dayLabel(at)}</p>}
                <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl px-3 py-2 text-[0.9375rem] leading-6",
                      mine ? "rounded-br-md bg-brand text-brand-foreground" : "rounded-bl-md border bg-card",
                    )}
                  >
                    <p className="whitespace-pre-wrap break-words">{message.body}</p>
                    <p className={cn("mt-0.5 text-right text-[0.6875rem] leading-4 tabular-nums", mine ? "text-brand-foreground/75" : "text-muted-foreground")}>
                      {formats.time.format(at)}
                    </p>
                  </div>
                </div>
                {message.id === lastSeen && (
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[0.6875rem] leading-4 text-muted-foreground">
                    <Check className="size-3" aria-hidden />
                    {t("seen")}
                  </p>
                )}
              </div>
            )
          })
        )}
      </div>

      {thread && !thread.canSend ? (
        <p className="text-[0.8125rem] leading-5 text-muted-foreground">{side === "expert" ? t("noBooking", { client }) : t("closed")}</p>
      ) : (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          <div className="flex items-end gap-2">
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                // Enter sends, as in every messenger; with Shift it is a new line. Not while a word is being composed (Japanese, Chinese).
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void send()
                }
              }}
              rows={2}
              maxLength={2000}
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
              className="min-h-[3.25rem] resize-none"
              disabled={!thread}
            />
            <Button type="submit" size="icon" className="size-11 shrink-0" disabled={!thread || sending || text.trim() === ""} aria-label={sending ? t("sending") : t("send")}>
              {sending ? <LoaderCircle className="animate-spin" aria-hidden /> : <SendHorizontal aria-hidden />}
            </Button>
          </div>
          <p className={cn("text-[0.8125rem] leading-5", problem ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
            {problem || ("token" in access ? t("linkScope") : t("hint"))}
          </p>
        </form>
      )}
    </div>
  )
}

/**
 * The button that opens a conversation in a dialog, with the number of new
 * messages on it. `unread`: given by the page when it already knows (an
 * expert's pages count once for all their clients); left out, the button asks
 * for its own conversation's count after the page is there.
 */
export function MessageButton({
  access,
  side,
  name,
  field,
  unread: given,
  variant = "outline",
  size = "sm",
  className,
}: Shared & { unread?: number; variant?: ButtonProps["variant"]; size?: ButtonProps["size"]; className?: string }) {
  const t = useTranslations("chat")
  const [open, setOpen] = useState(false)
  const [own, setOwn] = useState(0)
  const key = query(access)

  useEffect(() => {
    if (given !== undefined) return
    let gone = false
    fetch(`/api/messages?${key}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((thread: Thread | null) => {
        if (!gone && thread) setOwn(Number(thread.unread) || 0)
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [given, key])

  const unread = open ? 0 : (given ?? own)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={variant} size={size} className={className}>
          <MessageCircle aria-hidden />
          {unread > 0 ? t("openNew", { count: unread }) : t("open")}
          {unread > 0 && <span aria-hidden className="size-2 rounded-full bg-brand" />}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{name ? t("with", { name }) : t("title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("title")}</DialogDescription>
        </DialogHeader>
        {open && <MessageThread access={access} side={side} name={name} field={field} className="min-h-0 flex-1" onSeen={() => setOwn(0)} />}
      </DialogContent>
    </Dialog>
  )
}
