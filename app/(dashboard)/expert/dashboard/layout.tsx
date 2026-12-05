import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** The schedule page at its own address (it is also the home page of someone with a booking page). Names the messages its components ask for in the browser. */
export default function ScheduleWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.schedule}>{children}</PageWords>
}
