"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, CreditCard, HandCoins, LoaderCircle, MapPin, NotebookPen, Puzzle, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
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
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { JoinCallButton } from "@/components/join-call-button"
import { HomeworkManager } from "@/components/homework-manager"
import { SessionNotesEditor, SessionNotesView, type NotesStatus } from "@/components/session-notes"
import { SessionReview, Stars, type Review } from "@/components/session-review"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"
import { BRAND } from "@/lib/brand"
import { callPlaceName, safeCallUrl } from "@/lib/scheduling"
import { appointmentCallUrl, callWindow } from "@/lib/call-window"
import { firstName, initials } from "@/lib/format"
import { FREE_CANCEL_HOURS, formatCents } from "@/lib/payouts"
import { hasNotes, readNotes } from "@/lib/session-notes"
import { capitalise, fieldWords, type FieldWords } from "@/lib/expert-field"

type Action = "approve" | "decline" | "cancel"

interface AppointmentCardProps {
  appointment: {
    id: string
    title: string
    description: string | null
    scheduled_at: string
    duration_minutes: number
    /** pending | approved | declined | completed | cancelled ("rejected" is the old spelling of declined). */
    status: string
    meeting_url: string | null
    meeting_room_name?: string | null
    /** A newcomer's first booking, at the expert's trial price. */
    is_trial?: boolean | null
    /** The agreed price in cents; 0 for a free booking. */
    price_cents?: number | null
    /** What the client paid on top of the price, in cents. Null on older bookings. */
    service_fee_cents?: number | null
    /** none | awaiting | authorized | captured | released | refunded */
    payment_status?: string | null
    /** What the expert receives out of the price, in cents. */
    expert_cents?: number | null
    /** none | due | batched (on its way to the expert's bank) | paid */
    payout_status?: string | null
    /** Set when the lesson is held elsewhere (Zoom, Meet...) and not in the room on this site. */
    external_call_url?: string | null
    /** What went back to the client when a paid booking was refunded, in cents. */
    refunded_cents?: number | null
    /** A lesson settled directly between the two: the price that was shown, and when the expert marked it paid. */
    direct_price_cents?: number | null
    direct_paid_at?: string | null
    /** The client's review of the session, once it has taken place. */
    reviews?: Review | Review[] | null
    /** What the expert wrote up from the session. A client is only ever given it once it is sent. */
    session_notes?: unknown
    /** Exercises given as homework. Read by the expert only; the client's count comes in `homework`. */
    homework?: { id: string }[] | null
    expert_profiles?: {
      /** What the expert does; it picks the words. */
      field?: string
      /** The expert's booking page. */
      handle?: string
      title: string
      users: {
        full_name: string
        avatar_url: string | null
      }
    }
    /** The expert's record of who booked. Read by the expert only. */
    clients?: {
      id: string
      name: string
      email: string | null
      contact: string
    } | null
  }
  isExpert?: boolean
  /** The expert's field, when the card is the expert's own (the booking does not carry it then). */
  field?: string | null
  /** The expert is on Pro: exercises can be given as homework. */
  pro?: boolean
  /** For the client: how many exercises were given after this booking, and how many are finished. */
  homework?: { total: number; done: number } | null
  /** Called after the booking changed, with its new status. */
  onChanged?: (appointmentId: string, status: string) => void
}

/** "in 2 h 15 min", for sessions starting within a day. Empty otherwise. */
function startsIn(startMs: number, nowMs: number) {
  const diff = startMs - nowMs
  if (diff <= 0 || diff > 24 * 60 * 60_000) return ""
  const hours = Math.floor(diff / (60 * 60_000))
  const minutes = Math.max(1, Math.floor((diff % (60 * 60_000)) / 60_000))
  return hours < 1 ? `Starts in ${minutes} min` : `Starts in ${hours} h ${minutes} min`
}

/**
 * Where the money for this booking stands, in a few words for the person
 * looking. `share` is what the expert receives ("$78.25"), empty when unknown.
 */
