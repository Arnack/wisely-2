import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { ExerciseEditor, NEW_EXERCISE, type ExerciseDraft } from "@/components/exercise-editor"
import { draftsConfigured } from "@/lib/ai-drafts"
import { isUuid } from "@/lib/bookings-http"
import { isKind } from "@/lib/exercises"
import { requireExpert } from "@/lib/expert-server"
import { dashboardLocale } from "@/lib/i18n-server"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "builder" })
  return { title: t("meta.editorTitle") }
}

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

  // How many of this month's AI drafts are left, when any have been used.
  const on = draftsConfigured()
  let left: number | null = null
  if (on) {
    const month = `${new Date().toISOString().slice(0, 7)}-01`
    const { data: usage } = await supabase.from("exercise_draft_usage").select("used").eq("expert_id", expert.id).eq("month", month).maybeSingle()
    if (usage) left = Math.max(0, 100 - (usage.used as number))
  }

  return <ExerciseEditor initial={initial} lessons={lessons} drafts={{ on, left }} />
}
