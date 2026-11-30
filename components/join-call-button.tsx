"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Video } from "lucide-react"
import { Button, type ButtonProps } from "@/components/ui/button"
import { CALL_OPENS_BEFORE_MIN, callWindowState, type CallWindowState } from "@/lib/call-window"

/** Where a call stands right now. `null` until mounted, so server and client agree. */
export function useCallWindow(scheduledAt: string, durationMinutes?: number | null): CallWindowState | null {
  const [state, setState] = useState<CallWindowState | null>(null)

  useEffect(() => {
    const update = () => setState(callWindowState(scheduledAt, durationMinutes))
    update()
    const timer = setInterval(update, 30_000)
    return () => clearInterval(timer)
  }, [scheduledAt, durationMinutes])

  return state
}

interface JoinCallButtonProps {
  href: string
  scheduledAt: string
  durationMinutes?: number | null
  variant?: ButtonProps["variant"]
  size?: ButtonProps["size"]
  className?: string
  /** Say when the call opens while it is still too early. On by default. */
  showHint?: boolean
}

/** "Join call" while the call is open; a plain line saying when it opens before that. */
export function JoinCallButton({
  href,
  scheduledAt,
  durationMinutes,
  variant = "default",
  size,
  className,
  showHint = true,
}: JoinCallButtonProps) {
  const state = useCallWindow(scheduledAt, durationMinutes)

  if (state === "open") {
    return (
      <Button variant={variant} size={size} className={className} asChild>
        <Link href={href}>
          <Video aria-hidden />
          Join call
        </Link>
      </Button>
    )
  }

  if (state === "early" && showHint) {
    return (
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
        The call opens {CALL_OPENS_BEFORE_MIN} minutes before the start.
      </p>
    )
  }

  return null
}
