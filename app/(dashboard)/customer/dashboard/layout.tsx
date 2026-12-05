import type React from "react"
import { PageWords } from "@/components/page-words"
import { PAGE_WORDS } from "@/lib/i18n"

/** A student's home at its own address (it is also their home page). Names the messages its components ask for in the browser. */
export default function BookingsWords({ children }: { children: React.ReactNode }) {
  return <PageWords names={PAGE_WORDS.bookings}>{children}</PageWords>
}
