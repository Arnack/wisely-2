import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { HoursEditor } from "@/components/hours-editor"
import { PageHeader } from "@/components/page-header"
import { fieldArgs } from "@/lib/expert-field"
import { requireExpert } from "@/lib/expert-server"
import { dashboardLocale } from "@/lib/i18n-server"
import type { DayOverride, HoursRule } from "@/lib/scheduling"

export async function generateMetadata(): Promise<Metadata> {
  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "offer.availability" })
  return { title: t("meta.title") }
}

export default async function HoursPage() {
  const { supabase, expert } = await requireExpert()
  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "offer.availability" })
  // Yesterday in UTC, so that "today" is still listed wherever the expert is.
  const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)

  const [{ data: rules }, { data: overrides }] = await Promise.all([
    supabase
      .from("availability_rules")
      .select("weekday, start_minute, end_minute")
      .eq("expert_id", expert.id)
      .order("weekday")
      .order("start_minute"),
    supabase
      .from("availability_overrides")
      .select("day, start_minute, end_minute")
      .eq("expert_id", expert.id)
      .gte("day", since)
      .order("day")
      .order("start_minute"),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={t("kicker")}
        title={t("title")}
        description={t("text", { client: fieldArgs(expert.field).client })}
      />

      <HoursEditor
        expertId={expert.id}
        field={expert.field}
        timezone={expert.timezone}
        rules={((rules ?? []) as { weekday: number; start_minute: number; end_minute: number }[]).map(
          (rule): HoursRule => ({ weekday: rule.weekday, start: rule.start_minute, end: rule.end_minute }),
        )}
        overrides={(overrides ?? []) as DayOverride[]}
        confirmMode={expert.confirm_mode}
        minNoticeMinutes={expert.min_notice_minutes}
        horizonDays={expert.horizon_days}
        bufferMinutes={expert.buffer_minutes}
      />
    </div>
  )
}
