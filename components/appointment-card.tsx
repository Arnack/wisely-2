"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, Check, CreditCard, HandCoins, LoaderCircle, MapPin, NotebookPen, Puzzle, X } from "lucide-react"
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
import { LocalTime } from "@/components/local-time"
import { MoveBooking } from "@/components/move-booking"
import { HomeworkManager } from "@/components/homework-manager"
import { MessageButton } from "@/components/message-thread"
import { useUnreadMessages } from "@/hooks/use-unread-messages"
import { SessionNotesEditor, SessionNotesView, type NotesStatus } from "@/components/session-notes"
import { SessionReview, Stars, type Review } from "@/components/session-review"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"
import { BRAND } from "@/lib/brand"
import { safeCallUrl } from "@/lib/scheduling"
import { appointmentCallUrl, callWindow } from "@/lib/call-window"
import { firstName, initials } from "@/lib/format"
import { dateLocale } from "@/lib/i18n"
import { callPlaceText } from "@/lib/i18n-format"
import { FREE_CANCEL_HOURS, formatCents } from "@/lib/payouts"
import { hasNotes, readNotes } from "@/lib/session-notes"
import { capitalise, fieldArgs } from "@/lib/expert-field"

type Action = "approve" | "decline" | "cancel"

/** The card's own messages. */
type CardT = ReturnType<typeof useTranslations<"card.booking">>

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
    /** The package this lesson is one of, if it is. Its price is then one lesson's share of the package. */
    package_id?: string | null
    /** When it was last moved to another time: from where, and by whom (client | expert). */
    moved_from?: string | null
    moved_by?: string | null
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

/**
 * Where the money stands for a lesson of a package, which carries no payment of
 * its own once the package is charged: it is used, or goes back to the package.
 */
function packageMoneyLine(
  t: CardT,
  share: string,
  payment: string,
  payout: string,
  status: string,
  isExpert: boolean,
  { meeting, client }: ReturnType<typeof fieldArgs>,
): string {
  if (payment === "awaiting") return t("money.package.awaiting")
  if (payment === "authorized") return isExpert ? t("money.package.expert.held", { client }) : t("money.package.client.held")
  if (payment === "released") return isExpert ? t("money.forExpert.released", { price: t("money.package.name") }) : t("money.package.client.released")
  if (payment !== "captured") return ""
  // Declined, or cancelled in time: back to the package, and nothing is owed for it.
  const back = (status === "cancelled" || status === "declined") && payout === "none"
  if (!isExpert) {
    if (back) return t("money.package.client.back", { meeting })
    if (status === "cancelled") return t("money.package.client.used", { meeting, hours: FREE_CANCEL_HOURS })
    return t("money.package.client.from")
  }
  if (back) return t("money.package.expert.back", { client })
  // Booked from the package, waiting for the expert's answer: nothing is owed for it yet.
  if (status === "pending") return t("money.package.expert.pending", { meeting, share: share || "—" })
  const sent = payout === "paid" ? "sent" : payout === "batched" ? "batched" : "due"
  if (status === "cancelled") return t(`money.package.expert.late.${sent}`, { client, share: share || "—" })
  return t(`money.package.expert.${sent}`, { meeting, share: share || "—" })
}

/** "in 2 h 15 min", for sessions starting within a day. Empty otherwise. */
function startsIn(t: CardT, startMs: number, nowMs: number) {
  const diff = startMs - nowMs
  if (diff <= 0 || diff > 24 * 60 * 60_000) return ""
  const hours = Math.floor(diff / (60 * 60_000))
  const minutes = Math.max(1, Math.floor((diff % (60 * 60_000)) / 60_000))
  return hours < 1 ? t("startsIn.minutes", { minutes }) : t("startsIn.hoursMinutes", { hours, minutes })
}

/**
 * Where the money for this booking stands, in a few words for the person
 * looking. `share` is what the expert receives ("$78.25"), empty when unknown.
 */
