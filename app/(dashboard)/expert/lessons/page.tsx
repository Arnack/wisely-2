import { redirect } from "next/navigation"

/**
 * What an expert offers used to have a page of its own. It is on the schedule
 * page now, under the schedule; this address is kept for old links and bookmarks.
 */
export default function LessonsPage() {
  redirect("/#offer")
}
