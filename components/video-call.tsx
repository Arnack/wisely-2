"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  Copy,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Play,
  RotateCcw,
  SendHorizontal,
  TriangleAlert,
  Video,
  VideoOff,
  X,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { usePeerCall, type MediaState } from "@/hooks/use-peer-call"
import { BRAND } from "@/lib/brand"
import { firstName, initials } from "@/lib/format"
import { cn } from "@/lib/utils"

interface VideoCallProps {
  roomName: string
  /** The room's own key, for a booking's call. The two people get it; nobody else does. */
  channelKey?: string
  /** Who this is in the room: an account's id, or a stand-in for a guest. */
  userId: string
  userName: string
  /** Set for someone with an account. A guest joins by the booking's secret link instead. */
  userEmail?: string | null
  /** A guest's booking link token: lets them mark the lesson as done on leaving. */
  guestToken?: string
  /** The booking this call belongs to. Absent for a test call. */
  appointment?: {
    id: string
    title: string
    scheduledAt: string
    durationMinutes: number
  } | null
  /** The other person's name, when we know it before they join. */
  peerName?: string
  /** Where "Leave" and "Back" go. */
  returnTo: string
}

type MediaAccess = "asking" | "ready" | "audio-only" | "blocked" | "unavailable"

/** Camera and microphone for this tab. Tracks are stopped when the room closes. */
function useLocalMedia() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [access, setAccess] = useState<MediaAccess>("asking")
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  const streamRef = useRef<MediaStream | null>(null)
  const requestId = useRef(0)

  const request = useCallback(async () => {
    const id = ++requestId.current
    setAccess("asking")

    if (!navigator.mediaDevices?.getUserMedia) {
      setAccess("unavailable")
      return
    }

    let next: MediaStream | null = null
    let result: MediaAccess = "ready"
    try {
      next = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      })
    } catch (error) {
      // No camera, or the camera alone was refused: a voice call is still a call.
      try {
        next = await navigator.mediaDevices.getUserMedia({ audio: true })
        result = "audio-only"
      } catch (audioError) {
        const name = (audioError as DOMException)?.name
        result = name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "unavailable"
      }
    }

    // A newer request (or the room closing) overtook this one.
    if (id !== requestId.current) {
      next?.getTracks().forEach((track) => track.stop())
      return
    }

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = next
    setStream(next)
    setMicOn(true)
    setCameraOn(true)
    setAccess(result)
  }, [])

  useEffect(() => {
    request()
    return () => {
      requestId.current++
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [request])

  const hasMic = !!stream?.getAudioTracks().length
  const hasCamera = !!stream?.getVideoTracks().length

  const toggleMic = () => {
    if (!hasMic) return
    stream!.getAudioTracks().forEach((track) => (track.enabled = !micOn))
    setMicOn(!micOn)
  }

  const toggleCamera = () => {
    if (!hasCamera) return
    stream!.getVideoTracks().forEach((track) => (track.enabled = !cameraOn))
    setCameraOn(!cameraOn)
  }

  return {
    stream,
    access,
    request,
    hasMic,
    hasCamera,
    micOn: hasMic && micOn,
    cameraOn: hasCamera && cameraOn,
    toggleMic,
    toggleCamera,
  }
}

/**
 * A <video> bound to a MediaStream.
 * Browsers may refuse to start playback with sound until the person has tapped
 * something (for example when they joined without a camera or microphone and the
 * other side arrives later). When that happens, offer one tap to start it.
 */
function StreamVideo({
  stream,
  muted,
  mirrored,
  className,
}: {
  stream: MediaStream | null
  muted?: boolean
  mirrored?: boolean
  className?: string
}) {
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
          <span className="text-sm font-medium">Tap to start video and sound</span>
        </button>
      )}
    </>
  )
}

