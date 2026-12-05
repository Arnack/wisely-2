import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { HomeworkSheet } from "@/components/homework-sheet"
import { bookingByToken, bookingServer } from "@/lib/bookings-server"
import { isBookingToken } from "@/lib/bookings-http"
import { fieldArgs } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { homeworkForStudent } from "@/lib/homework-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("homework")
  return { title: t("meta.title"), robots: { index: false, follow: false } }
}

/**
 * The exercises an expert gave after a session, reached from the booking's own
 * secret link. What is rendered here holds no right answers: those stay on the
 * server until an exercise is finished.
 */
export default async function BookingHomeworkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const server = bookingServer()
  if (!server || !isBookingToken(token)) notFound()

  const [view, items] = await Promise.all([bookingByToken(server, token).catch(() => null), homeworkForStudent(server, { token })])
  if (!view || !items || items.length === 0) notFound()

  return (
    <HomeworkSheet
      initial={items}
      access={{ token }}
      from={firstName(view.expert.name)}
      pro={fieldArgs(view.expert.field).pro}
      backHref={`/b/${token}`}
    />
  )
}
