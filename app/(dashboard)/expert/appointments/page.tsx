import { redirect } from "next/navigation"

/** An old address. Bookings are on the schedule now. */
export default function Moved() {
  redirect("/")
}
