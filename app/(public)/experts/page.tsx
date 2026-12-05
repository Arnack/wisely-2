import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { createClient } from "@/lib/supabase/server"
import { ExpertsSearch } from "@/components/experts-search"
import { LocaleProvider } from "@/components/locale-provider"
import { PageHeader } from "@/components/page-header"
import { isExpertField, offeredField } from "@/lib/expert-field"
import { PAGE_NAMESPACES } from "@/lib/i18n"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("directory")
  return { title: t("meta.title") }
}

interface ExpertsPageProps {
  searchParams: Promise<{ field?: string }>
}

export default async function ExpertsPage({ searchParams }: ExpertsPageProps) {
  const { field: requested } = await searchParams
  const field = isExpertField(requested) ? offeredField(requested) : "all"
  const supabase = await createClient()

  // The first page of results, already narrowed to the field in the address.
  let query = supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(
        full_name,
        avatar_url
      ),
      services(price_cents, is_active, newcomers_only)
    `)
    .eq("is_available", true)
    // The directory lists only those who asked to be in it.
    .eq("listed", true)
  if (field !== "all") query = query.eq("field", field)
  const { data: experts } = await query
    .order("subscription_type", { ascending: false })
    .order("rating", { ascending: false })

  // Tags and taught languages of everyone available, for the filters.
  const { data: allExperts } = await supabase
    .from("expert_profiles")
    .select("expertise_areas, teaches, field")
    .eq("is_available", true)
    .eq("listed", true)

  const sorted = (values: string[]) => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b))
  const allExpertiseAreas = sorted((allExperts ?? []).flatMap((expert: any) => expert.expertise_areas || []))
  const languages = sorted(
    (allExperts ?? []).filter((expert: any) => expert.field === "languages").flatMap((expert: any) => expert.teaches || []),
  )

  const t = await getTranslations("directory")
  // Pages made before consulting had its own name are listed under it, with its header.
  const header = field === "it" ? "consulting" : field

  return (
    // The layout gives the browser the messages of the pages a student uses; the directory is given its own here.
    <LocaleProvider namespaces={PAGE_NAMESPACES.directory}>
      <div className="space-y-6">
        <PageHeader
          kicker={t(`header.${header}.kicker`)}
          title={t(`header.${header}.title`)}
          description={t(`header.${header}.description`)}
        />

        <ExpertsSearch initialExperts={experts || []} expertiseAreas={allExpertiseAreas} languages={languages} />
      </div>
    </LocaleProvider>
  )
}
