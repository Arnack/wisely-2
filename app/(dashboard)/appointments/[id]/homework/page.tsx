import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { HomeworkSheet } from "@/components/homework-sheet"
import { LocaleProvider } from "@/components/locale-provider"
import { bookingServer } from "@/lib/bookings-server"
import { isUuid } from "@/lib/bookings-http"
import { fieldArgs } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { homeworkForStudent } from "@/lib/homework-server"
import { appLocale } from "@/lib/i18n-server"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await appLocale(), namespace: "homework" })
  return { title: t("meta.title") }
}

/** The exercises given after one of the signed-in person's own bookings. */
export default async function AppointmentHomeworkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const server = bookingServer()
  if (!server || !isUuid(id)) notFound()

  const supabase = await createClient()
  const user = await getViewer()
  if (!user) redirect("/login")

  // The database checks that the booking is this account's; anyone else gets nothing.
  const items = await homeworkForStudent(server, { appointmentId: id, userId: user.id })
  if (!items || items.length === 0) notFound()

  const { data: booking } = await supabase.from("appointments").select("expert_profiles(field, users(full_name))").eq("id", id).maybeSingle()
  const expert = booking?.expert_profiles as { field?: string; users?: { full_name?: string } | null } | null | undefined

  // This page is translated, unlike the signed-in pages around it: it is in the student's own language.
  return (
    <LocaleProvider locale={await appLocale()}>
      <HomeworkSheet
        initial={items}
        access={{ appointmentId: id }}
        from={firstName(expert?.users?.full_name ?? "")}
        pro={fieldArgs(expert?.field).pro}
        backHref="/appointments"
      />
    </LocaleProvider>
  )
}