function moneyLine(
  price: string,
  share: string,
  payment: string,
  payout: string,
  status: string,
  isExpert: boolean,
  words: FieldWords,
  /** What went back to the client, when a refund was made ("$90"); empty when unknown. */
  refunded: string,
  /** The refund left the service fee out. */
  feeKept: boolean,
): string {
  const yours = share ? `your ${share}` : "your share"
  const sent = payout === "paid" ? "has been sent" : payout === "batched" ? "is in a payout to your bank" : ""

  // Cancelled too late for a refund: the client paid and the expert is still paid.
  if (payment === "captured" && status === "cancelled") {
    if (!isExpert) return `${price} paid · not refunded, cancelled less than ${FREE_CANCEL_HOURS} hours before the start`
    return `${price} paid · cancelled late by the ${words.client}, ${yours} ${sent || "is still sent"}`
  }

  switch (payment) {
    case "awaiting":
      return `${price} · payment not finished`
    case "authorized":
      return isExpert
        ? `${price} held on the ${words.client}'s card · you receive ${share || "your share"} after the ${words.meeting}`
        : `${price} held on your card · charged only if confirmed`
    case "captured":
      if (!isExpert) return `${price} paid`
      return `${price} paid · ${yours} ${sent || `is sent after the ${words.meeting}`}`
    case "released":
      return isExpert ? `${price} · hold released, nothing charged` : `${price} · hold released, you were not charged`
    case "refunded":
      if (isExpert) return `${refunded || price} refunded to the ${words.client}`
      return `${refunded || price} refunded${feeKept ? " · the service fee is not refunded" : ""}`
    default:
      return ""
  }
}

// What our server says went wrong, in words for the person.
function failure(error: string | undefined, detail: string | null | undefined) {
  switch (error) {
    case "hold-lost":
      return {
        title: "The hold on the card ran out",
        description: "The request was closed and nothing was charged. The time is open again.",
      }
    case "not-now":
      return { title: "That can't be done any more", description: detail || "The booking has moved on. Nothing changed." }
    case "changed":
      return { title: "This booking has just changed", description: "Nothing was done. Look at it again and retry." }
    case "payment-unavailable":
      return { title: "Payments aren't available right now", description: "Nothing changed. Try again in a moment." }
    default:
      return { title: "Couldn't update the appointment", description: "Nothing changed. Try again in a moment." }
  }
}

