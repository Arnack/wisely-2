"use client"

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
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
import { LocalTime } from "@/components/local-time"
import { SessionNotesView } from "@/components/session-notes"
import { ShareLink } from "@/components/share-link"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { firstName, initials } from "@/lib/format"
import { FREE_CANCEL_HOURS, formatCents } from "@/lib/payouts"
import { callPlaceName, durationLabel } from "@/lib/scheduling"
import { hasNotes, type SessionNotes } from "@/lib/session-notes"
import { cn } from "@/lib/utils"

/** What the page about one booking shows to whoever holds its link. Nothing here is private to the expert. */
export interface GuestBookingData {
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
}

type Tone = "good" | "wait" | "off"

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
  const [pending, setPending] = useState<"cancel" | "claim" | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const callState = useCallWindow(booking.scheduledAt, booking.durationMinutes)

  const words = fieldWords(booking.expert.field)
  const tutor = booking.expert.name || `your ${words.pro}`
  const first = firstName(booking.expert.name) || `your ${words.pro}`
  const page = `/${booking.expert.handle}`
  const over = callState === "over"
  const unpaid = booking.status === "pending" && booking.paymentStatus === "awaiting"
  const live = (booking.status === "pending" || booking.status === "approved") && !over
  const canCancel = live && booking.account !== "other" && booking.account !== "expert"

  // ---- where things stand, in one line ----
  let tone: Tone = "wait"
  let heading = ""
  let line = ""
  if (booking.status === "approved") {
    tone = "good"
    heading = over ? `This ${words.meeting} has taken place` : "You're booked"
    line = over ? `Book ${first} again whenever you like.` : `See you then, ${firstName(booking.clientName) || "and good luck"}.`
  } else if (booking.status === "completed") {
    tone = "good"
    heading = `This ${words.meeting} has taken place`
    line = `Book ${first} again whenever you like.`
  } else if (unpaid) {
    heading = booking.payUrl ? "One step left: the payment" : "The payment was not finished"
    line = booking.payUrl
      ? "Your time is kept for a little while. Finish paying to book it."
      : "The time has been released. You can pick it, or another, again."
    if (!booking.payUrl) tone = "off"
  } else if (booking.status === "pending") {
    heading = `Waiting for ${first} to confirm`
    line =
      (booking.paymentStatus === "authorized" ? "Your card is held, not charged. " : "") +
      (emails ? "You get an email when they answer." : "Their answer shows here: keep this page's link.")
  } else if (booking.status === "declined") {
    tone = "off"
    heading = `${capitalise(first)} can't take this one`
    line = booking.paymentStatus === "released" ? "The hold on your card has been dropped. Nothing was charged." : "Nothing was charged."
  } else {
    tone = "off"
    heading =
      booking.cancelledBy === "expert" ? `${capitalise(first)} cancelled this ${words.meeting}` : booking.cancelledBy === "system" ? "This request ran out" : "Cancelled"
    line =
      booking.paymentStatus === "refunded" && booking.refundedCents
        ? `${formatCents(booking.refundedCents)} is on its way back to your card.`
        : booking.paymentStatus === "released"
          ? "Nothing was charged."
          : booking.paymentStatus === "captured"
            ? `It was cancelled less than ${FREE_CANCEL_HOURS} hours before the start, so the payment stays.`
            : ""
  }

  const Icon = tone === "good" ? Check : tone === "off" ? CircleX : booking.payUrl ? CreditCard : Clock

  // ---- what cancelling does to the money, said before it is done ----
  const hoursLeft = (new Date(booking.scheduledAt).getTime() - Date.now()) / 3_600_000
  const cancelEffect =
    booking.paymentStatus === "captured"
      ? hoursLeft >= FREE_CANCEL_HOURS
        ? `${formatCents(booking.priceCents)} goes back to your card. The ${formatCents(booking.serviceFeeCents)} service fee is not refunded.`
        : `It starts in less than ${FREE_CANCEL_HOURS} hours, so the payment is not refunded.`
      : booking.paymentStatus === "authorized"
        ? "The hold on your card is dropped. Nothing is charged."
        : `The time opens up for someone else.`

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
        toast({
          title: "Couldn't cancel it",
          description: result?.detail || "Nothing changed. Try again in a moment.",
          variant: "destructive",
        })
        return
      }
      setCancelOpen(false)
      router.refresh()
    } catch {
      toast({ title: "Couldn't cancel it", description: "Check your connection and try again.", variant: "destructive" })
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
        title: "Couldn't add it to your account",
        description: error.code === "42501" ? error.message : "Try again in a moment.",
        variant: "destructive",
      })
      return
    }
    toast({ title: "Added to your account", description: `You'll find it with your other ${words.meeting}s.` })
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
            <a href={booking.payUrl}>Finish paying</a>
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

      <section aria-label="Details" className="rounded-xl border bg-card px-5 sm:px-6">
        <dl className="divide-y">
          <Row label="What">
            <p className="font-medium">{booking.title}</p>
            <p className="text-muted-foreground">{durationLabel(booking.durationMinutes)}</p>
          </Row>
          <Row label="When">
            <p className="font-medium">
              <LocalTime iso={booking.scheduledAt} variant="weekday" />
            </p>
            <p className="tabular-nums text-muted-foreground">
              <LocalTime iso={booking.scheduledAt} variant="time" /> – <LocalTime iso={booking.endsAt} variant="time" />, your
              time
            </p>
          </Row>
          <Row label="With">
            <Link href={page} className="inline-flex items-center gap-2 font-medium underline-offset-4 hover:underline">
              <Avatar className="size-6 text-[0.625rem]">
                <AvatarImage src={booking.expert.avatarUrl || ""} alt="" />
                <AvatarFallback>{initials(booking.expert.name)}</AvatarFallback>
              </Avatar>
              {tutor}
            </Link>
          </Row>
          <Row label="Price">
            {booking.priceCents > 0 ? (
              <>
                <p className="type-figure">{formatCents(booking.priceCents + booking.serviceFeeCents)}</p>
                <p className="text-muted-foreground">
                  {formatCents(booking.priceCents)} plus a {formatCents(booking.serviceFeeCents)} service fee, by card
                </p>
              </>
            ) : booking.directPriceCents ? (
              <>
                <p className="type-figure">{formatCents(booking.directPriceCents)}</p>
                <p className="text-muted-foreground">Paid directly to {first}</p>
                {booking.payNote && <p className="mt-1 whitespace-pre-line">{booking.payNote}</p>}
              </>
            ) : (
              <p className="font-medium">Free</p>
            )}
          </Row>
          {booking.status === "approved" && (
            <Row label="Where">
              {booking.externalCallUrl ? (
                <>
                  <p className="font-medium">{callPlaceName(booking.externalCallUrl)}</p>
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
                  <p className="font-medium">The {BRAND.name} room</p>
                  <p className="text-muted-foreground">A live video room, opened from this page. Nothing to install.</p>
                </>
              )}
            </Row>
          )}
          {booking.contactNote && (
            <Row label={`Reach ${first}`}>
              <p className="whitespace-pre-line">{booking.contactNote}</p>
            </Row>
          )}
        </dl>
      </section>

      {notes && hasNotes(notes) && (
        <section aria-labelledby="session-notes-title" className="rounded-xl border bg-card p-5 sm:p-6">
          <h2 id="session-notes-title" className="type-h3">
            Notes from {first}
          </h2>
          <SessionNotesView notes={notes} className="mt-3" />
        </section>
      )}

      {exercises && exercises.total > 0 && (
        <section aria-labelledby="exercises-title" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-xl border bg-card p-5 sm:p-6">
          <div className="min-w-0">
            <h2 id="exercises-title" className="type-h3">
              Exercises from {first}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {exercises.total === 1 ? "One exercise" : `${exercises.total} exercises`} to do on your own.{" "}
              {exercises.done === exercises.total ? "All done." : exercises.done > 0 ? `${exercises.done} done so far.` : "Each is marked as soon as you check it."}
            </p>
          </div>
          <Button variant={exercises.done === exercises.total ? "outline" : "pen"} asChild>
            <Link href={`/b/${booking.token}/homework`}>{exercises.done === exercises.total ? "Look at them again" : exercises.done > 0 ? "Carry on" : "Start"}</Link>
          </Button>
        </section>
      )}

      {(live || booking.status === "approved") && !unpaid && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href={`/b/${booking.token}/ics`}>
              <CalendarPlus aria-hidden />
              Add to calendar
            </a>
          </Button>
          <Button variant="ghost" asChild>
            <a href={booking.googleUrl} target="_blank" rel="noopener noreferrer">
              Google Calendar
            </a>
          </Button>
        </div>
      )}

      {/* An account is never needed; it only keeps bookings in one place. */}
      {booking.account === "can-claim" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
          <p className="min-w-0 text-sm text-muted-foreground">Keep this booking with the rest of your account.</p>
          <Button variant="outline" onClick={claim} disabled={pending !== null}>
            {pending === "claim" ? <LoaderCircle className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
            Add to my account
          </Button>
        </div>
      )}
      {booking.account === "none" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {emails
              ? "This page's link is your booking, and it is in the email we sent you."
              : "This page's link is your booking, and the only way back to it: save it."}{" "}
            An account, if you want one, keeps all your {words.meeting}s in one place.
          </p>
          <div className="flex flex-wrap gap-2">
            <ShareLink path={`/b/${booking.token}`} label="Copy this link" variant={emails ? "ghost" : "pen"} />
            <Button variant="outline" asChild>
              <Link href={`/signup?next=${encodeURIComponent(`/b/${booking.token}`)}`}>Create an account</Link>
            </Button>
          </div>
        </div>
      )}
      {booking.account === "mine" && (
        <p className="text-sm text-muted-foreground">
          This booking is on your account.{" "}
          <Link href="/appointments" className="font-medium text-brand underline-offset-4 hover:underline">
            See all your {words.meeting}s
          </Link>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <Link href={page} className="text-sm font-medium text-brand underline-offset-4 hover:underline">
          {live ? `Book another time with ${first}` : `Book ${first} again`}
        </Link>

        {canCancel && (
          <AlertDialog open={cancelOpen} onOpenChange={(open) => pending === null && setCancelOpen(open)}>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" className="text-destructive hover:text-destructive">
                {booking.status === "pending" ? "Cancel the request" : "Cancel the booking"}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Cancel this {words.meeting}?</AlertDialogTitle>
                <AlertDialogDescription>{cancelEffect}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending !== null}>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(event) => {
                    event.preventDefault()
                    void cancel()
                  }}
                  disabled={pending !== null}
                >
                  {pending === "cancel" ? "Cancelling…" : "Cancel it"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
    </div>
  )
}
