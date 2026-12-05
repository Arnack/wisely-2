import type { Metadata } from "next"
import { cookies } from "next/headers"
import { getTranslations } from "next-intl/server"
import { SetupFlow } from "@/components/setup-flow"
import { WISHED_HANDLE_COOKIE } from "@/lib/auth"
import { billingConfigured } from "@/lib/billing-server"
import { BRAND } from "@/lib/brand"
import { requireExpert } from "@/lib/expert-server"
import { dashboardLocale } from "@/lib/i18n-server"
import { looksLikeHandle, type Service } from "@/lib/scheduling"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "setup" })
  return { title: t("meta.title") }
}

/**
 * The first run: what you do, a first session, your hours, your link. Four
 * short steps to a page people can book on. Each step saves as it is left, so
 * stopping half way loses nothing, and the pages behind it (Lessons, Hours,
 * Your page) change the same things later.
 */
export default async function SetupPage() {
  const { supabase, expert } = await requireExpert()

  const [{ data: services }, { data: rules }] = await Promise.all([
    supabase.from("services").select("*").eq("expert_id", expert.id).order("position").order("created_at").limit(1),
    supabase.from("availability_rules").select("weekday, start_minute, end_minute").eq("expert_id", expert.id),
  ])

  // The link asked for before signing up. Offered only on a true first run:
  // a page that already takes bookings keeps the link people have been sent.
  const firstRun = (services ?? []).length === 0 && (rules ?? []).length === 0
  const wished = firstRun ? ((await cookies()).get(WISHED_HANDLE_COOKIE)?.value ?? "") : ""

  return (
    <SetupFlow
      expert={{ id: expert.id, handle: expert.handle, field: expert.field, title: expert.title ?? "", timezone: expert.timezone }}
      service={((services ?? [])[0] as Service | undefined) ?? null}
      hours={(rules ?? []).map((rule) => ({ weekday: rule.weekday as number, start: rule.start_minute as number, end: rule.end_minute as number }))}
      wishedHandle={looksLikeHandle(wished) ? wished : null}
      site={new URL(BRAND.url).hostname.replace(/^www\./, "")}
      cards={billingConfigured()}
    />
  )
}
