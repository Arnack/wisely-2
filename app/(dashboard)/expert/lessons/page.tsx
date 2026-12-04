import { LessonTypes } from "@/components/lesson-types"
import { MeetingPlace } from "@/components/meeting-place"
import { PageHeader } from "@/components/page-header"
import { expertTakesPayment } from "@/lib/bookings-server"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { requireExpert } from "@/lib/expert-server"
import type { Service } from "@/lib/scheduling"

export async function generateMetadata() {
  const { expert } = await requireExpert()
  return { title: `${capitalise(fieldWords(expert.field).meeting)}s` }
}

export default async function LessonsPage() {
  const { supabase, expert } = await requireExpert()
  const words = fieldWords(expert.field)

  const [{ data: services }, { data: privateRow }, takesPayment] = await Promise.all([
    supabase.from("services").select("*").eq("expert_id", expert.id).order("position").order("created_at"),
    supabase.from("expert_private").select("call_link, contact_note, pay_note").eq("expert_id", expert.id).maybeSingle(),
    expertTakesPayment(expert.id),
  ])

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker="Booking page"
        title={`${capitalise(words.meeting)}s`}
        description={`What ${words.client}s can book: each kind of ${words.meeting} has its own length and price.`}
      />

      <LessonTypes
        expertId={expert.id}
        handle={expert.handle}
        field={expert.field}
        pro={expert.subscription_type === "premium"}
        takesPayment={takesPayment}
        initial={(services ?? []) as Service[]}
      />

      <MeetingPlace
        expertId={expert.id}
        field={expert.field}
        initialPlace={expert.call_place}
        initialLink={privateRow?.call_link ?? ""}
        initialContact={privateRow?.contact_note ?? ""}
        initialPay={privateRow?.pay_note ?? ""}
      />
    </div>
  )
}
