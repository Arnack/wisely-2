import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { PackagePage } from "@/components/package-page"
import { bookingServer } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { emailConfigured } from "@/lib/email"
import { firstName } from "@/lib/format"
import { packageByToken, packageSummary } from "@/lib/packages-server"
import type { Service } from "@/lib/scheduling"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guest.pack")
  return { title: t("metaTitle"), robots: { index: false, follow: false } }
}

/**
 * A package's own page, reached by its secret link: what is left, booking the
 * next lesson, the lessons booked so far, and refunding what is left. Whoever
 * holds the link is the package's student, with or without an account.
 */
export default async function PackageLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const server = bookingServer()
  if (!server || !isBookingToken(token)) notFound()

  const view = await packageByToken(server, token).catch(() => null)
  // A package that was never charged does not exist for anyone.
  if (!view || view.status === "released") notFound()

  const supabase = await createClient()
  const [{ data: expert }, user] = await Promise.all([
    supabase.from("expert_profiles").select("is_available, horizon_days, call_place").eq("id", view.expert.id).maybeSingle(),
    getViewer(),
  ])

  // The one lesson type the package is for, at its price in the package. Booked only while it is
  // offered as it was bought: the same length.
  const service: Service | null =
    view.service && view.service.active && view.service.minutes === view.minutes
      ? {
          id: view.service.id,
          expert_id: view.expert.id,
          slug: view.service.slug,
          name: view.service.name,
          description: "",
          duration_minutes: view.minutes,
          price_cents: view.lesson_cents,
          pay_online: true,
          newcomers_only: false,
          is_active: true,
          position: 0,
        }
      : null

  return (
    <PackagePage
      pack={packageSummary(view, true)}
      bookings={view.bookings.map((booking) => ({
        token: booking.token,
        scheduledAt: booking.scheduled_at,
        status: booking.status,
        counted: booking.counted,
      }))}
      expert={{
        id: view.expert.id,
        name: firstName(view.expert.name),
        fullName: view.expert.name,
        field: view.expert.field,
        confirmMode: view.expert.confirm_mode,
        isAvailable: expert?.is_available ?? false,
        horizonDays: expert?.horizon_days ?? 60,
        callPlace: expert?.call_place === "link" ? "link" : "room",
      }}
      service={service}
      // The expert opening their client's link sees it, and books nothing from it.
      ownerView={user?.id === view.expert.user_id}
      emails={emailConfigured()}
    />
  )
}
