import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** The first set-up steps. Names the messages its components ask for in the browser. */
export default function SetupWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.setup}>{children}</PageWords>
}
