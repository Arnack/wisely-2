import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { after } from "next/server"
import { getLocale, getTranslations } from "next-intl/server"
import { GuestBooking, type GuestBookingData } from "@/components/guest-booking"
import { bookingByToken, bookingServer, confirmHold, sentNotesByToken } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { emailConfigured, rememberClientLocale } from "@/lib/email"
import { homeworkProgress } from "@/lib/homework-server"
import { lessonCounted } from "@/lib/packages-server"
import { calendarWords, googleCalendarUrl } from "@/lib/ics"
import { publicOrigin } from "@/lib/site"
import { getStripe } from "@/lib/stripe"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guest.meta")
  return { title: t("title"), robots: { index: false, follow: false } }
}

interface Props {
  params: Promise<{ token: string }>
  searchParams: Promise<{ session_id?: string | string[]; left?: string | string[] }>
}

/**
 * A booking's own page, reached by its secret link: the one place a guest
 * sees, joins, pays for or cancels a booking. Someone signed in can add it to
 * their account from here.
 */
export default async function BookingLinkPage({ params, searchParams }: Props) {
  const { token } = await params
  const { session_id: sessionId } = await searchParams
  const server = bookingServer()
  if (!server || !isBookingToken(token)) notFound()

  const stripe = getStripe()

  // Back from Stripe: take note of the card before reading the booking, so the
  // page already shows where things stand. The webhook does the same.
  if (stripe && typeof sessionId === "string" && /^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    try {
      await confirmHold(stripe, server, sessionId)
    } catch (error) {
      console.error("[bookings] could not confirm the hold on return", error)
    }
  }

  const view = await bookingByToken(server, token).catch(() => null)
  if (!view) notFound()

  const supabase = await createClient()
  const user = await getViewer()

  // A payment that was started and not finished can be picked up while its Stripe page is open.
  let payUrl: string | null = null
  if (stripe && view.status === "pending" && view.payment_status === "awaiting" && view.checkout_session) {
    try {
      const session = await stripe.checkout.sessions.retrieve(view.checkout_session)
      if (session.status === "open" && session.url) payUrl = session.url
    } catch (error) {
      console.error("[bookings] could not read the checkout", error)
    }
  }

  const confirmed = view.status === "approved"
  const account: GuestBookingData["account"] =
    view.user_id === null
      ? user
        ? user.id === view.expert.user_id
          ? "expert"
          : "can-claim"
        : "none"
      : user?.id === view.user_id
        ? "mine"
        : "other"
  // A lesson of a package: its place in it. The package's link books and refunds its lessons, so it is
  // the client's only: not for the expert looking at their client's booking, nor for another account.
  const pack = view.package
  const counted = pack && view.status === "cancelled" ? await lessonCounted(server, view) : null
  // The calendar event is worded in the visitor's language, like the page.
  const [guest, common] = await Promise.all([getTranslations("guest"), getTranslations("common")])
  const bookingUrl = `${publicOrigin()}/b/${token}`
  const data: GuestBookingData = {
    id: view.id,
    token,
    status: view.status,
    paymentStatus: view.payment_status,
    title: view.service?.name ?? view.title,
    scheduledAt: view.scheduled_at,
    endsAt: view.ends_at,
    durationMinutes: view.duration_minutes,
    priceCents: view.price_cents,
    serviceFeeCents: view.service_fee_cents,
    refundedCents: view.refunded_cents,
    directPriceCents: view.direct_price_cents,
    cancelledBy: view.cancelled_by,
    autoConfirm: view.auto_confirm,
    // Where it is held, and how to reach and pay the expert, are for a confirmed booking only.
    externalCallUrl: confirmed ? view.external_call_url : null,
    contactNote: confirmed ? view.expert.contact_note : "",
    payNote: confirmed && view.direct_price_cents ? view.expert.pay_note : "",
    expert: {
      name: view.expert.name,
      handle: view.expert.handle,
      field: view.expert.field,
      avatarUrl: view.expert.avatar_url,
    },
    clientName: view.client.name,
    payUrl,
    googleUrl: googleCalendarUrl(view, bookingUrl, calendarWords(guest, common, view, bookingUrl)),
    account,
    moved: view.moved ? { from: view.moved.from, by: view.moved.by } : null,
    package: pack
      ? {
          // A package that was never charged has no page.
          token: account === "expert" || account === "other" || pack.status === "released" ? null : pack.token,
          state: pack.status,
          lessons: pack.lessons,
          // A lesson that went back to the package (declined, or cancelled in time) is none of its lessons.
          number: view.status === "declined" || counted === false || pack.status === "released" ? 0 : pack.number,
          left: pack.left,
          priceCents: pack.price_cents,
          serviceFeeCents: pack.service_fee_cents,
          counted,
        }
      : null,
  }

  // The language this page is read in is the one emails about the booking are written in. The expert
  // looking at a client's booking is not its reader; anyone else who has the link is.
  if (user?.id !== view.expert.user_id) {
    const locale = await getLocale()
    after(() => rememberClientLocale(server, { token }, locale))
  }

  // What the expert wrote up and sent. A draft never reaches this page.
  const notes = await sentNotesByToken(server, token).catch(() => null)

  // Exercises given to do afterwards: only how many, and how many are finished.
  const exercises = await homeworkProgress(server, { token }).catch(() => null)

  return <GuestBooking booking={data} emails={emailConfigured()} notes={notes} exercises={exercises} />
}
