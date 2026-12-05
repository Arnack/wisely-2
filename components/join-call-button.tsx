"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ExternalLink, Video } from "lucide-react"
import { Button, type ButtonProps } from "@/components/ui/button"
import { CALL_OPENS_BEFORE_MIN, callWindowState, type CallWindowState } from "@/lib/call-window"
import { callPlaceText } from "@/lib/i18n-format"
import { safeCallUrl } from "@/lib/scheduling"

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
  /** The call room on this site. */
  href: string
  /** Set when the lesson is held elsewhere (Zoom, Meet...): the button opens that instead. */
  externalUrl?: string | null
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
  externalUrl,
  scheduledAt,
  durationMinutes,
  variant = "default",
  size,
  className,
  showHint = true,
}: JoinCallButtonProps) {
  const t = useTranslations("guest.join")
  const common = useTranslations("common")
  const state = useCallWindow(scheduledAt, durationMinutes)
  const outside = safeCallUrl(externalUrl)

  // A link of the expert's own has no opening time of ours: it is offered until the lesson is over.
  if (outside) {
    if (state === null || state === "over") return null
    return (
      <Button variant={variant} size={size} className={className} asChild>
        <a href={outside} target="_blank" rel="noopener noreferrer">
          <ExternalLink aria-hidden />
          {t("open", { place: callPlaceText(common, outside) })}
        </a>
      </Button>
    )
  }

  if (state === "open") {
    return (
      <Button variant={variant} size={size} className={className} asChild>
        <Link href={href}>
          <Video aria-hidden />
          {t("call")}
        </Link>
      </Button>
    )
  }

  if (state === "early" && showHint) {
    return (
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
        {t("opensBefore", { minutes: CALL_OPENS_BEFORE_MIN })}
      </p>
    )
  }

  return null
}
