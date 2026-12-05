import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { notFound } from "next/navigation"
import { BookingPage } from "@/components/booking-page"
import { loadBookingPage } from "@/lib/booking-page-server"
import { BRAND } from "@/lib/brand"

interface Props {
  params: Promise<{ handle: string; service: string }>
}

async function load(params: Props["params"]) {
  const { handle, service: slug } = await params
  const data = await loadBookingPage(handle)
  const service = data.services.find((s) => s.slug === decodeURIComponent(slug).toLowerCase())
  if (!service) notFound()
  return { data, service }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { data, service } = await load(params)
  const t = await getTranslations("booking.meta")
  return {
    title: t("serviceTitle", { service: service.name, name: data.expert.name }),
    description: t("serviceDescription", { service: service.name, name: data.expert.name, brand: BRAND.name }),
  }
}

/** One lesson type on an expert's booking page: speakpick.com/<handle>/<lesson>. */
export default async function HandleServicePage({ params }: Props) {
  const { data, service } = await load(params)
  return <BookingPage data={data} serviceId={service.id} />
}
