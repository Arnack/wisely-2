import { notFound, redirect } from "next/navigation"
import { ExerciseEditor, NEW_EXERCISE, type ExerciseDraft } from "@/components/exercise-editor"
import { isUuid } from "@/lib/bookings-http"
import { isKind } from "@/lib/exercises"
import { requireExpert } from "@/lib/expert-server"

export const metadata = { title: "Exercise" }

/** Write a new exercise (`/expert/exercises/new`) or change one of your own. */
export default async function ExercisePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, expert } = await requireExpert()
  // Without Pro nothing can be saved, so there is nothing to do here.
  if (expert.subscription_type !== "premium") redirect("/expert/exercises")

  const { data: named } = await supabase.from("exercises").select("lesson").eq("expert_id", expert.id).neq("lesson", "")
  const lessons = [...new Set((named ?? []).map((row) => row.lesson as string))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  let initial: ExerciseDraft = NEW_EXERCISE
  if (id !== "new") {
    if (!isUuid(id)) notFound()
    const { data } = await supabase
      .from("exercises")
      .select("id, kind, title, instruction, lesson, source, sequence, passage, link")
      .eq("id", id)
      .eq("expert_id", expert.id)
      .maybeSingle()
    if (!data || !isKind(data.kind)) notFound()
    initial = {
      id: data.id,
      kind: data.kind,
      title: data.title,
      instruction: data.instruction,
      lesson: data.lesson,
      source: data.source,
      sequence: data.sequence,
      passage: data.passage,
      link: data.link,
    }
  }

  return <ExerciseEditor initial={initial} lessons={lessons} />
}
