"use client"

import { useRouter } from "next/navigation"
import { Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/page-header"
import { TEST_ROOM_PREFIX } from "@/lib/call-window"

const STEPS = [
  {
    title: "Start a test call",
    text: "You'll see yourself first, with the camera and microphone switches.",
  },
  {
    title: "Open the link somewhere else",
    text: "Copy the link from the call and open it in another browser or on your phone, signed in.",
  },
  {
    title: "Check both sides",
    text: "You should see and hear yourself on the other device. Try the chat and screen sharing too.",
  },
]

/** A room nobody else can guess. */
function newTestRoom() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return TEST_ROOM_PREFIX + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export default function CallDemoPage() {
  const router = useRouter()

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <PageHeader
        kicker="Calls"
        title="Test a call"
        description="Check your camera, microphone and connection before a session. Calls run right here on the site, directly between the two people on them."
      />

      <ol className="row-list">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-5 p-5">
            <span aria-hidden className="font-heading text-3xl leading-none text-brand tabular-nums">
              {index + 1}
            </span>
            <div>
              <h2 className="type-h3">{step.title}</h2>
              <p className="mt-1 text-muted-foreground">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button variant="pen" size="lg" onClick={() => router.push(`/call/${newTestRoom()}`)}>
          <Video aria-hidden />
          Start a test call
        </Button>
        <p className="text-[0.8125rem] leading-5 text-muted-foreground">
          Nothing is recorded. On a few strict networks a direct call can't connect; mobile data usually works.
        </p>
      </div>
    </div>
  )
}
