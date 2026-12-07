import type { Metadata } from "next"
import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { CalendarPlus, CircleCheck, Search, TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { AppointmentCard } from "@/components/appointment-card"
import { PackageCard } from "@/components/package-card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/page-header"
import { EmptyState } from "@/components/empty-state"
import { bookingServer } from "@/lib/booking-db"
import { CALL_OPENS_BEFORE_MIN, isAhead } from "@/lib/call-window"
import { homeworkCounts } from "@/lib/homework-server"
import { dashboardLocale } from "@/lib/i18n-server"
import { packageSummary, packagesForUser } from "@/lib/packages-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "card.bookings" })
  return { title: t("title") }
}

// Why the call page sent someone back here: its code, and the message that says it.
const CALL_ERRORS = new Map<string, "appointmentNotFound" | "accessDenied" | "notApproved" | "timeInvalid" | "roomInvalid">([
  ["appointment-not-found", "appointmentNotFound"],
  ["access-denied", "accessDenied"],
  ["appointment-not-approved", "notApproved"],
  ["call-time-invalid", "timeInvalid"],
  ["room-invalid", "roomInvalid"],
])

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; booking?: string }>
}) {
  const { error, booking } = await searchParams
  const supabase = await createClient()

  const user = await getViewer()

  if (!user) return null

  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "card.bookings" })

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
  const [homework, packs] = await Promise.all([
    server ? homeworkCounts(server, user.id) : new Map<string, { total: number; done: number }>(),
    // Packages with lessons still to book or refund; their links are this account's own.
    server ? packagesForUser(server, user.id).catch(() => []) : [],
  ])
  const packages = packs.filter((pack) => pack.left > 0 || pack.refunding).map((pack) => packageSummary(pack, true))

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
  const errorKey = error ? CALL_ERRORS.get(error) : undefined
  const errorMessage = errorKey ? t(`callError.${errorKey}`, { minutes: CALL_OPENS_BEFORE_MIN }) : undefined

  return (
    <div className="space-y-8">
      <PageHeader kicker={t("kicker")} title={t("title")} description={t("description")}>
        <Button variant="outline" asChild>
          <Link href="/experts">
            <Search aria-hidden />
            {t("find")}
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
          {booking === "held" ? t("sent.held") : t("sent.processing")}
        </p>
      )}

      {packages.length > 0 && (
        <section aria-labelledby="packages" className="space-y-3">
          <h2 id="packages" className="type-h3">
            {t("packages")}
          </h2>
          {packages.map((pack) => (
            <PackageCard key={pack.id} pack={pack} side="client" />
          ))}
        </section>
      )}

      {all.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={CalendarPlus}
            title={t("empty.title")}
            description={t("empty.text")}
          >
            <Button variant="pen" asChild>
              <Link href="/experts">{t("empty.find")}</Link>
            </Button>
          </EmptyState>
        </div>
      ) : (
        <>
          <section aria-labelledby="upcoming" className="space-y-3">
            <h2 id="upcoming" className="type-h3">
              {t("upcoming.title")}
            </h2>
            {upcoming.length > 0 ? (
              upcoming.map((appointment) => (
                <AppointmentCard key={appointment.id} appointment={appointment} isExpert={false} homework={homework.get(appointment.id) ?? null} />
              ))
            ) : (
              <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{t("upcoming.none")}</p>
            )}
          </section>

          {earlier.length > 0 && (
            <section aria-labelledby="earlier" className="space-y-3">
              <h2 id="earlier" className="type-h3">
                {t("earlier")}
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
