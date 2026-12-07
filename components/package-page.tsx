"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { BookingFlow } from "@/components/booking-flow"
import { LocalTime } from "@/components/local-time"
import { PackageCard } from "@/components/package-card"
import { ShareLink } from "@/components/share-link"
import { fieldArgs } from "@/lib/expert-field"
import type { PackageSummary } from "@/lib/packages"
import type { CallPlace, ConfirmMode, Service } from "@/lib/scheduling"

interface PackagePageProps {
  pack: PackageSummary
  bookings: {
    token: string | null
    scheduledAt: string
    status: "pending" | "approved" | "declined" | "completed" | "cancelled"
    /** Whether it uses one of the package's lessons. */
    counted: boolean
  }[]
  expert: {
    id: string
    name: string
    fullName: string
    field: string
    confirmMode: ConfirmMode
    isAvailable: boolean
    horizonDays: number
    callPlace: CallPlace
  }
  /** The lesson type, while it is offered as it was bought; null when it is not. */
  service: Service | null
  /** The expert is looking at their client's package. */
  ownerView: boolean
  emails: boolean
}

/** A package's own page: what is left, the next lesson to book, the lessons so far, the refund of the rest. */
export function PackagePage({ pack, bookings, expert, service, ownerView, emails }: PackagePageProps) {
  const t = useTranslations("guest.pack")
  const { meeting } = fieldArgs(expert.field)
  const active = pack.status === "active"
  const ranOut = pack.expiresAt !== null && new Date(pack.expiresAt).getTime() < Date.now()
  const canBook = active && pack.left > 0 && !pack.frozen && !pack.refunding && !ranOut && !ownerView

  const statusText = (booking: PackagePageProps["bookings"][number]) => {
    switch (booking.status) {
      case "approved":
        // Confirmed and over: it took place, whether or not anyone marked it.
        return new Date(booking.scheduledAt).getTime() + pack.minutes * 60_000 < Date.now()
          ? t("lesson.tookPlace")
          : t("lesson.booked")
      case "pending":
        return booking.counted ? t("lesson.waiting", { name: expert.name }) : t("lesson.lapsed")
      case "completed":
        return t("lesson.tookPlace")
      case "declined":
        return t("lesson.declined")
      default:
        return booking.counted ? t("lesson.used") : t("lesson.back")
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="space-y-1">
        <p className="text-sm font-medium text-muted-foreground">{t("kicker", { meeting })}</p>
        <h1 className="type-h1 text-balance">{t("titleWith", { title: pack.title, name: pack.expertName })}</h1>
      </div>

      <PackageCard pack={{ ...pack, token: ownerView ? null : pack.token }} side="client" open={false} />

      {canBook &&
        (service && expert.isAvailable ? (
          <section id="book" aria-labelledby="book-next" className="panel-action scroll-mt-20 overflow-hidden">
            <h2 id="book-next" className="type-h3 border-b bg-background px-5 py-3.5">
              {t("bookNext", { meeting })}
            </h2>
            <BookingFlow
              expert={expert}
              services={[service]}
              initialServiceId={service.id}
              takesPayment={false}
              viewer={null}
              emails={emails}
              fromPackage={{ token: pack.token as string, left: pack.left, expiresAt: pack.expiresAt }}
            />
          </section>
        ) : (
          <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
            {service ? t("closed", { name: expert.name }) : t("changed", { meeting })}
          </p>
        ))}

      {bookings.length > 0 && (
        <section aria-labelledby="pack-lessons" className="rounded-xl border bg-card px-5 sm:px-6">
          <h2 id="pack-lessons" className="type-h3 pt-5">
            {t("lessonsTitle", { meeting })}
          </h2>
          <ul className="mt-2 divide-y">
            {bookings.map((booking) => (
              <li key={`${booking.scheduledAt}-${booking.token}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <span className="min-w-0">
                  <LocalTime iso={booking.scheduledAt} variant="datetime" className="font-medium first-letter:uppercase" />
                  <span className="block text-muted-foreground">{statusText(booking)}</span>
                </span>
                {booking.token && !ownerView && (
                  <Link href={`/b/${booking.token}`} className="font-medium text-brand underline-offset-4 hover:underline">
                    {t("lesson.open")}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!ownerView && pack.token && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t("keepLink", { meeting })}</p>
          <ShareLink path={`/p/${pack.token}`} label={t("copyLink")} variant="outline" />
        </div>
      )}
    </div>
  )
}
