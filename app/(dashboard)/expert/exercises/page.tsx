import Link from "next/link"
import { Plus } from "lucide-react"
import { ExerciseLibrary, type LibraryRow } from "@/components/exercise-library"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { fieldWords } from "@/lib/expert-field"
import { requireExpert } from "@/lib/expert-server"

export const metadata = { title: "Exercises" }

export default async function ExercisesPage() {
  const { supabase, expert } = await requireExpert()
  const words = fieldWords(expert.field)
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
        kicker="Teaching"
        title="Exercises"
        description={`Gap-fills, word dragging, matching and sorting you write yourself. Show one in a call and watch your ${words.client} answer it.`}
      >
        {/* With nothing in the library yet, the empty list makes the same offer. */}
        {pro && rows.length > 0 && (
          <Button variant="pen" asChild>
            <Link href="/expert/exercises/new">
              <Plus aria-hidden />
              New exercise
            </Link>
          </Button>
        )}
      </PageHeader>

      {!pro && (
        <div className="panel-action flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5">
          <div className="min-w-0 max-w-prose">
            <p className="font-medium">Exercises are part of Pro</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {rows.length > 0
                ? "Your library is kept. With Pro you can change it, add to it and show it in a call again."
                : `Write an exercise in a few lines, show it during a ${words.meeting}, and see each answer as your ${words.client} gives it.`}
            </p>
          </div>
          <Button variant="pen" asChild>
            <Link href="/billing">See Pro</Link>
          </Button>
        </div>
      )}

      {(pro || rows.length > 0) && <ExerciseLibrary initial={rows} pro={pro} />}
    </div>
  )
}
