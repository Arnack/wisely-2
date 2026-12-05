import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { VideoCall } from "@/components/video-call"
import { bookingByToken, bookingServer } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { appointmentRoomName, callWindowState } from "@/lib/call-window"
import { fieldArgs } from "@/lib/expert-field"
import { safeCallUrl } from "@/lib/scheduling"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("call.meta")
  return { title: t("title"), robots: { index: false, follow: false } }
}

/**
 * The call room of a booking, entered by the booking's secret link: no account
 * needed. Only a confirmed booking has a room, and only around its time; at
 * any other moment the link goes back to the booking's page, which says why.
 */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const server = bookingServer()
  if (!server || !isBookingToken(token)) notFound()

  const view = await bookingByToken(server, token).catch(() => null)
  if (!view) notFound()

  const back = `/b/${token}`
  if (view.status !== "approved") redirect(back)

  // Held elsewhere: there is no room here, only the expert's own link.
  const outside = safeCallUrl(view.external_call_url)
  if (outside) redirect(outside)

  if (callWindowState(view.scheduled_at, view.duration_minutes) !== "open") redirect(back)

  const common = await getTranslations("common")

  return (
    <VideoCall
      roomName={appointmentRoomName(view.id)}
      channelKey={view.room_key}
      // A stand-in for an account: the same person coming back is recognised, and the expert is someone else.
      userId={`client-${view.client.id}`}
      userName={view.client.name}
      guestToken={token}
      // With no name the room has sentences of its own ("Waiting for the other person"); a stand-in is not a name.
      peerName={view.expert.name || undefined}
      returnTo={back}
      appointment={{
        id: view.id,
        title: view.service?.name ?? view.title,
        scheduledAt: view.scheduled_at,
        durationMinutes: view.duration_minutes || 60,
      }}
    />
  )
}
