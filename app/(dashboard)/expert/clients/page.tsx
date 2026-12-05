import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { ClientsList, type ClientRow } from "@/components/clients-list"
import { PageHeader } from "@/components/page-header"
import { isAhead, tookPlace } from "@/lib/call-window"
import { fieldArgs } from "@/lib/expert-field"
import { requireExpert } from "@/lib/expert-server"
import { dashboardLocale } from "@/lib/i18n-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "clients" })
  return { title: t("listPage.meta.title") }
}

export default async function ClientsPage() {
  const { supabase, expert } = await requireExpert()
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "clients" })
  const words = fieldArgs(expert.field)

  const [{ data: clients }, { data: bookings }] = await Promise.all([
    supabase.from("clients").select("id, name, email, contact, notes, created_at").eq("expert_id", expert.id).order("name"),
    supabase
      .from("appointments")
      .select("client_id, status, scheduled_at, duration_minutes")
      .eq("expert_id", expert.id)
      .in("status", ["pending", "approved", "completed"]),
  ])

  // What each client has had and has coming, worked out once here.
  const now = Date.now()
  const stats = new Map<string, { held: number; next: string | null; last: string | null }>()
  for (const booking of (bookings ?? []) as { client_id: string; status: string; scheduled_at: string; duration_minutes: number }[]) {
    const entry = stats.get(booking.client_id) ?? { held: 0, next: null, last: null }
    if (tookPlace(booking, now)) {
      entry.held += 1
      if (!entry.last || booking.scheduled_at > entry.last) entry.last = booking.scheduled_at
    } else if (isAhead(booking, now)) {
      if (!entry.next || booking.scheduled_at < entry.next) entry.next = booking.scheduled_at
    }
    stats.set(booking.client_id, entry)
  }

  const rows: ClientRow[] = ((clients ?? []) as Omit<ClientRow, "held" | "next" | "last">[]).map((client) => ({
    ...client,
    ...(stats.get(client.id) ?? { held: 0, next: null, last: null }),
  }))

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={t("listPage.kicker")}
        title={t("listPage.title", { client: words.client })}
        description={t("listPage.text")}
      />
      <ClientsList expertId={expert.id} field={expert.field} initial={rows} />
    </div>
  )
}