export function AppointmentCard({ appointment, isExpert = false, field, onChanged, pro = false, homework = null }: AppointmentCardProps) {
  const words = fieldWords(appointment.expert_profiles?.field ?? field)
  const [pendingAction, setPendingAction] = useState<Action | null>(null)
  // Dates are shown in the viewer's zone, which only the browser knows.
  const [now, setNow] = useState<number | null>(null)
  const { toast } = useToast()
  const router = useRouter()

  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const start = new Date(appointment.scheduled_at)
  const end = start.getTime() + appointment.duration_minutes * 60_000
  const mounted = now !== null
  const hidden = mounted ? undefined : ({ visibility: "hidden" } as const)
  const client = appointment.clients ?? null
  const person = isExpert
    ? client
      ? { full_name: client.name, avatar_url: null as string | null }
      : undefined
    : appointment.expert_profiles?.users
  const [placeOpen, setPlaceOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [homeworkOpen, setHomeworkOpen] = useState(false)
  const [homeworkGiven, setHomeworkGiven] = useState<number | null>(null)
  // What the editor reports once it has been opened; before that, what came with the list.
  const [notesStatus, setNotesStatus] = useState<NotesStatus | null>(null)
  const [placeUrl, setPlaceUrl] = useState(appointment.external_call_url ?? "")
  const [saving, setSaving] = useState(false)
  const direct = appointment.direct_price_cents ?? 0
  // The database writes this link on approval; derive it if this row predates a refresh.
  // Once the call has closed there is nothing left to join or share.
  const callClosed = mounted && now > callWindow(appointment.scheduled_at, appointment.duration_minutes).closesAt
  const callUrl =
    appointment.status === "approved" && !callClosed
      ? appointment.meeting_url || appointmentCallUrl(appointment.id)
      : null
  // A request whose time came before the expert answered can no longer be confirmed.
  const lapsed = appointment.status === "pending" && mounted && now >= start.getTime()
  const soon = now ? startsIn(start.getTime(), now) : ""

  const payment = appointment.payment_status ?? "none"
  const paid = payment !== "none" && (appointment.price_cents ?? 0) > 0
  // The client sees what their card is charged; the expert sees the price their share comes from.
  const price = formatCents((appointment.price_cents ?? 0) + (isExpert ? 0 : (appointment.service_fee_cents ?? 0)))
  const share = isExpert && appointment.expert_cents != null ? formatCents(appointment.expert_cents) : ""
  const money = paid
    ? moneyLine(
        price,
        share,
        payment,
        appointment.payout_status ?? "none",
        appointment.status,
        isExpert,
        words,
        appointment.refunded_cents != null ? formatCents(appointment.refunded_cents) : "",
        appointment.refunded_cents != null &&
          appointment.refunded_cents < (appointment.price_cents ?? 0) + (appointment.service_fee_cents ?? 0),
      )
    : ""
  const unpaid = appointment.status === "pending" && payment === "awaiting"

  // A session can be reviewed once it has taken place: completed, or confirmed and over.
  const review = Array.isArray(appointment.reviews) ? (appointment.reviews[0] ?? null) : (appointment.reviews ?? null)
  const tookPlace =
    appointment.status === "completed" || (appointment.status === "approved" && mounted && now >= end)

  // The client can withdraw a request or cancel a confirmed session; the expert
  // can cancel a confirmed one (a request they decline instead). Not after the end.
  const canCancel =
    mounted &&
    now < end &&
    (appointment.status === "approved" || (!isExpert && appointment.status === "pending"))

  // What cancelling does to the money, said before they confirm.
  let cancelNote = "The time opens up for someone else."
  if (paid && payment === "awaiting") {
    cancelNote = "Nothing was held on your card. The time opens up for someone else."
  } else if (paid && payment === "authorized") {
    cancelNote = "The hold on your card is released and you are not charged."
  } else if (paid && payment === "captured") {
    if (isExpert) {
      cancelNote = `The ${words.client} is refunded in full, service fee included, and you are not paid for this ${words.meeting}.`
    } else if (mounted && start.getTime() - now >= FREE_CANCEL_HOURS * 60 * 60_000) {
      cancelNote = `${formatCents(appointment.price_cents ?? 0)} goes back to your card. The ${formatCents(appointment.service_fee_cents ?? 0)} service fee is not refunded.`
    } else {
      cancelNote = `It starts in less than ${FREE_CANCEL_HOURS} hours, so the ${price} is not refunded.`
    }
  }

  const act = async (action: Action) => {
    setPendingAction(action)
    try {
      const response = await fetch(`/api/bookings/${appointment.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const body = await response.json().catch(() => ({}))

      if (!response.ok) {
        toast({ ...failure(body.error, body.detail), variant: "destructive" })
        // The card may be showing a state that has moved on.
        if (body.error !== "payment-unavailable") router.refresh()
        return
      }

      if (action === "approve") {
        toast({
          title: "Booking confirmed",
          description: paid
            ? `The ${words.client}'s card has been charged. The call link is on the booking.`
            : "The call link is on the booking.",
        })
      } else if (action === "decline") {
        toast({
          title: "Request declined",
          description: paid
            ? `The hold on the ${words.client}'s card is released.`
            : `The ${words.client} will see it as declined.`,
        })
      } else {
        toast({ title: isExpert ? `${capitalise(words.meeting)} cancelled` : "Booking cancelled", description: cancelNote })
      }

      onChanged?.(appointment.id, typeof body.status === "string" ? body.status : appointment.status)
      router.refresh()
    } catch {
      toast({ ...failure(undefined, null), variant: "destructive" })
    } finally {
      setPendingAction(null)
    }
  }

  // The expert's own changes to a booking: where it is held, and whether it was paid for directly.
  const update = async (values: Record<string, string | null>, done: string) => {
    setSaving(true)
    const { error } = await createClient().from("appointments").update(values).eq("id", appointment.id)
    setSaving(false)
    if (error) {
      toast({ title: "Couldn't save that", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
      return false
    }
    toast({ title: done })
    router.refresh()
    return true
  }

  const savePlace = async () => {
    const trimmed = placeUrl.trim()
    const url = trimmed ? safeCallUrl(trimmed) : null
    if (trimmed && !url) {
      toast({ title: "Check the link", description: "It has to start with https://", variant: "destructive" })
      return
    }
    if (await update({ external_call_url: url }, url ? `Held on ${callPlaceName(url)}` : `Held in the ${BRAND.name} room`)) {
      setPlaceOpen(false)
    }
  }

  const notesRow = readNotes(Array.isArray(appointment.session_notes) ? appointment.session_notes[0] : appointment.session_notes)
  // The expert writes notes on a session that is, or was, on: confirmed or done.
  const canNote = isExpert && (appointment.status === "approved" || appointment.status === "completed")
  const notesSent = notesStatus ? notesStatus.sent : Boolean(notesRow?.sharedAt)
  const notesDraft = notesStatus ? notesStatus.hasText && !notesStatus.sent : Boolean(notesRow && !notesRow.sharedAt && hasNotes(notesRow))
  // The client: only what was sent, and only if there is something in it.
  const sentNotes = !isExpert && notesRow?.sharedAt && hasNotes(notesRow) ? notesRow : null
  const notesButton =
    canNote || sentNotes ? (
      <Button variant="ghost" size="sm" onClick={() => setNotesOpen(true)}>
        <NotebookPen aria-hidden />
        {sentNotes
          ? `Notes from ${firstName(person?.full_name) || `your ${words.pro}`}`
          : notesSent
            ? "Notes · sent"
            : notesDraft
              ? "Notes · not sent"
              : "Notes"}
      </Button>
    ) : null

  // Exercises as homework. The expert gives them on a session that is, or was, on; the client opens what was given.
  const givenCount = homeworkGiven ?? appointment.homework?.length ?? 0
  const homeworkButton =
    canNote && (pro || givenCount > 0) ? (
      <Button variant="ghost" size="sm" onClick={() => setHomeworkOpen(true)}>
        <Puzzle aria-hidden />
        {givenCount > 0 ? `Exercises · ${givenCount}` : "Exercises"}
      </Button>
    ) : !isExpert && homework && homework.total > 0 ? (
      <Button variant="ghost" size="sm" asChild>
        <Link href={`/appointments/${appointment.id}/homework`}>
          <Puzzle aria-hidden />
          {homework.done === homework.total ? "Exercises · done" : `Exercises · ${homework.done} of ${homework.total} done`}
        </Link>
      </Button>
    ) : null

  const cancelButton = canCancel && (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pendingAction !== null}>
          {pendingAction === "cancel" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
          {appointment.status === "pending" ? "Cancel request" : isExpert ? `Cancel ${words.meeting}` : "Cancel booking"}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {appointment.status === "pending" ? "Cancel this request?" : `Cancel this ${words.meeting}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>{cancelNote}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={() => act("cancel")}>
            {appointment.status === "pending" ? "Cancel request" : `Cancel ${words.meeting}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return (
    <article className="flex gap-4 rounded-xl border bg-card p-4 sm:gap-5 sm:p-5">
      {/* When */}
      <div
        className="flex w-14 shrink-0 flex-col items-center self-start rounded-lg bg-muted py-2 text-center"
        style={hidden}
      >
        <span className="type-overline">{mounted ? start.toLocaleDateString([], { weekday: "short" }) : "Mon"}</span>
        <span className="font-heading text-2xl leading-8 tabular-nums">{mounted ? start.getDate() : "00"}</span>
        <span className="text-[0.6875rem] leading-4 text-muted-foreground">
          {mounted ? start.toLocaleDateString([], { month: "short" }) : "Mon"}
        </span>
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h3 className="type-h3 text-balance">{appointment.title}</h3>
            <p
              className="type-figure mt-0.5 text-sm font-medium text-muted-foreground"
              style={hidden}
            >
              {mounted ? start.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "00:00"} ·{" "}
              {appointment.duration_minutes} min
              {soon && <span className="text-brand"> · {soon}</span>}
            </p>
          </div>
          <StatusBadge
            status={
              unpaid
                ? "unpaid"
                : lapsed
                  ? "lapsed"
                  : appointment.status === "approved" && callClosed
                    ? "completed"
                    : appointment.status
            }
          />
        </div>

        {person && (
          <div className="flex items-center gap-2.5">
            <Avatar className="size-8">
              <AvatarImage src={person.avatar_url || ""} alt="" />
              <AvatarFallback>{initials(person.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 text-sm">
              <p className="flex items-center gap-2 font-medium">
                {isExpert && client ? (
                  <Link href={`/expert/clients/${client.id}`} className="truncate underline-offset-4 hover:underline">
                    {person.full_name}
                  </Link>
                ) : !isExpert && appointment.expert_profiles?.handle ? (
                  <Link href={`/${appointment.expert_profiles.handle}`} className="truncate underline-offset-4 hover:underline">
                    {person.full_name}
                  </Link>
                ) : (
                  <span className="truncate">{person.full_name}</span>
                )}
                {appointment.is_trial && <Badge variant="secondary">Trial {words.meeting}</Badge>}
              </p>
              {!isExpert && appointment.expert_profiles && (
                <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">{appointment.expert_profiles.title}</p>
              )}
              {isExpert && client && (client.email || client.contact) && (
                <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                  {client.email && (
                    <a href={`mailto:${client.email}`} className="underline-offset-4 hover:underline">
                      {client.email}
                    </a>
                  )}
                  {client.email && client.contact && " · "}
                  {client.contact}
                </p>
              )}
            </div>
          </div>
        )}

        {money && (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="tabular-nums">{money}</span>
          </p>
        )}

        {/* Settled between the two of them: the site only keeps the note of it */}
        {direct > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <HandCoins className="size-4 shrink-0" aria-hidden />
            <span className="tabular-nums">
              {formatCents(direct)}, paid directly
              {isExpert ? (appointment.direct_paid_at ? " · marked as paid" : " · not marked as paid yet") : ""}
            </span>
            {isExpert && appointment.status !== "declined" && appointment.status !== "cancelled" && (
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  update(
                    { direct_paid_at: appointment.direct_paid_at ? null : new Date().toISOString() },
                    appointment.direct_paid_at ? "Marked as not paid" : "Marked as paid",
                  )
                }
                className="rounded-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {appointment.direct_paid_at ? "Undo" : "Mark as paid"}
              </button>
            )}
          </p>
        )}

        {appointment.description && (
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">{appointment.description}</p>
        )}

        {/* Confirmed: join, or share the link */}
        {callUrl && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
            <JoinCallButton
              href={callUrl}
              externalUrl={appointment.external_call_url}
              scheduledAt={appointment.scheduled_at}
              durationMinutes={appointment.duration_minutes}
              variant="pen"
            />
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {cancelButton}
              {notesButton}
              {homeworkButton}
              {isExpert && (
                <Button variant="ghost" size="sm" onClick={() => setPlaceOpen(true)}>
                  <MapPin aria-hidden />
                  {appointment.external_call_url ? callPlaceName(appointment.external_call_url) : `${BRAND.name} room`}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Past the join row: a session whose room has closed still has its notes */}
        {!callUrl && (notesButton || homeworkButton) && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {notesButton}
            {homeworkButton}
          </div>
        )}

        {/* The expert gives exercises to do after the session, and sees how they went */}
        {canNote && (
          <Dialog open={homeworkOpen} onOpenChange={setHomeworkOpen}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Exercises for {client?.name || `your ${words.client}`}</DialogTitle>
                <DialogDescription>To do after this {words.meeting}, on their own. Each is marked as soon as they check it.</DialogDescription>
              </DialogHeader>
              {homeworkOpen && (
                <HomeworkManager appointmentId={appointment.id} clientName={firstName(client?.name) || `your ${words.client}`} pro={pro} onCount={setHomeworkGiven} />
              )}
            </DialogContent>
          </Dialog>
        )}

        {/* The expert writes up the session; the client reads what was sent */}
        {canNote && (
          <Dialog
            open={notesOpen}
            onOpenChange={(open) => {
              setNotesOpen(open)
              // Closed: the list is read again a moment later, once a save still on its way has landed.
              if (!open) {
                setTimeout(() => {
                  setNotesStatus(null)
                  router.refresh()
                }, 2500)
              }
            }}
          >
            <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Notes for {client?.name || `your ${words.client}`}</DialogTitle>
                <DialogDescription>
                  What you covered, new words and homework from this {words.meeting}.
                </DialogDescription>
              </DialogHeader>
              {notesOpen && (
                <SessionNotesEditor
                  appointmentId={appointment.id}
                  clientName={firstName(client?.name) || `your ${words.client}`}
                  meeting={words.meeting}
                  onStatus={setNotesStatus}
                />
              )}
            </DialogContent>
          </Dialog>
        )}
        {sentNotes && (
          <Dialog open={notesOpen} onOpenChange={setNotesOpen}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Notes from {firstName(person?.full_name) || `your ${words.pro}`}</DialogTitle>
                <DialogDescription>From this {words.meeting}.</DialogDescription>
              </DialogHeader>
              <SessionNotesView notes={sentNotes} />
            </DialogContent>
          </Dialog>
        )}

        {/* The expert moves one booking to another place */}
        <Dialog open={placeOpen} onOpenChange={(open) => !saving && setPlaceOpen(open)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Where this {words.meeting} is held</DialogTitle>
              <DialogDescription>
                Leave it empty for the {BRAND.name} room, or paste a link of your own: Zoom, Google Meet, anything. Your{" "}
                {words.client} sees it on their booking page.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor={`place-${appointment.id}`}>Link</Label>
              <Input
                id={`place-${appointment.id}`}
                type="url"
                inputMode="url"
                placeholder="https://"
                value={placeUrl}
                onChange={(e) => setPlaceUrl(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="pen" onClick={savePlace} disabled={saving}>
                {saving && <LoaderCircle className="animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* The expert answers a request */}
        {isExpert && appointment.status === "pending" && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {/* Too late to confirm once the time has come; declining still releases a held card at once. */}
            {!lapsed && (
              <Button onClick={() => act("approve")} disabled={pendingAction !== null}>
                {pendingAction === "approve" ? (
                  <LoaderCircle className="animate-spin" aria-hidden />
                ) : (
                  <Check aria-hidden />
                )}
                {paid ? `Approve and charge ${price}` : "Approve"}
              </Button>
            )}
            <Button variant="outline" onClick={() => act("decline")} disabled={pendingAction !== null}>
              {pendingAction === "decline" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
              Decline
            </Button>
          </div>
        )}

        {/* Afterwards: the client says how it went; the expert reads it */}
        {!isExpert && tookPlace && (
          <SessionReview
            appointmentId={appointment.id}
            expertName={firstName(person?.full_name) || `the ${words.pro}`}
            meeting={words.meeting}
            initial={review}
          />
        )}
        {isExpert && review && (
          <div className="space-y-1.5 border-t pt-3 text-sm">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Stars value={review.rating} />
              <span className="font-medium">
                The {words.client} rated this {words.meeting} {review.rating} out of 5
              </span>
            </p>
            {review.comment && <p className="max-w-prose leading-6 text-muted-foreground">{review.comment}</p>}
          </div>
        )}

        {/* The client finishes paying for, or withdraws, a request */}
        {!isExpert && appointment.status === "pending" && (unpaid || canCancel) && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {unpaid && (
              <Button variant="pen" asChild>
                <a href={`/api/bookings/${appointment.id}/pay`}>Finish payment</a>
              </Button>
            )}
            {cancelButton}
            {unpaid && (
              <p className="basis-full text-[0.8125rem] leading-5 text-muted-foreground">
                The {words.pro} sees your request once your card is held. An unfinished payment is dropped after half an
                hour.
              </p>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
