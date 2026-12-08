"use client"

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { CalendarPlus, Check, CircleX, Clock, CreditCard, LoaderCircle, UserPlus } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { JoinCallButton, useCallWindow } from "@/components/join-call-button"
import { MessageButton } from "@/components/message-thread"
import { LocalTime } from "@/components/local-time"
import { SessionNotesView } from "@/components/session-notes"
import { MoveBooking } from "@/components/move-booking"
import { ShareLink } from "@/components/share-link"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldArgs } from "@/lib/expert-field"
import { firstName, initials } from "@/lib/format"
import { callPlaceText, durationText } from "@/lib/i18n-format"
import { FREE_CANCEL_HOURS, formatCents } from "@/lib/payouts"
import { hasNotes, type SessionNotes } from "@/lib/session-notes"
import { cn } from "@/lib/utils"

/** What the page about one booking shows to whoever holds its link. Nothing here is private to the expert. */
export interface GuestBookingData {
  id: string
  token: string
  status: "pending" | "approved" | "declined" | "completed" | "cancelled"
  paymentStatus: "none" | "awaiting" | "authorized" | "captured" | "released" | "refunded"
  title: string
  scheduledAt: string
  endsAt: string
  durationMinutes: number
  priceCents: number
  serviceFeeCents: number
  refundedCents: number | null
  directPriceCents: number | null
  cancelledBy: "client" | "expert" | "system" | null
  autoConfirm: boolean
  externalCallUrl: string | null
  contactNote: string
  payNote: string
  expert: { name: string; handle: string; field: string; avatarUrl: string | null }
  clientName: string
  /** The Stripe page of a payment that was started and not finished, while it is still open. */
  payUrl: string | null
  googleUrl: string
  /**
   * Whose account the booking is on, as seen by whoever is looking:
   * none (a guest's, and nobody is signed in), can-claim (a guest's, and someone is),
   * mine, other, or expert (the expert is looking at their own client's link).
   */
  account: "none" | "can-claim" | "mine" | "other" | "expert"
  /** When it was last moved to another time, from where, and by whom. */
  moved: { from: string; by: "client" | "expert" } | null
  /** The package this lesson is one of, if it is. */
  package: {
    /** The secret part of the package's link; null for anyone it is not shown to. */
    token: string | null
    /** awaiting: the first lesson's card is only held; active: charged; released: never charged (the hold was dropped). */
    state: "awaiting" | "active" | "released"
    lessons: number
    /** Which of its lessons this is; 0 when it does not use one. */
    number: number
    left: number
    priceCents: number
    serviceFeeCents: number
    /** A cancelled lesson: used (cancelled late), or back in the package. Null when not known. */
    counted: boolean | null
  } | null
}

type Tone = "good" | "wait" | "off"

/** The `error` codes /api/bookings/guest answers with when it refuses. */
const REFUSALS = ["forbidden", "invalid", "payment-unavailable", "not-now", "changed", "hold-lost", "failed"]

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  )
}

