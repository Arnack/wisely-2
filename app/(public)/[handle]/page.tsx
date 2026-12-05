import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { BookingPage } from "@/components/booking-page"
import { loadBookingPage } from "@/lib/booking-page-server"
import { BRAND } from "@/lib/brand"
import { fieldArgs } from "@/lib/expert-field"

interface Props {
  params: Promise<{ handle: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle } = await params
  const { expert } = await loadBookingPage(handle)
  const t = await getTranslations("booking.meta")
  const { meeting } = fieldArgs(expert.field)
  return {
    title: expert.name ? t("title", { name: expert.name }) : t("titleNoName", { meeting }),
    description: expert.title
      ? t("descriptionWithTitle", { title: expert.title, meeting, brand: BRAND.name })
      : t("description", { meeting, brand: BRAND.name }),
  }
}

/** An expert's booking page: speakpick.com/<handle>. */
export default async function HandlePage({ params }: Props) {
  const { handle } = await params
  const data = await loadBookingPage(handle)
  return <BookingPage data={data} serviceId={null} />
}
