import { redirect } from "next/navigation"

// Test calls start from /call-demo, which creates a private test room.
export default function TestCallPage() {
  redirect("/call-demo")
}
