import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** An expert's clients, and one client's record. Names the messages its components ask for in the browser. */
export default function ClientsWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.clients}>{children}</PageWords>
}