function Initials({ name, className }: { name: string; className?: string }) {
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

function ControlButton({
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

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`

export function VideoCall({
  roomName,
  channelKey,
  userId,
  userName,
  userEmail,
  guestToken,
  appointment,
  peerName,
  returnTo,
}: VideoCallProps) {
  const router = useRouter()
  const { toast } = useToast()
  const media = useLocalMedia()

  const [sharing, setSharing] = useState(false)
  const [canShare, setCanShare] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [draft, setDraft] = useState("")
  const [seenCount, setSeenCount] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const screenStream = useRef<MediaStream | null>(null)
  const chatEnd = useRef<HTMLDivElement>(null)

  const mediaState = useMemo<MediaState>(
    () => ({ mic: media.micOn, camera: media.cameraOn || sharing, screen: sharing }),
    [media.micOn, media.cameraOn, sharing],
  )

  const call = usePeerCall({ roomName, channelKey, userId, userName, localStream: media.stream, mediaState })
  const { phase } = call
  const inRoom = phase !== "idle" && phase !== "full"
  const isTest = !appointment
  const title = appointment?.title ?? "Test call"
  const otherName = call.peer?.name || peerName || ""

  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia)
  }, [])

  // The clock counts time actually spent connected.
  useEffect(() => {
    if (phase !== "connected") return
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [phase])

  // Chat: keep the newest message in view, and count what arrived while it was closed.
  useEffect(() => {
    if (chatOpen) {
      setSeenCount(call.messages.length)
      chatEnd.current?.scrollIntoView({ block: "end" })
    }
  }, [chatOpen, call.messages.length])
  const unread = chatOpen ? 0 : call.messages.slice(seenCount).filter((message) => !message.mine).length

  const stopSharing = useCallback(() => {
    screenStream.current?.getTracks().forEach((track) => track.stop())
    screenStream.current = null
    call.setVideoOverride(null)
    setSharing(false)
  }, [call])

  const startSharing = async () => {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true })
      const track = display.getVideoTracks()[0]
      if (!track) return
      // The browser's own "Stop sharing" bar ends the track.
      track.onended = stopSharing
      screenStream.current = display
      call.setVideoOverride(track)
      setSharing(true)
    } catch {
      // The picker was dismissed. Nothing to do.
    }
  }

  // Stop the screen capture if the room closes while sharing.
  useEffect(() => () => screenStream.current?.getTracks().forEach((track) => track.stop()), [])

  const handleJoin = () => {
    call.join()
    // A guest has no account to keep a record against.
    if (!userEmail) return
    // Keep a record of who joined which call. Never blocks the call itself.
    createClient()
      .from("call_logs")
      .insert({
        room_name: roomName,
        participant_identity: userEmail,
        participant_name: userName,
        user_id: userId,
        started_at: new Date().toISOString(),
      })
      .then(
        () => {},
        () => {},
      )
  }

  const handleLeave = async () => {
    setLeaving(true)
    stopSharing()
    call.leave()

    // A session counts as held once it has run to (nearly) its scheduled end.
    // Leaving earlier keeps it open, so either side can come back in.
    if (appointment && seconds > 60) {
      const end = new Date(appointment.scheduledAt).getTime() + appointment.durationMinutes * 60_000
      if (Date.now() >= end - 5 * 60_000) {
        const response = await fetch(guestToken ? "/api/bookings/guest" : `/api/bookings/${appointment.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(guestToken ? { token: guestToken, action: "complete" } : { action: "complete" }),
        }).catch(() => null)
        if (response?.ok) {
          toast({ title: "Session completed", description: "It has moved to your history." })
        }
      }
    }

    router.push(returnTo)
    router.refresh()
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      toast({ title: "Link copied", description: "Open it in another browser or on another device." })
    } catch {
      toast({ title: "Couldn't copy the link", variant: "destructive" })
    }
  }

  const submitMessage = (event: React.FormEvent) => {
    event.preventDefault()
    if (call.sendMessage(draft)) setDraft("")
  }

  const mediaNotice =
    media.access === "blocked"
      ? "Your browser is blocking the camera and microphone. Allow them from the address bar, then try again."
      : media.access === "unavailable"
        ? "No camera or microphone was found. You can still join to watch and listen."
        : media.access === "audio-only"
          ? "No camera found, so you'll join with sound only."
          : ""

  if (leaving) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center gap-2 bg-room text-sm text-room-muted">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        Leaving the call…
      </div>
    )
  }

  /* ───────────── Before joining ───────────── */
  if (!inRoom) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-room text-room-foreground">
        <header className="flex h-14 shrink-0 items-center justify-between px-4">
          <p className="inline-flex items-baseline gap-1 font-heading text-xl leading-none">
            {BRAND.name}
            <span aria-hidden className="size-1.5 rounded-full bg-room-accent" />
          </p>
          <button
            type="button"
            onClick={() => router.push(returnTo)}
            className="inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Back
          </button>
        </header>

        <main className="flex flex-1 items-center justify-center p-4 pb-10">
          <div className="grid w-full max-w-4xl grid-cols-1 items-center gap-8 md:grid-cols-[minmax(0,1fr)_19rem]">
            {/* How the other person will see you */}
            <div className="relative aspect-video overflow-hidden rounded-xl bg-room-surface">
              {media.cameraOn ? (
                <StreamVideo stream={media.stream} muted mirrored className="size-full object-cover" />
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-3">
                  {media.access === "asking" ? (
                    <LoaderCircle className="size-6 animate-spin text-room-muted" aria-hidden />
                  ) : (
                    <Initials name={userName} className="size-20 text-2xl" />
                  )}
                  <p className="text-sm text-room-muted">
                    {media.access === "asking" ? "Asking for your camera and microphone…" : "Your camera is off"}
                  </p>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
                <ControlButton
                  label={media.micOn ? "Mute microphone" : "Unmute microphone"}
                  pressed={!media.micOn}
                  tone={media.micOn ? "default" : "off"}
                  disabled={!media.hasMic}
                  onClick={media.toggleMic}
                  className={media.micOn ? "bg-room/70 backdrop-blur" : undefined}
                >
                  {media.micOn ? <Mic aria-hidden /> : <MicOff aria-hidden />}
                </ControlButton>
                <ControlButton
                  label={media.cameraOn ? "Turn camera off" : "Turn camera on"}
                  pressed={!media.cameraOn}
                  tone={media.cameraOn ? "default" : "off"}
                  disabled={!media.hasCamera}
                  onClick={media.toggleCamera}
                  className={media.cameraOn ? "bg-room/70 backdrop-blur" : undefined}
                >
                  {media.cameraOn ? <Video aria-hidden /> : <VideoOff aria-hidden />}
                </ControlButton>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-room-accent">
                {isTest ? "Test call" : "Your session"}
              </p>
              <h1 className="type-h1 mt-3 text-balance">{isTest ? "Check your setup" : title}</h1>
              <p className="mt-2 text-room-muted">
                {isTest
                  ? "Open this page in a second browser or on your phone to see both sides."
                  : otherName
                    ? `With ${otherName}. You'll join with the camera and microphone as shown.`
                    : "You'll join with the camera and microphone as shown."}
              </p>

              {phase === "full" ? (
                <p role="alert" className="mt-6 flex items-start gap-2.5 rounded-lg bg-white/10 p-3.5 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  Two people are already in this call. If one of them is you, close the other tab first.
                </p>
              ) : (
                mediaNotice && (
                  <div className="mt-6 rounded-lg bg-white/10 p-3.5 text-sm">
                    <p className="flex items-start gap-2.5">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                      {mediaNotice}
                    </p>
                    {media.access !== "audio-only" && (
                      <button
                        type="button"
                        onClick={media.request}
                        className="ml-[1.625rem] mt-2 inline-flex items-center gap-1.5 font-medium text-room-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                      >
                        <RotateCcw className="size-3.5" aria-hidden />
                        Try again
                      </button>
                    )}
                  </div>
                )
              )}

              <div className="mt-6 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={handleJoin}
                  disabled={media.access === "asking"}
                  className="inline-flex h-[3.25rem] items-center justify-center gap-2 rounded-md bg-room-accent px-6 text-base font-medium text-room-accent-foreground shadow-[3px_3px_0_oklch(var(--room-foreground))] transition-[background-color,box-shadow,transform] duration-150 hover:bg-room-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_oklch(var(--room-foreground))] disabled:pointer-events-none disabled:opacity-50"
                >
                  <Video className="size-5" aria-hidden />
                  {phase === "full" ? "Try to join again" : "Join call"}
                </button>
                {isTest && (
                  <button
                    type="button"
                    onClick={copyLink}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-md text-sm font-medium text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                  >
                    <Copy className="size-4" aria-hidden />
                    Copy link to this test call
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    )
  }

  /* ───────────── In the room ───────────── */
  const remoteShowsVideo =
    phase === "connected" || phase === "reconnecting"
      ? call.remoteMedia.camera && call.remoteHasVideo
      : false

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-room text-room-foreground">
      <header className="flex h-14 shrink-0 items-center gap-3 px-4">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-room-accent" />
        <p className="min-w-0 truncate text-sm font-medium">
          {title}
          {otherName && <span className="font-normal text-room-muted"> · {otherName}</span>}
        </p>
        <p className="ml-auto shrink-0 text-sm tabular-nums text-room-muted" aria-label="Time connected">
          {clock(seconds)}
        </p>
      </header>

      <div className="relative flex min-h-0 flex-1 gap-3 px-3 sm:px-4">
        {/* Stage */}
        <section
          aria-label="Call"
          className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-room-surface"
        >
          {/* Always mounted so their audio keeps playing when the camera is off. */}
          <StreamVideo
            stream={call.remoteStream}
            className={cn(
              "size-full bg-room-surface",
              call.remoteMedia.screen ? "object-contain" : "object-cover",
              !remoteShowsVideo && "invisible",
            )}
          />

          {!remoteShowsVideo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              {phase === "waiting" && (
                <>
                  <Initials name={otherName || "?"} className="size-20 text-2xl" />
                  <div>
                    <p className="type-h3">
                      {otherName ? `Waiting for ${firstName(otherName)} to join` : "Waiting for the other person"}
                    </p>
                    <p className="mt-1 text-sm text-room-muted">
                      {isTest ? "Open this link somewhere else to connect." : "The call starts as soon as they arrive."}
                    </p>
                  </div>
                  {isTest && (
                    <button
                      type="button"
                      onClick={copyLink}
                      className="inline-flex h-10 items-center gap-2 rounded-md bg-white/10 px-4 text-sm font-medium transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                    >
                      <Copy className="size-4" aria-hidden />
                      Copy link
                    </button>
                  )}
                </>
              )}

              {phase === "connecting" && (
                <>
                  <LoaderCircle className="size-6 animate-spin text-room-accent" aria-hidden />
                  <p className="type-h3">Connecting to {firstName(otherName) || "the other person"}…</p>
                </>
              )}

              {phase === "failed" && (
                <>
                  <TriangleAlert className="size-6 text-warning" aria-hidden />
                  <div className="max-w-sm">
                    <p className="type-h3">Couldn't connect</p>
                    <p className="mt-1 text-sm text-room-muted">
                      The call runs directly between the two of you, and one of the networks is blocking that. Try
                      again, or switch to another network such as mobile data.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={call.retry}
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-room-accent px-4 text-sm font-medium text-room-accent-foreground transition-colors hover:bg-room-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room-surface"
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    Try again
                  </button>
                </>
              )}

              {(phase === "connected" || phase === "reconnecting") && (
                <>
                  <Initials name={otherName || "?"} className="size-24 text-3xl" />
                  <p className="text-sm text-room-muted">
                    {otherName ? `${firstName(otherName)}'s camera is off` : "Their camera is off"}
                  </p>
                </>
              )}
            </div>
          )}

          {/* Their name */}
          {(phase === "connected" || phase === "reconnecting") && otherName && (
            <p className="absolute bottom-3 left-3 inline-flex max-w-[60%] items-center gap-1.5 rounded-md bg-room/70 px-2.5 py-1 text-[0.8125rem] font-medium backdrop-blur">
              {!call.remoteMedia.mic && <MicOff className="size-3.5 shrink-0" aria-label="Muted" />}
              <span className="truncate">{otherName}</span>
            </p>
          )}

          {/* Trouble */}
          {(phase === "reconnecting" || call.signalError) && (
            <p
              role="status"
              className="absolute left-1/2 top-3 inline-flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-warning px-3.5 py-1.5 text-[0.8125rem] font-medium text-warning-foreground"
            >
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
              {phase === "reconnecting" ? "Connection dropped. Reconnecting…" : "Reaching the server…"}
            </p>
          )}

          {/* You */}
          <div className="absolute bottom-3 right-3 aspect-video w-28 overflow-hidden rounded-lg bg-room shadow-lg ring-1 ring-white/15 sm:w-52 sm:rounded-xl">
            {media.cameraOn && !sharing ? (
              <StreamVideo stream={media.stream} muted mirrored className="size-full object-cover" />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-1">
                {sharing ? (
                  <>
                    <MonitorUp className="size-5 text-room-accent" aria-hidden />
                    <p className="hidden text-xs text-room-muted sm:block">Sharing your screen</p>
                  </>
                ) : (
                  <Initials name={userName} className="size-9 text-sm sm:size-12 sm:text-base" />
                )}
              </div>
            )}
            {!media.micOn && (
              <span className="absolute bottom-1.5 left-1.5 flex size-6 items-center justify-center rounded-full bg-room/80">
                <MicOff className="size-3.5" aria-label="You are muted" />
              </span>
            )}
          </div>
        </section>

        {/* Chat */}
        {chatOpen && (
          <aside
            aria-label="Chat"
            className="flex flex-col overflow-hidden rounded-xl bg-room-surface max-md:absolute max-md:inset-x-3 max-md:inset-y-0 max-md:z-10 md:w-80 md:shrink-0"
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 pl-4 pr-2">
              <h2 className="type-h3">Chat</h2>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label="Close chat"
                className="flex size-9 items-center justify-center rounded-md text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
              {call.messages.length === 0 && (
                <p className="text-sm text-room-muted">
                  {call.chatReady
                    ? "Messages go straight to the other person and are not saved."
                    : "Chat opens once you are both connected."}
                </p>
              )}
              {call.messages.map((message) => (
                <p
                  key={message.id}
                  className={cn(
                    "w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm",
                    message.mine ? "ml-auto bg-room-accent text-room-accent-foreground" : "bg-white/10",
                  )}
                >
                  {message.text}
                </p>
              ))}
              <div ref={chatEnd} />
            </div>
            <form onSubmit={submitMessage} className="flex gap-2 border-t border-white/10 p-3">
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                disabled={!call.chatReady}
                aria-label="Message"
                placeholder={call.chatReady ? "Write a message" : "Not connected yet"}
                className="h-10 min-w-0 flex-1 rounded-md border border-white/20 bg-room px-3 text-base text-room-foreground placeholder:text-room-muted focus-visible:border-room-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-room-accent/25 disabled:opacity-50 md:text-sm"
              />
              <button
                type="submit"
                disabled={!call.chatReady || !draft.trim()}
                aria-label="Send message"
                className="flex size-10 shrink-0 items-center justify-center rounded-md bg-room-accent text-room-accent-foreground transition-colors hover:bg-room-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room-surface disabled:opacity-40"
              >
                <SendHorizontal className="size-4" aria-hidden />
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Controls */}
      <footer className="flex shrink-0 items-center justify-center gap-2 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:gap-3">
        <ControlButton
          label={media.micOn ? "Mute microphone" : "Unmute microphone"}
          pressed={!media.micOn}
          tone={media.micOn ? "default" : "off"}
          disabled={!media.hasMic}
          onClick={media.toggleMic}
        >
          {media.micOn ? <Mic aria-hidden /> : <MicOff aria-hidden />}
        </ControlButton>
        <ControlButton
          label={media.cameraOn ? "Turn camera off" : "Turn camera on"}
          pressed={!media.cameraOn}
          tone={media.cameraOn ? "default" : "off"}
          disabled={!media.hasCamera}
          onClick={media.toggleCamera}
        >
          {media.cameraOn ? <Video aria-hidden /> : <VideoOff aria-hidden />}
        </ControlButton>
        {canShare && (
          <ControlButton
            label={sharing ? "Stop sharing your screen" : "Share your screen"}
            pressed={sharing}
            tone={sharing ? "active" : "default"}
            onClick={sharing ? stopSharing : startSharing}
          >
            <MonitorUp aria-hidden />
          </ControlButton>
        )}
        <ControlButton
          label={chatOpen ? "Close chat" : unread > 0 ? `Open chat, ${unread} new` : "Open chat"}
          pressed={chatOpen}
          tone={chatOpen ? "active" : "default"}
          onClick={() => setChatOpen((open) => !open)}
        >
          <MessageSquare aria-hidden />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-room-accent px-1 text-[0.6875rem] font-semibold tabular-nums text-room-accent-foreground"
            >
              {unread}
            </span>
          )}
        </ControlButton>
        <button
          type="button"
          onClick={handleLeave}
          disabled={leaving}
          className="ml-1 inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-[oklch(0.58_0.2_27)] px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[oklch(0.53_0.2_27)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-room disabled:opacity-60 sm:ml-3"
        >
          {leaving ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <PhoneOff className="size-5" aria-hidden />}
          Leave
        </button>
      </footer>
    </div>
  )
}
