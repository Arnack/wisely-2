import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** The editor of an expert's public page. Names the messages its components ask for in the browser. */
export default function ProfileWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.profile}>{children}</PageWords>
}
