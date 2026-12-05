import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { LocaleProvider } from "@/components/locale-provider"
import { VideoCall } from "@/components/video-call"
import { SESSION_NOTES_NEED_PRO, WHITEBOARD_NEEDS_PRO } from "@/lib/billing"
import { fieldArgs, fieldWords } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { PAGE_NAMESPACES, type Namespace } from "@/lib/i18n"
import { appLocale } from "@/lib/i18n-server"
import { APPOINTMENT_ROOM_PREFIX, TEST_ROOM_PREFIX, callWindowState } from "@/lib/call-window"
import { safeCallUrl } from "@/lib/scheduling"

// The expert's side of a booked call also holds the notes editor, whose words are with the booking card's.
const ROOM_WITH_NOTES: readonly Namespace[] = [...PAGE_NAMESPACES.app, "card"]

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await appLocale(), namespace: "call.meta" })
  return { title: t("title") }
}

interface CallPageProps {
  params: Promise<{
    roomName: string
  }>
  searchParams: Promise<{
    appointmentId?: string
  }>
}

/**
 * A call room. Two kinds of room exist:
 *  - `appointment-<id>`: only the two people on that confirmed booking, only around its time.
 *  - `test-<slug>`: any signed-in user, for trying the camera and connection.
 * Anything else is turned away, so a room name can never be made up to reach a booking's call.
 */
export default async function CallPage({ params, searchParams }: CallPageProps) {
  const { roomName: rawRoomName } = await params
  const { appointmentId: queryAppointmentId } = await searchParams
  const roomName = decodeURIComponent(rawRoomName)

  const supabase = await createClient()

  // Get the current user
  const user = await getViewer()

  if (!user) {
    redirect("/login")
  }

  // Get user profile
  const { data: userProfile } = await supabase.from("users").select("*").eq("id", user.id).single()

  if (!userProfile) {
    redirect("/login")
  }

  const isExpert = userProfile.role === "expert"
  // Where someone is sent when the room is not theirs to enter: their schedule, or their own bookings.
  const appointmentsPath = isExpert ? "/" : "/appointments"

  // A test call: no booking, nothing to check beyond being signed in.
  if (roomName.startsWith(TEST_ROOM_PREFIX) && /^[a-z0-9-]{6,64}$/i.test(roomName)) {
    // An expert on Pro can try their exercises here, with a second tab as the student.
    const { data: ownPage } = isExpert
      ? await supabase.from("expert_profiles").select("subscription_type").eq("user_id", user.id).maybeSingle()
      : { data: null }
    return (
      <LocaleProvider locale={await appLocale()} fixed={isExpert}>
        <VideoCall
          roomName={roomName}
          userId={user.id}
          userName={userProfile.full_name}
          userEmail={userProfile.email}
          returnTo="/call-demo"
          canOpenBoard
          canRunExercises={ownPage?.subscription_type === "premium"}
        />
      </LocaleProvider>
    )
  }

  if (!roomName.startsWith(APPOINTMENT_ROOM_PREFIX)) {
    redirect(`${appointmentsPath}?error=room-invalid`)
  }

  // The room name carries the appointment id; a query parameter cannot point it elsewhere.
  const appointmentId = roomName.slice(APPOINTMENT_ROOM_PREFIX.length)
  if (queryAppointmentId && queryAppointmentId !== appointmentId) {
    redirect(`${appointmentsPath}?error=access-denied`)
  }

  const { data: appointment } = await supabase
    .from("appointments")
    .select(`
      *,
      expert_profiles(
        user_id,
        field,
        subscription_type,
        users(id, full_name)
      ),
      clients(name)
    `)
    .eq("id", appointmentId)
    .single()

  if (!appointment) {
    redirect(`${appointmentsPath}?error=appointment-not-found`)
  }

  // Check if user is participant in this appointment
  const isCustomer = appointment.user_id === user.id
  const isBookedExpert =
    appointment.expert_profiles?.user_id === user.id || appointment.expert_profiles?.users?.id === user.id

  if (!isCustomer && !isBookedExpert) {
    redirect(`${appointmentsPath}?error=access-denied`)
  }

  // Check if appointment is approved
  if (appointment.status !== "approved") {
    redirect(`${appointmentsPath}?error=appointment-not-approved`)
  }

  // A lesson held elsewhere has no room here: on to the expert's own link.
  const outside = safeCallUrl(appointment.external_call_url)
  if (outside) {
    redirect(outside)
  }

  // Open from 15 minutes before the start until 30 minutes after the end
  if (callWindowState(appointment.scheduled_at, appointment.duration_minutes) !== "open") {
    redirect(`${appointmentsPath}?error=call-time-invalid`)
  }

  const words = fieldWords(appointment.expert_profiles?.field)
  const t = await getTranslations({ locale: await appLocale(), namespace: "call" })
  const peerName: string | undefined = isCustomer
    ? appointment.expert_profiles?.users?.full_name
    : appointment.clients?.name

  return (
    <LocaleProvider locale={await appLocale()} fixed={isBookedExpert} namespaces={isBookedExpert ? ROOM_WITH_NOTES : PAGE_NAMESPACES.app}>
      <VideoCall
        roomName={roomName}
        channelKey={appointment.room_key}
        userId={user.id}
        userName={userProfile.full_name}
        userEmail={userProfile.email}
        peerName={peerName}
        returnTo={isBookedExpert ? "/" : "/appointments"}
        canOpenBoard={isBookedExpert && (!WHITEBOARD_NEEDS_PRO || appointment.expert_profiles?.subscription_type === "premium")}
        // Strictly Pro. The list itself is handed out by the database, which checks the plan again.
        canRunExercises={isBookedExpert && appointment.expert_profiles?.subscription_type === "premium"}
        homeworkFor={isBookedExpert && appointment.expert_profiles?.subscription_type === "premium" ? appointment.id : null}
        notesFor={
          isBookedExpert && (!SESSION_NOTES_NEED_PRO || appointment.expert_profiles?.subscription_type === "premium")
            ? {
                appointmentId: appointment.id,
                clientName: firstName(appointment.clients?.name) || t("yourClient", fieldArgs(appointment.expert_profiles?.field)),
                meeting: words.meeting,
              }
            : null
        }
        appointment={{
          id: appointment.id,
          title: appointment.title,
          scheduledAt: appointment.scheduled_at,
          durationMinutes: appointment.duration_minutes || 60,
        }}
      />
    </LocaleProvider>
  )
}
