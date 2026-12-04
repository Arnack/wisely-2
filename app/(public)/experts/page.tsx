import { createClient } from "@/lib/supabase/server"
import { ExpertsSearch } from "@/components/experts-search"
import { PageHeader } from "@/components/page-header"
import { isExpertField, offeredField, type ExpertField } from "@/lib/expert-field"

export const metadata = { title: "Find a tutor or an expert" }

const HEADERS: Record<ExpertField | "all", { kicker: string; title: string; description: string }> = {
  all: {
    kicker: "Directory",
    title: "Find a tutor or an expert",
    description: "Tutors, coaches, consultants and more. Every page shows the prices and the open times.",
  },
  languages: {
    kicker: "Languages",
    title: "Find a language tutor",
    description: "Every tutor's page shows the price, the open times and reviews from students who took a lesson.",
  },
  tutoring: {
    kicker: "Tutoring",
    title: "Find a tutor",
    description: "Maths, sciences, music and exam preparation. Every tutor's page shows the price and the open times.",
  },
  coaching: {
    kicker: "Coaching",
    title: "Find a coach or a mentor",
    description: "Careers, skills, habits and sport. Prices are on every page.",
  },
  consulting: {
    kicker: "Consulting",
    title: "Find a consultant",
    description: "IT, business, design, law and money. Prices are on every page.",
  },
  // Pages made before consulting had its own name; they are listed under it.
  it: {
    kicker: "Consulting",
    title: "Find a consultant",
    description: "IT, business, design, law and money. Prices are on every page.",
  },
  other: {
    kicker: "Other fields",
    title: "Find an expert",
    description: "Anything people book time for. Prices are on every page.",
  },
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

  const header = HEADERS[field]

  return (
    <div className="space-y-6">
      <PageHeader kicker={header.kicker} title={header.title} description={header.description} />

      <ExpertsSearch initialExperts={experts || []} expertiseAreas={allExpertiseAreas} languages={languages} />
    </div>
  )
}
