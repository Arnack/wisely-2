import Link from "next/link"
import { CalendarPlus, CircleCheck, Search, TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { AppointmentCard } from "@/components/appointment-card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/page-header"
import { EmptyState } from "@/components/empty-state"
import { bookingServer } from "@/lib/booking-db"
import { isAhead } from "@/lib/call-window"
import { homeworkCounts } from "@/lib/homework-server"

export const metadata = { title: "My bookings" }

// Why the call page sent someone back here.
const CALL_ERRORS: Record<string, string> = {
  "appointment-not-found": "We couldn't find that appointment.",
  "access-denied": "That call belongs to a different appointment.",
  "appointment-not-approved": "That booking isn't confirmed yet, so its call isn't open.",
  "call-time-invalid": "That call isn't open right now. It opens 15 minutes before the start.",
  "room-invalid": "That call link isn't valid.",
}

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; booking?: string }>
}) {
  const { error, booking } = await searchParams
  const supabase = await createClient()

  const user = await getViewer()

  if (!user) return null

  // Bookings made as a guest under this account's address come over once the
  // address is confirmed. Nothing to do when there are none.
  await supabase.rpc("claim_client_records").then(
    () => {},
    () => {},
  )

  // Get user's appointments with expert details and meeting URLs
  const { data: appointments } = await supabase
    .from("appointments")
    .select(`
      *,
      expert_profiles!inner(
        field,
        title,
        handle,
        users!inner(full_name, avatar_url)
      ),
      reviews(rating, comment),
      session_notes(notes, words, homework, shared_at)
    `)
    .eq("user_id", user.id)
    .order("scheduled_at", { ascending: false })

  // Exercises given after a booking: how many, and how many are finished. The rows
  // themselves hold the answers, so only these counts come to this page.
  const server = bookingServer()
  const homework = server ? await homeworkCounts(server, user.id) : new Map<string, { total: number; done: number }>()

  const now = Date.now()
  const isUpcoming = (apt: any) => isAhead(apt, now)

  // A request whose payment was never finished and has been dropped is not shown:
  // nothing was held and the expert never saw it.
  const all: any[] = (appointments || []).filter(
    (apt: any) => !(apt.payment_status === "released" && !apt.stripe_payment_intent_id),
  )
  // Soonest first for what's ahead; most recent first for what's behind.
  const upcoming = all.filter(isUpcoming).reverse()
  const earlier = all.filter((apt) => !isUpcoming(apt))
  const errorMessage = error ? CALL_ERRORS[error] : undefined

  return (
    <div className="space-y-8">
      <PageHeader kicker="Bookings" title="My bookings" description="What you have booked with others: requests, confirmed bookings and history.">
        <Button variant="outline" asChild>
          <Link href="/experts">
            <Search aria-hidden />
            Find a tutor
          </Link>
        </Button>
      </PageHeader>

      {errorMessage && (
        <p
          role="alert"
          className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {errorMessage}
        </p>
      )}

      {(booking === "held" || booking === "processing") && (
        <p role="status" className="flex items-start gap-2.5 rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          {booking === "held"
            ? "Request sent. Your card is held, not charged: you pay only if they confirm."
            : "Thanks. Your request will show as sent here in a moment; reload if it doesn't."}
        </p>
      )}

      {all.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={CalendarPlus}
            title="Nothing booked yet"
            description="Find a tutor or an expert, pick a time and say what you want to cover."
          >
            <Button variant="pen" asChild>
              <Link href="/experts">Find an expert</Link>
            </Button>
          </EmptyState>
        </div>
      ) : (
        <>
          <section aria-labelledby="upcoming" className="space-y-3">
            <h2 id="upcoming" className="type-h3">
              Upcoming
            </h2>
            {upcoming.length > 0 ? (
              upcoming.map((appointment) => (
                <AppointmentCard key={appointment.id} appointment={appointment} isExpert={false} homework={homework.get(appointment.id) ?? null} />
              ))
            ) : (
              <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Nothing coming up.</p>
            )}
          </section>

          {earlier.length > 0 && (
            <section aria-labelledby="earlier" className="space-y-3">
              <h2 id="earlier" className="type-h3">
                Earlier
              </h2>
              {earlier.map((appointment) => (
                <AppointmentCard key={appointment.id} appointment={appointment} isExpert={false} homework={homework.get(appointment.id) ?? null} />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
