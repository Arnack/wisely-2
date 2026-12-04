import type { Metadata } from "next"
import { BookingPage } from "@/components/booking-page"
import { loadBookingPage } from "@/lib/booking-page-server"
import { BRAND } from "@/lib/brand"
import { fieldWords } from "@/lib/expert-field"

interface Props {
  params: Promise<{ handle: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle } = await params
  const { expert } = await loadBookingPage(handle)
  const words = fieldWords(expert.field)
  return {
    title: `Book ${expert.name || `a ${words.meeting}`}`,
    description: expert.title
      ? `${expert.title}. Pick a time and book a ${words.meeting} on ${BRAND.name}.`
      : `Pick a time and book a ${words.meeting} on ${BRAND.name}.`,
  }
}

/** An expert's booking page: speakpick.com/<handle>. */
export default async function HandlePage({ params }: Props) {
  const { handle } = await params
  const data = await loadBookingPage(handle)
  return <BookingPage data={data} serviceId={null} />
}
