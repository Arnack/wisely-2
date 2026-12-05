"use client"

import type React from "react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Play } from "lucide-react"
import { initials } from "@/lib/format"
import { cn } from "@/lib/utils"

/* The small pieces the lobby and the room share. */

/**
 * A <video> bound to a MediaStream.
 * Browsers may refuse to start playback with sound until the person has tapped
 * something (for example when they joined without a camera or microphone and the
 * other side arrives later). When that happens, offer one tap to start it.
 */
export function StreamVideo({
  stream,
  muted,
  mirrored,
  sinkId,
  className,
}: {
  stream: MediaStream | null
  muted?: boolean
  mirrored?: boolean
  /** The speakers to play through, by device id. Empty is the computer's own choice. */
  sinkId?: string
  className?: string
}) {
  const t = useTranslations("call")
  const ref = useRef<HTMLVideoElement>(null)
  const [blocked, setBlocked] = useState(false)

  const play = useCallback(() => {
    const video = ref.current
    if (!video || !video.srcObject) return
    video.play().then(
      () => setBlocked(false),
      (error: DOMException) => {
        // AbortError just means a newer stream replaced this one mid-start.
        if (error?.name === "NotAllowedError") setBlocked(true)
      },
    )
  }, [])

  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (video.srcObject !== stream) video.srcObject = stream
    if (stream) play()
    else setBlocked(false)
  }, [stream, play])

  // Send the sound to the chosen speakers where the browser can. Playback never waits on it.
  useEffect(() => {
    const video = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null
    if (muted || sinkId === undefined || !video?.setSinkId) return
    video.setSinkId(sinkId).catch(() => {})
  }, [sinkId, muted])

  return (
    <>
      <video ref={ref} autoPlay playsInline muted={muted} className={cn(mirrored && "-scale-x-100", className)} />
      {blocked && !muted && (
        <button
          type="button"
          onClick={play}
          className="absolute inset-0 z-[1] flex flex-col items-center justify-center gap-3 bg-room/70 text-room-foreground backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-room-accent"
        >
          <span className="flex size-14 items-center justify-center rounded-full bg-room-accent text-room-accent-foreground">
            <Play className="size-6 translate-x-0.5" aria-hidden />
          </span>
          <span className="text-sm font-medium">{t("tapToStart")}</span>
        </button>
      )}
    </>
  )
}

export function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "flex items-center justify-center rounded-full bg-white/10 font-heading text-room-foreground",
        className,
      )}
    >
      {initials(name)}
    </div>
  )
}

export function ControlButton({
  label,
  pressed,
  tone = "default",
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  pressed?: boolean
  /** off: something is switched off (muted). active: something extra is on (sharing, chat open). */
  tone?: "default" | "off" | "active"
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        "relative flex size-12 shrink-0 items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-5",
        tone === "default" && "bg-room-surface text-room-foreground hover:bg-white/15",
        tone === "off" && "bg-room-foreground text-room hover:bg-room-foreground/85",
        tone === "active" && "bg-room-accent text-room-accent-foreground hover:bg-room-accent/85",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}