function moneyLine(
  t: CardT,
  price: string,
  share: string,
  payment: string,
  payout: string,
  status: string,
  isExpert: boolean,
  /** The words for this expert's field (see `fieldArgs`). */
  { meeting, client }: ReturnType<typeof fieldArgs>,
  /** What went back to the client, when a refund was made ("$90"); empty when unknown. */
  refunded: string,
  /** The refund left the service fee out. */
  feeKept: boolean,
): string {
  // Where the expert's share is: sent, in a payout on its way to the bank, or still to be sent.
  const sent = payout === "paid" ? "sent" : payout === "batched" ? "batched" : "due"

  // Cancelled too late for a refund: the client paid and the expert is still paid.
  if (payment === "captured" && status === "cancelled") {
    if (!isExpert) return t("money.forClient.lateCancel", { price, hours: FREE_CANCEL_HOURS })
    return share
      ? t(`money.forExpert.lateCancel.${sent}`, { price, share, client })
      : t(`money.forExpert.lateCancelShareUnknown.${sent}`, { price, client })
  }

  switch (payment) {
    case "awaiting":
      return t("money.awaiting", { price })
    case "authorized":
      return isExpert
        ? share
          ? t("money.forExpert.held", { price, share, meeting })
          : t("money.forExpert.heldShareUnknown", { price, meeting })
        : t("money.forClient.held", { price })
    case "captured":
      if (!isExpert) return t("money.forClient.paid", { price })
      return share
        ? t(`money.forExpert.paid.${sent}`, { price, share, meeting })
        : t(`money.forExpert.paidShareUnknown.${sent}`, { price, meeting })
    case "released":
      return isExpert ? t("money.forExpert.released", { price }) : t("money.forClient.released", { price })
    case "refunded":
      if (isExpert) return t("money.forExpert.refunded", { amount: refunded || price, client })
      return feeKept ? t("money.forClient.refundedFeeKept", { amount: refunded || price }) : t("money.forClient.refunded", { amount: refunded || price })
    default:
      return ""
  }
}

// What our server says went wrong, in words for the person.
function failure(t: CardT, locale: string, error: string | undefined, detail: string | null | undefined) {
  switch (error) {
    case "hold-lost":
      return {
        title: t("failure.holdLost.title"),
        description: t("failure.holdLost.description"),
      }
    case "not-now":
      // The server's own words (`detail`) are in English: they stay for an English reader only.
      return { title: t("failure.notNow.title"), description: locale === "en" && detail ? detail : t("failure.notNow.description") }
    case "changed":
      return { title: t("failure.changed.title"), description: t("failure.changed.description") }
    case "payment-unavailable":
      return { title: t("failure.paymentUnavailable.title"), description: t("failure.nothingChanged") }
    default:
      return { title: t("failure.other.title"), description: t("failure.nothingChanged") }
  }
}

