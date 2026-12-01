import { createClient } from "@/lib/supabase/server"
import { ExpertsSearch } from "@/components/experts-search"
import { PageHeader } from "@/components/page-header"

export const metadata = { title: "Find an expert" }

export default async function ExpertsPage() {
  const supabase = await createClient()

  // Get all expert profiles with user data for initial load
  const { data: experts } = await supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(
        full_name,
        avatar_url,
        email
      )
    `)
    .eq("is_available", true)
    .order("subscription_type", { ascending: false })
    .order("rating", { ascending: false })

  // Get all unique expertise areas for filters
  const { data: allExperts } = await supabase
    .from("expert_profiles")
    .select("expertise_areas")
    .eq("is_available", true)

  const allExpertiseAreas = (
    Array.from(new Set(allExperts?.flatMap((expert: any) => expert.expertise_areas || []) || [])) as string[]
  ).sort()

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Experts"
        title="Find an expert"
        description="Every profile shows the hourly rate. You only pick a time once you have chosen who."
      />

      <ExpertsSearch initialExperts={experts || []} expertiseAreas={allExpertiseAreas} />
    </div>
  )
}
