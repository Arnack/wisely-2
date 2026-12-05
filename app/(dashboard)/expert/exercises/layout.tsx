import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** The exercise library and editor. Names the messages its components ask for in the browser. */
export default function ExercisesWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.exercises}>{children}</PageWords>
}
