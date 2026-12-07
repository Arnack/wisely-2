import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { ChevronLeft } from "lucide-react"
import { AppointmentCard } from "@/components/appointment-card"
import { AddSession } from "@/components/add-session"
import { ClientKept } from "@/components/client-kept"
import { ClientHomework } from "@/components/client-homework"
import { ClientRecord } from "@/components/client-record"
import { MessageThread } from "@/components/message-thread"
import { PackageCard } from "@/components/package-card"
import { PageHeader } from "@/components/page-header"
import { ShareLink } from "@/components/share-link"
import { isUuid } from "@/lib/bookings-http"
import { BRAND } from "@/lib/brand"
import { isAhead } from "@/lib/call-window"
import { emailConfigured } from "@/lib/email"
import { fieldArgs } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { requireExpert } from "@/lib/expert-server"
import { dateLocale } from "@/lib/i18n"
import { callPlaceText } from "@/lib/i18n-format"
import { dashboardLocale } from "@/lib/i18n-server"
import type { PackageView } from "@/lib/packages-server"
import { packageSummary } from "@/lib/packages-server"
import { formatInZone } from "@/lib/scheduling"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "clients" })
  return { title: t("clientPage.meta.title") }
}

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()

  const { supabase, expert } = await requireExpert()
  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "clients" })
  const common = await getTranslations({ locale, namespace: "common" })
  const chat = await getTranslations({ locale, namespace: "chat" })
  const words = fieldArgs(expert.field)

  // Row level security shows an expert only their own clients.
  const { data: client } = await supabase
    .from("clients")
    .select("id, name, email, contact, notes, user_id, created_at")
    .eq("id", id)
    .eq("expert_id", expert.id)
    .maybeSingle()
  if (!client) notFound()

  const [{ data: rows }, { data: serviceRows }, { data: own }, { data: packRows }] = await Promise.all([
    supabase
      .from("appointments")
      .select("*, clients(id, name, email, contact), reviews(rating, comment), session_notes(notes, words, homework, shared_at), homework(id, title, homework_attempts(n, score, total))")
      .eq("client_id", client.id)
      .order("scheduled_at", { ascending: false })
      .limit(200),
    // For adding a session for this client by hand.
    supabase
      .from("services")
      .select("id, name, duration_minutes, price_cents")
      .eq("expert_id", expert.id)
      .eq("is_active", true)
      .order("position")
      .order("created_at"),
    supabase.from("expert_private").select("call_link").eq("expert_id", expert.id).maybeSingle(),
    // Their packages, without the links: those are the client's.
    supabase.rpc("packages_of_client", { p_client_id: client.id }),
  ])
  const packages = ((packRows ?? []) as unknown as PackageView[]).map((pack) => packageSummary(pack, false))
  const usualPlace = expert.call_place === "link" && own?.call_link ? callPlaceText(common, own.call_link) : t("clientPage.room", { brand: BRAND.name })

  // A request the client never paid for never reached this expert.
  const bookings: any[] = (rows ?? []).filter((row: any) => !(row.payment_status === "released" && !row.stripe_payment_intent_id))
  const now = Date.now()
  const ahead = bookings.filter((row) => isAhead(row, now)).reverse()
  const earlier = bookings.filter((row) => !isAhead(row, now))
  // Sessions that took place: done, or confirmed and behind us.
  const held = earlier.filter((row) => row.status === "completed" || row.status === "approved")
  const since = held.length
    ? formatInZone(held[held.length - 1].scheduled_at, expert.timezone, { month: "long", year: "numeric" }, dateLocale(locale))
    : ""

  return (
    <div className="space-y-6">
      <Link
        href="/expert/clients"
        className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {t("clientPage.back", { client: words.client })}
      </Link>

      <PageHeader
        kicker={client.user_id ? t("clientPage.kickerAccount", { client: words.client }) : t("clientPage.kicker", { client: words.client })}
        title={client.name}
        description={held.length ? t("clientPage.since", { count: held.length, meeting: words.meeting, date: since }) : undefined}
      >
        <AddSession
          field={expert.field}
          timezone={expert.timezone}
          services={(serviceRows ?? []) as { id: string; name: string; duration_minutes: number; price_cents: number }[]}
          clients={[{ id: client.id, name: client.name, email: client.email }]}
          clientId={client.id}
          usualPlace={usualPlace}
          emails={emailConfigured()}
        />
        <ShareLink path={`/${expert.handle}`} label={t("clientPage.copyLink")} />
      </PageHeader>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-6">
          <ClientRecord
            client={{ id: client.id, name: client.name, email: client.email, contact: client.contact, notes: client.notes }}
            field={expert.field}
            removable={bookings.length === 0 && (rows ?? []).length === 0}
          />
          <ClientKept
            // Notes belong to sessions that were on: a cancelled one keeps nothing.
            sessions={bookings.filter((row) => row.status === "approved" || row.status === "completed")}
            field={expert.field} name={firstName(client.name)} timezone={expert.timezone} />
          <ClientHomework sessions={bookings} field={expert.field} name={firstName(client.name)} timezone={expert.timezone} />
        </div>

        <div className="space-y-8">
          {packages.length > 0 && (
            <section aria-labelledby="client-packages" className="space-y-3">
              <h2 id="client-packages" className="type-h3">
                {t("clientPage.packages")}
              </h2>
              {packages.map((pack) => (
                <PackageCard key={pack.id} pack={pack} side="expert" />
              ))}
            </section>
          )}

          <section aria-labelledby="client-messages" className="space-y-3">
            <h2 id="client-messages" className="type-h3">
              {chat("title")}
            </h2>
            <MessageThread access={{ client: client.id }} side="expert" name={firstName(client.name)} field={expert.field} className="h-[22rem]" />
          </section>

          <section aria-labelledby="client-ahead" className="space-y-3">
            <h2 id="client-ahead" className="type-h3">
              {t("clientPage.ahead.title")}
            </h2>
            {ahead.length > 0 ? (
              ahead.map((row) => <AppointmentCard key={row.id} appointment={row} isExpert field={expert.field} pro={expert.subscription_type === "premium"} />)
            ) : (
              <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
                {t("clientPage.ahead.empty", { meeting: words.meeting })}
              </p>
            )}
          </section>

          {earlier.length > 0 && (
            <section aria-labelledby="client-earlier" className="space-y-3">
              <h2 id="client-earlier" className="type-h3">
                {t("clientPage.earlier.title")}
              </h2>
              {earlier.map((row) => (
                <AppointmentCard key={row.id} appointment={row} isExpert field={expert.field} pro={expert.subscription_type === "premium"} />
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
