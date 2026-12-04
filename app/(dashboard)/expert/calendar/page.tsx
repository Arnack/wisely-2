import { redirect } from "next/navigation"

/** An old address. Open times come from weekly hours now. */
export default function Moved() {
  redirect("/expert/hours")
}