export function AppointmentCard({ appointment, isExpert = false, field, onChanged, pro = false, homework = null }: AppointmentCardProps) {
  const t = useTranslations("card.booking")
  const common = useTranslations("common")
  const moveWords = useTranslations("guest.move")
  const locale = useLocale()
  // In English a date is written the browser's own way, as before; otherwise in the page's language.
  const dateTag = locale === "en" ? undefined : dateLocale(locale)
  const args = fieldArgs(appointment.expert_profiles?.field ?? field)
  const { meeting } = args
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
  const unreadMessages = useUnreadMessages(isExpert)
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
  const soon = now ? startsIn(t, start.getTime(), now) : ""

  const payment = appointment.payment_status ?? "none"
  const paid = payment !== "none" && (appointment.price_cents ?? 0) > 0
  // The client sees what their card is charged; the expert sees the price their share comes from.
  const price = formatCents((appointment.price_cents ?? 0) + (isExpert ? 0 : (appointment.service_fee_cents ?? 0)))
  const share = isExpert && appointment.expert_cents != null ? formatCents(appointment.expert_cents) : ""
  const ofPackage = Boolean(appointment.package_id)
  // A lesson of a package that has been paid for: no money moves for it.
  const fromPackage = ofPackage && payment === "captured"
  const money = ofPackage
    ? packageMoneyLine(t, share, payment, appointment.payout_status ?? "none", appointment.status, isExpert, args)
    : paid
    ? moneyLine(
        t,
        price,
        share,
        payment,
        appointment.payout_status ?? "none",
        appointment.status,
        isExpert,
        args,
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

  // Moving to another time: the expert, any time before it starts; the client, up to a day before
  // (later, they write to the expert). Not a request still waiting for its payment.
  const canMove =
    mounted &&
    !unpaid &&
    (appointment.status === "approved" || appointment.status === "pending") &&
    (isExpert ? now < start.getTime() : start.getTime() - now >= FREE_CANCEL_HOURS * 60 * 60_000)
  const otherFirst = isExpert
    ? firstName(client?.name) || t("yourClient", { client: args.client })
    : firstName(person?.full_name) || common("pro.your", args)
  const moveButton = canMove ? (
    <MoveBooking
      bookingId={appointment.id}
      scheduledAt={appointment.scheduled_at}
      durationMinutes={appointment.duration_minutes}
      side={isExpert ? "expert" : "client"}
      meeting={meeting}
      name={otherFirst}
      client={args.client}
      paidNotice={isExpert && (payment === "authorized" || payment === "captured")}
    />
  ) : null
  // Who moved it last: you, or the other person.
  const movedYourself = appointment.moved_by === (isExpert ? "expert" : "client")

  // The client cancels as if early: in good time, or the expert moved it last.
  const clientInTime = mounted && (start.getTime() - now >= FREE_CANCEL_HOURS * 60 * 60_000 || appointment.moved_by === "expert")

  // What cancelling does to the money, said before they confirm.
  let cancelNote = t("cancel.note.timeOpens")
  if (fromPackage) {
    cancelNote = isExpert
      ? t("cancel.note.packageByExpert", { meeting, client: args.client })
      : appointment.status === "pending" || clientInTime
        ? t("cancel.note.packageBack", { meeting })
        : t("cancel.note.packageUsed", { meeting, hours: FREE_CANCEL_HOURS })
  } else if (paid && payment === "awaiting") {
    cancelNote = t("cancel.note.nothingHeld")
  } else if (paid && payment === "authorized") {
    cancelNote = t("cancel.note.holdReleased")
  } else if (paid && payment === "captured") {
    if (isExpert) {
      cancelNote = t("cancel.note.refundByExpert", { meeting })
    } else if (clientInTime) {
      cancelNote = t("cancel.note.refund", {
        amount: formatCents(appointment.price_cents ?? 0),
        fee: formatCents(appointment.service_fee_cents ?? 0),
      })
    } else {
      cancelNote = t("cancel.note.noRefund", { hours: FREE_CANCEL_HOURS, price })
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
        toast({ ...failure(t, locale, body.error, body.detail), variant: "destructive" })
        // The card may be showing a state that has moved on.
        if (body.error !== "payment-unavailable") router.refresh()
        return
      }

      if (action === "approve") {
        toast({
          title: t("answer.confirmed.title"),
          description: fromPackage
            ? t("answer.confirmed.package", { client: args.client })
            : paid
              ? t("answer.confirmed.charged", { client: args.client })
              : t("answer.confirmed.free"),
        })
      } else if (action === "decline") {
        toast({
          title: t("answer.declined.title"),
          description: fromPackage
            ? t("answer.declined.package", { client: args.client, meeting })
            : paid
              ? t("answer.declined.holdReleased", { client: args.client })
              : t("answer.declined.seen", { client: args.client }),
        })
      } else {
        toast({ title: isExpert ? t("cancel.doneByExpert", { meeting }) : t("cancel.doneByClient"), description: cancelNote })
      }

      onChanged?.(appointment.id, typeof body.status === "string" ? body.status : appointment.status)
      router.refresh()
    } catch {
      toast({ ...failure(t, locale, undefined, null), variant: "destructive" })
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
      toast({ title: t("failure.notSaved.title"), description: t("failure.nothingChanged"), variant: "destructive" })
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
      toast({ title: t("place.checkLink.title"), description: t("place.checkLink.description"), variant: "destructive" })
      return
    }
    if (await update({ external_call_url: url }, url ? t("place.heldOn", { place: callPlaceText(common, url) }) : t("place.heldInRoom", { brand: BRAND.name }))) {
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
          ? t("notes.from", { name: firstName(person?.full_name) || common("pro.your", args) })
          : notesSent
            ? t("notes.buttonSent")
            : notesDraft
              ? t("notes.buttonNotSent")
              : t("notes.button")}
      </Button>
    ) : null

  // Exercises as homework. The expert gives them on a session that is, or was, on; the client opens what was given.
  const givenCount = homeworkGiven ?? appointment.homework?.length ?? 0
  const homeworkButton =
    canNote && (pro || givenCount > 0) ? (
      <Button variant="ghost" size="sm" onClick={() => setHomeworkOpen(true)}>
        <Puzzle aria-hidden />
        {givenCount > 0 ? t("exercises.buttonCount", { count: givenCount }) : t("exercises.button")}
      </Button>
    ) : !isExpert && homework && homework.total > 0 ? (
      <Button variant="ghost" size="sm" asChild>
        <Link href={`/appointments/${appointment.id}/homework`}>
          <Puzzle aria-hidden />
          {homework.done === homework.total ? t("exercises.buttonDone") : t("exercises.buttonProgress", { done: homework.done, total: homework.total })}
        </Link>
      </Button>
    ) : null

  // Messages: the expert's side counts what is unread once for all their clients; a client's card asks for
  // its own count while the booking is still ahead (from any card the whole conversation opens).
  const canMessage = appointment.status !== "declined" && appointment.status !== "rejected" && !unpaid
  const ahead = appointment.status === "pending" || appointment.status === "approved"
  const messageButton = !canMessage ? null : isExpert ? (
    client ? (
      <MessageButton
        variant="ghost"
        access={{ client: client.id, about: appointment.id }}
        side="expert"
        name={firstName(client.name)}
        field={appointment.expert_profiles?.field ?? field}
        unread={unreadMessages.byClient[client.id] ?? 0}
      />
    ) : null
  ) : (
    <MessageButton
      variant="ghost"
      access={{ appointment: appointment.id }}
      side="client"
      name={firstName(person?.full_name)}
      field={appointment.expert_profiles?.field ?? field}
      unread={ahead ? undefined : 0}
    />
  )

  const cancelButton = canCancel && (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pendingAction !== null}>
          {pendingAction === "cancel" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
          {appointment.status === "pending" ? t("cancel.request") : isExpert ? t("cancel.meeting", { meeting }) : t("cancel.booking")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {appointment.status === "pending" ? t("cancel.titleRequest") : t("cancel.titleMeeting", { meeting })}
          </AlertDialogTitle>
          <AlertDialogDescription>{cancelNote}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel.keep")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => act("cancel")}>
            {appointment.status === "pending" ? t("cancel.request") : t("cancel.meeting", { meeting })}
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
        <span className="type-overline">{mounted ? start.toLocaleDateString(dateTag, { weekday: "short" }) : "Mon"}</span>
        <span className="font-heading text-2xl leading-8 tabular-nums">{mounted ? start.getDate() : "00"}</span>
        <span className="text-[0.6875rem] leading-4 text-muted-foreground">
          {mounted ? start.toLocaleDateString(dateTag, { month: "short" }) : "Mon"}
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
              {mounted ? start.toLocaleTimeString(dateTag, { hour: "2-digit", minute: "2-digit" }) : "00:00"} ·{" "}
              {common("duration.minutes", { count: appointment.duration_minutes })}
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
              <div className="flex items-center gap-2 font-medium">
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
                {appointment.is_trial && <Badge variant="secondary">{t("trial", { meeting })}</Badge>}
                {ofPackage && <Badge variant="secondary">{t("package")}</Badge>}
              </div>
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
              {isExpert
                ? appointment.direct_paid_at
                  ? t("direct.marked", { price: formatCents(direct) })
                  : t("direct.notMarked", { price: formatCents(direct) })
                : t("direct.paid", { price: formatCents(direct) })}
            </span>
            {isExpert && appointment.status !== "declined" && appointment.status !== "cancelled" && (
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  update(
                    { direct_paid_at: appointment.direct_paid_at ? null : new Date().toISOString() },
                    appointment.direct_paid_at ? t("direct.unmarkedToast") : t("direct.markedToast"),
                  )
                }
                className="rounded-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {appointment.direct_paid_at ? t("direct.undo") : t("direct.mark")}
              </button>
            )}
          </p>
        )}

        {appointment.moved_from && appointment.moved_by && (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {moveWords.rich(movedYourself ? "movedByYou" : "movedBy", {
                name: isExpert ? client?.name || otherFirst : capitalise(otherFirst),
                was: () => <LocalTime iso={appointment.moved_from as string} variant="datetime" />,
              })}
            </span>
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
              {moveButton}
              {cancelButton}
              {messageButton}
              {notesButton}
              {homeworkButton}
              {isExpert && (
                <Button variant="ghost" size="sm" onClick={() => setPlaceOpen(true)}>
                  <MapPin aria-hidden />
                  {appointment.external_call_url ? callPlaceText(common, appointment.external_call_url) : t("place.room", { brand: BRAND.name })}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Past the join row: a session whose room has closed still has its notes */}
        {!callUrl && (messageButton || notesButton || homeworkButton) && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {messageButton}
            {notesButton}
            {homeworkButton}
          </div>
        )}

        {/* The expert gives exercises to do after the session, and sees how they went */}
        {canNote && (
          <Dialog open={homeworkOpen} onOpenChange={setHomeworkOpen}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t("exercises.for", { name: client?.name || t("yourClient", { client: args.client }) })}</DialogTitle>
                <DialogDescription>{t("exercises.forText", { meeting })}</DialogDescription>
              </DialogHeader>
              {homeworkOpen && (
                <HomeworkManager appointmentId={appointment.id} clientName={firstName(client?.name) || t("yourClient", { client: args.client })} pro={pro} onCount={setHomeworkGiven} />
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
                <DialogTitle>{t("notes.for", { name: client?.name || t("yourClient", { client: args.client }) })}</DialogTitle>
                <DialogDescription>{t("notes.forText", { meeting })}</DialogDescription>
              </DialogHeader>
              {notesOpen && (
                <SessionNotesEditor
                  appointmentId={appointment.id}
                  clientName={firstName(client?.name) || t("yourClient", { client: args.client })}
                  meeting={meeting}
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
                <DialogTitle>{t("notes.from", { name: firstName(person?.full_name) || common("pro.your", args) })}</DialogTitle>
                <DialogDescription>{t("notes.fromText", { meeting })}</DialogDescription>
              </DialogHeader>
              <SessionNotesView notes={sentNotes} />
            </DialogContent>
          </Dialog>
        )}

        {/* The expert moves one booking to another place */}
        <Dialog open={placeOpen} onOpenChange={(open) => !saving && setPlaceOpen(open)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("place.title", { meeting })}</DialogTitle>
              <DialogDescription>{t("place.text", { brand: BRAND.name, client: args.client })}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor={`place-${appointment.id}`}>{t("place.link")}</Label>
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
                {common("actions.save")}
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
                {fromPackage
                  ? t("answer.approve")
                  : ofPackage && paid
                    ? t("answer.approveChargePackage")
                    : paid
                      ? t("answer.approveCharge", { price })
                      : t("answer.approve")}
              </Button>
            )}
            <Button variant="outline" onClick={() => act("decline")} disabled={pendingAction !== null}>
              {pendingAction === "decline" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
              {t("answer.decline")}
            </Button>
            {moveButton}
          </div>
        )}

        {/* Afterwards: the client says how it went; the expert reads it */}
        {!isExpert && tookPlace && (
          <SessionReview
            appointmentId={appointment.id}
            expertName={firstName(person?.full_name) || common("pro.the", args)}
            meeting={meeting}
            initial={review}
          />
        )}
        {isExpert && review && (
          <div className="space-y-1.5 border-t pt-3 text-sm">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Stars value={review.rating} />
              <span className="font-medium">{t("rated", { meeting, rating: review.rating })}</span>
            </p>
            {review.comment && <p className="max-w-prose leading-6 text-muted-foreground">{review.comment}</p>}
          </div>
        )}

        {/* The client finishes paying for, or withdraws, a request */}
        {!isExpert && appointment.status === "pending" && (unpaid || canCancel) && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {unpaid && (
              <Button variant="pen" asChild>
                <a href={`/api/bookings/${appointment.id}/pay`}>{t("pay.finish")}</a>
              </Button>
            )}
            {moveButton}
            {cancelButton}
            {unpaid && (
              <p className="basis-full text-[0.8125rem] leading-5 text-muted-foreground">{t("pay.note", { pro: args.pro })}</p>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
