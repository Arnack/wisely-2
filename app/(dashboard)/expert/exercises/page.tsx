import type { Metadata } from "next"
import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { Plus } from "lucide-react"
import { ExerciseLibrary, type LibraryRow } from "@/components/exercise-library"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { fieldArgs } from "@/lib/expert-field"
import { requireExpert } from "@/lib/expert-server"
import { dashboardLocale } from "@/lib/i18n-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "builder" })
  return { title: t("meta.title") }
}

export default async function ExercisesPage() {
  const { supabase, expert } = await requireExpert()
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "builder" })
  const words = fieldArgs(expert.field)
  const pro = expert.subscription_type === "premium"

  const { data } = await supabase
    .from("exercises")
    .select("id, kind, title, lesson, position, items")
    .eq("expert_id", expert.id)
    .order("lesson")
    .order("position")
    .order("created_at")
  const rows = (data ?? []) as LibraryRow[]

  return (
    <div className="space-y-8 md:space-y-10">
      <PageHeader
        kicker={t("page.kicker")}
        title={t("page.title")}
        description={t("page.description", { client: words.client })}
      >
        {/* With nothing in the library yet, the empty list makes the same offer. */}
        {pro && rows.length > 0 && (
          <Button variant="pen" asChild>
            <Link href="/expert/exercises/new">
              <Plus aria-hidden />
              {t("page.new")}
            </Link>
          </Button>
        )}
      </PageHeader>

      {!pro && (
        <div className="panel-action flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5">
          <div className="min-w-0 max-w-prose">
            <p className="font-medium">{t("page.pro.title")}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {rows.length > 0 ? t("page.pro.kept") : t("page.pro.offer", { meeting: words.meeting, client: words.client })}
            </p>
          </div>
          <Button variant="pen" asChild>
            <Link href="/billing">{t("page.pro.see")}</Link>
          </Button>
        </div>
      )}

      {(pro || rows.length > 0) && <ExerciseLibrary initial={rows} pro={pro} />}
    </div>
  )
}