export function GuestBooking({
  booking,
  emails,
  notes = null,
  exercises = null,
}: {
  booking: GuestBookingData
  emails: boolean
  notes?: SessionNotes | null
  /** Exercises the expert gave to do afterwards: how many, and how many are finished. */
  exercises?: { total: number; done: number } | null
}) {
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("guest")
  const common = useTranslations("common")
  const locale = useLocale()
  const [pending, setPending] = useState<"cancel" | "claim" | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const callState = useCallWindow(booking.scheduledAt, booking.durationMinutes)

  const field = fieldArgs(booking.expert.field)
  const { meeting } = field
  const tutor = booking.expert.name || common("pro.your", field)
  const ownFirst = firstName(booking.expert.name)
  const first = ownFirst || common("pro.your", field)
  // The same, where it opens a sentence.
  const firstCapital = ownFirst ? capitalise(ownFirst) : common("pro.yourCapital", field)
  const clientFirst = firstName(booking.clientName)
  const page = `/${booking.expert.handle}`
  const over = callState === "over"
  const unpaid = booking.status === "pending" && booking.paymentStatus === "awaiting"
  const live = (booking.status === "pending" || booking.status === "approved") && !over
  const canCancel = live && booking.account !== "other" && booking.account !== "expert"
  const pack = booking.package
  // A lesson of a package that has been paid for: no money moves for it, it goes back to the package or is used.
  const fromPackage = pack !== null && booking.paymentStatus === "captured"

  // ---- where things stand, in one line ----
  let tone: Tone = "wait"
  let heading = ""
  let line = ""
  if (booking.status === "approved") {
    tone = "good"
    heading = over ? t("status.tookPlace", { meeting }) : t("status.booked")
    line = over
      ? t("status.bookAgainAnytime", { name: first })
      : clientFirst
        ? t("status.seeYou", { name: clientFirst })
        : t("status.seeYouNoName")
  } else if (booking.status === "completed") {
    tone = "good"
    heading = t("status.tookPlace", { meeting })
    line = t("status.bookAgainAnytime", { name: first })
  } else if (unpaid) {
    heading = booking.payUrl ? t("status.payLeft") : t("status.payUnfinished")
    line = booking.payUrl ? t("status.payLeftText") : t("status.payUnfinishedText")
    if (!booking.payUrl) tone = "off"
  } else if (booking.status === "pending") {
    heading = t("status.waiting", { name: first })
    line =
      booking.paymentStatus === "authorized"
        ? emails
          ? t("status.waitingHeldEmail")
          : t("status.waitingHeldPage")
        : emails
          ? t("status.waitingEmail")
          : t("status.waitingPage")
  } else if (booking.status === "declined") {
    tone = "off"
    heading = t("status.declined", { name: firstCapital })
    line = fromPackage
      ? t("package.wentBack", { meeting })
      : booking.paymentStatus === "released"
        ? t("status.holdDropped")
        : t("status.nothingCharged")
  } else {
    tone = "off"
    heading =
      booking.cancelledBy === "expert"
        ? t("status.cancelledByPro", { name: firstCapital, meeting })
        : booking.cancelledBy === "system"
          ? t("status.ranOut")
          : t("status.cancelled")
    line = fromPackage
      ? pack.counted === false
        ? t("package.wentBack", { meeting })
        : pack.counted === true
          ? t("package.used", { meeting, hours: FREE_CANCEL_HOURS })
          : ""
      : booking.paymentStatus === "refunded" && booking.refundedCents
        ? t("status.refundOnWay", { amount: formatCents(booking.refundedCents) })
        : booking.paymentStatus === "released"
          ? t("status.nothingCharged")
          : booking.paymentStatus === "captured"
            ? t("status.paymentStays", { hours: FREE_CANCEL_HOURS })
            : ""
  }

  const Icon = tone === "good" ? Check : tone === "off" ? CircleX : booking.payUrl ? CreditCard : Clock

  // ---- what cancelling does to the money, said before it is done ----
  const hoursLeft = (new Date(booking.scheduledAt).getTime() - Date.now()) / 3_600_000
  // In good time, or the expert moved it last: the client cancels as if early.
  const inTime = hoursLeft >= FREE_CANCEL_HOURS || booking.moved?.by === "expert"
  // The client moves it themselves up to the same point; later, they write to the expert.
  const canMove = canCancel && !unpaid
  const cancelEffect = fromPackage
    ? booking.status === "pending" || inTime
      ? t("package.cancelBack", { meeting })
      : t("package.cancelUsed", { meeting, hours: FREE_CANCEL_HOURS })
    : booking.paymentStatus === "captured"
      ? inTime
        ? t("cancel.refund", { amount: formatCents(booking.priceCents), fee: formatCents(booking.serviceFeeCents) })
        : t("cancel.noRefund", { hours: FREE_CANCEL_HOURS })
      : booking.paymentStatus === "authorized"
        ? t("cancel.holdDropped")
        : t("cancel.timeOpens")

  // Why the server refused. Its own words (`detail`) are in English: they stay for an English reader, and for a
  // reason this page does not know; in another language a known reason is said in that language.
  const refusal = (result: { error?: unknown; detail?: unknown } | null): string => {
    const detail = typeof result?.detail === "string" ? result.detail : ""
    if (locale === "en" && detail) return detail
    if (result?.error === "not-now") return t("cancel.notNow")
    if (typeof result?.error === "string" && REFUSALS.includes(result.error)) return t("cancel.nothingChanged")
    return detail || t("cancel.nothingChanged")
  }

  const cancel = async () => {
    setPending("cancel")
    try {
      // Whoever holds the link is the booking's client, with or without an account.
      const response = await fetch("/api/bookings/guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: booking.token, action: "cancel" }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        toast({ title: t("cancel.failedTitle"), description: refusal(result), variant: "destructive" })
        return
      }
      setCancelOpen(false)
      router.refresh()
    } catch {
      toast({ title: t("cancel.failedTitle"), description: t("cancel.connection"), variant: "destructive" })
    } finally {
      setPending(null)
    }
  }

  const claim = async () => {
    setPending("claim")
    const { error } = await createClient().rpc("booking_claim", { p_token: booking.token })
    setPending(null)
    if (error) {
      toast({
        title: t("claim.failedTitle"),
        // A refusal comes with the database's own words, in English; in another language it is said plainly.
        description: error.code === "42501" ? (locale === "en" ? error.message : t("claim.refused")) : t("claim.tryAgain"),
        variant: "destructive",
      })
      return
    }
    toast({ title: t("claim.doneTitle"), description: t("claim.doneText", { meeting }) })
    router.refresh()
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div
        className={cn(
          "rounded-xl border p-5 sm:p-6",
          tone === "good" && "border-transparent bg-success-soft text-success-soft-foreground",
          tone === "off" && "bg-muted",
          tone === "wait" && "border-transparent bg-warning-soft text-warning-soft-foreground",
        )}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-background/60">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="type-h2 text-balance">{heading}</h1>
            {line && <p className="mt-1 text-sm">{line}</p>}
          </div>
        </div>

        {unpaid && booking.payUrl && (
          <Button variant="pen" size="lg" asChild className="mt-4 w-full">
            <a href={booking.payUrl}>{t("status.finishPaying")}</a>
          </Button>
        )}
        {booking.status === "approved" && !over && (
          <div className="mt-4">
            <JoinCallButton
              href={`/join/${booking.token}`}
              externalUrl={booking.externalCallUrl}
              scheduledAt={booking.scheduledAt}
              durationMinutes={booking.durationMinutes}
              variant="pen"
              size="lg"
              className="w-full"
            />
          </div>
        )}
      </div>

      <section aria-label={t("details.label")} className="rounded-xl border bg-card px-5 sm:px-6">
        <dl className="divide-y">
          <Row label={t("details.what")}>
            <p className="font-medium">{booking.title}</p>
            <p className="text-muted-foreground">{durationText(common, booking.durationMinutes)}</p>
          </Row>
          <Row label={t("details.when")}>
            <p className="font-medium">
              <LocalTime iso={booking.scheduledAt} variant="weekday" />
            </p>
            <p className="tabular-nums text-muted-foreground">
              {t.rich("details.timeRange", {
                start: () => <LocalTime iso={booking.scheduledAt} variant="time" />,
                end: () => <LocalTime iso={booking.endsAt} variant="time" />,
              })}
            </p>
            {booking.moved && (
              <p className="text-muted-foreground">
                {t.rich(booking.moved.by === "client" ? "move.movedByYou" : "move.movedBy", {
                  name: firstCapital,
                  was: () => <LocalTime iso={(booking.moved as { from: string }).from} variant="datetime" />,
                })}
              </p>
            )}
          </Row>
          <Row label={t("details.with")}>
            <Link href={page} className="inline-flex items-center gap-2 font-medium underline-offset-4 hover:underline">
              <Avatar className="size-6 text-[0.625rem]">
                <AvatarImage src={booking.expert.avatarUrl || ""} alt="" />
                <AvatarFallback>{initials(booking.expert.name)}</AvatarFallback>
              </Avatar>
              {tutor}
            </Link>
          </Row>
          <Row label={pack ? t("package.label") : t("details.price")}>
            {pack ? (
              <>
                <p className="font-medium">
                  {pack.number > 0
                    ? t("package.lessonOf", { meeting, number: pack.number, lessons: pack.lessons })
                    : t("package.partOf", { meeting, lessons: pack.lessons })}
                </p>
                <p className="text-muted-foreground">
                  {/* As this booking's own payment stands: a checkout left unfinished, or a hold dropped, is neither. */}
                  {booking.paymentStatus === "captured"
                    ? t("package.paid", { price: formatCents(pack.priceCents), fee: formatCents(pack.serviceFeeCents) })
                    : booking.paymentStatus === "authorized"
                      ? t("package.held", { price: formatCents(pack.priceCents + pack.serviceFeeCents) })
                      : t("details.priceByCard", { price: formatCents(pack.priceCents), fee: formatCents(pack.serviceFeeCents) })}
                </p>
                {pack.token && pack.state === "active" && (
                  <Link
                    href={`/p/${pack.token}`}
                    className="mt-1 inline-block font-medium text-brand underline-offset-4 hover:underline"
                  >
                    {t("package.open", { meeting, left: pack.left })}
                  </Link>
                )}
              </>
            ) : booking.priceCents > 0 ? (
              <>
                <p className="type-figure">{formatCents(booking.priceCents + booking.serviceFeeCents)}</p>
                <p className="text-muted-foreground">
                  {t("details.priceByCard", { price: formatCents(booking.priceCents), fee: formatCents(booking.serviceFeeCents) })}
                </p>
              </>
            ) : booking.directPriceCents ? (
              <>
                <p className="type-figure">{formatCents(booking.directPriceCents)}</p>
                <p className="text-muted-foreground">{t("details.paidDirectly", { name: first })}</p>
                {booking.payNote && <p className="mt-1 whitespace-pre-line">{booking.payNote}</p>}
              </>
            ) : (
              <p className="font-medium">{common("price.free")}</p>
            )}
          </Row>
          {booking.status === "approved" && (
            <Row label={t("details.where")}>
              {booking.externalCallUrl ? (
                <>
                  <p className="font-medium">{callPlaceText(common, booking.externalCallUrl)}</p>
                  <a
                    href={booking.externalCallUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-brand underline-offset-4 hover:underline"
                  >
                    {booking.externalCallUrl}
                  </a>
                </>
              ) : (
                <>
                  <p className="font-medium">{t("details.room", { brand: BRAND.name })}</p>
                  <p className="text-muted-foreground">{t("details.roomText")}</p>
                </>
              )}
            </Row>
          )}
          {booking.contactNote && (
            <Row label={t("details.reach", { name: first })}>
              <p className="whitespace-pre-line">{booking.contactNote}</p>
            </Row>
          )}
        </dl>
      </section>

      {notes && hasNotes(notes) && (
        <section aria-labelledby="session-notes-title" className="rounded-xl border bg-card p-5 sm:p-6">
          <h2 id="session-notes-title" className="type-h3">
            {t("notes.title", { name: first })}
          </h2>
          <SessionNotesView notes={notes} className="mt-3" />
        </section>
      )}

      {exercises && exercises.total > 0 && (
        <section aria-labelledby="exercises-title" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-xl border bg-card p-5 sm:p-6">
          <div className="min-w-0">
            <h2 id="exercises-title" className="type-h3">
              {t("exercises.title", { name: first })}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {exercises.done === exercises.total
                ? t("exercises.allDone", { total: exercises.total })
                : exercises.done > 0
                  ? t("exercises.someDone", { total: exercises.total, done: exercises.done })
                  : t("exercises.noneDone", { total: exercises.total })}
            </p>
          </div>
          <Button variant={exercises.done === exercises.total ? "outline" : "pen"} asChild>
            <Link href={`/b/${booking.token}/homework`}>
              {exercises.done === exercises.total ? t("exercises.again") : exercises.done > 0 ? t("exercises.carryOn") : t("exercises.start")}
            </Link>
          </Button>
        </section>
      )}

      {/* Writing to the expert is open once the booking is made (not while its payment is unfinished, nor after a "no"). */}
      {!unpaid && booking.status !== "declined" && (
        <div className="flex flex-wrap gap-2">
          <MessageButton access={{ token: booking.token }} side="client" name={ownFirst} field={booking.expert.field} size="default" />
          {(live || booking.status === "approved") && (
            <>
              <Button variant="outline" asChild>
                <a href={`/b/${booking.token}/ics`}>
                  <CalendarPlus aria-hidden />
                  {t("calendar.add")}
                </a>
              </Button>
              <Button variant="ghost" asChild>
                <a href={booking.googleUrl} target="_blank" rel="noopener noreferrer">
                  {t("calendar.google")}
                </a>
              </Button>
            </>
          )}
        </div>
      )}

      {/* An account is never needed; it only keeps bookings in one place. */}
      {booking.account === "can-claim" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
          <p className="min-w-0 text-sm text-muted-foreground">{t("account.claimText")}</p>
          <Button variant="outline" onClick={claim} disabled={pending !== null}>
            {pending === "claim" ? <LoaderCircle className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
            {t("account.claim")}
          </Button>
        </div>
      )}
      {booking.account === "none" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {emails ? t("account.linkEmailed", { meeting }) : t("account.linkOnly", { meeting })}
          </p>
          <div className="flex flex-wrap gap-2">
            <ShareLink path={`/b/${booking.token}`} label={t("account.copyLink")} variant={emails ? "ghost" : "pen"} />
            <Button variant="outline" asChild>
              <Link href={`/signup?next=${encodeURIComponent(`/b/${booking.token}`)}`}>{t("account.create")}</Link>
            </Button>
          </div>
        </div>
      )}
      {booking.account === "mine" && (
        <p className="text-sm text-muted-foreground">
          {t.rich("account.mine", {
            meeting,
            link: (chunks) => (
              <Link href="/appointments" className="font-medium text-brand underline-offset-4 hover:underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <Link href={page} className="text-sm font-medium text-brand underline-offset-4 hover:underline">
          {live ? t("again.another", { name: first }) : t("again.again", { name: first })}
        </Link>

        <div className="flex flex-wrap items-center gap-1">
          {canMove &&
            (hoursLeft >= FREE_CANCEL_HOURS ? (
              <MoveBooking
                bookingId={booking.id}
                token={booking.token}
                scheduledAt={booking.scheduledAt}
                durationMinutes={booking.durationMinutes}
                side="client"
                meeting={meeting}
                name={first}
                size="default"
                label={t("move.buttonLong")}
              />
            ) : (
              <p className="max-w-xs text-sm text-muted-foreground">{t("move.lateNote", { hours: FREE_CANCEL_HOURS, name: first })}</p>
            ))}
          {canCancel && (
            <AlertDialog open={cancelOpen} onOpenChange={(open) => pending === null && setCancelOpen(open)}>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" className="text-destructive hover:text-destructive">
                  {booking.status === "pending" ? t("cancel.request") : t("cancel.booking")}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("cancel.title", { meeting })}</AlertDialogTitle>
                  <AlertDialogDescription>{cancelEffect}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={pending !== null}>{t("cancel.keep")}</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(event) => {
                      event.preventDefault()
                      void cancel()
                    }}
                    disabled={pending !== null}
                  >
                    {pending === "cancel" ? t("cancel.cancelling") : t("cancel.confirm")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>
    </div>
  )
}
