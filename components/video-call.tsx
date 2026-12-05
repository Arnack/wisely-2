"use client"

import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import {
  Copy,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  NotebookPen,
  PenLine,
  PhoneOff,
  Puzzle,
  RotateCcw,
  SendHorizontal,
  TriangleAlert,
  Video,
  VideoOff,
  X,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { CallBoard } from "@/components/call-board"
import { CallExercise } from "@/components/call-exercise"
import { CallLobby } from "@/components/call-lobby"
import { ControlButton, Initials, StreamVideo } from "@/components/call-parts"
import { SessionNotesEditor, type NotesStatus } from "@/components/session-notes"
import { useCallBoard } from "@/hooks/use-call-board"
import { useCallExercise } from "@/hooks/use-call-exercise"
import { useLocalMedia } from "@/hooks/use-local-media"
import { usePeerCall, type MediaState } from "@/hooks/use-peer-call"
import { BRAND } from "@/lib/brand"
import { firstName } from "@/lib/format"
import { cn } from "@/lib/utils"

type Stage = "video" | "board" | "exercise"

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
  /**
   * This person may put the whiteboard on the stage. The other side sees it
   * once they have, and can then come and go from it too.
   */
  canOpenBoard?: boolean
  /**
   * This person has exercises to show (an expert on Pro). The other side gets
   * an exercise when one is shown, and answers it.
   */
  canRunExercises?: boolean
  /** The booking of this call, when its expert may give exercises as homework from here. */
  homeworkFor?: string | null
  /**
   * Set for the expert of a booked session: they can write the session up
   * beside the call. Never set for the person they meet.
   */
  notesFor?: { appointmentId: string; clientName: string; meeting: string } | null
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
  canOpenBoard = false,
  canRunExercises = false,
  homeworkFor = null,
  notesFor = null,
}: VideoCallProps) {
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("call")
  const actions = useTranslations("common.actions")
  const media = useLocalMedia()

  const [sharing, setSharing] = useState(false)
  const [canShare, setCanShare] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  // The side panel holds one thing at a time: the chat, or the expert's notes.
  // Chat counts as read only while it is the chat that is showing.
  const [notesOpen, setNotesOpen] = useState(false)
  const notesStatus = useRef<NotesStatus | null>(null)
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
  const title = appointment?.title ?? t("testCall")
  const otherName = call.peer?.name || peerName || ""

  // What fills the stage: the other person, or the whiteboard or an exercise with them in a tile.
  const [stage, setStage] = useState<Stage>("video")
  // The other side has opened the board in this call, so this side may come and go from it.
  const [boardOffered, setBoardOffered] = useState(false)
  const board = useCallBoard(call, () => {
    setBoardOffered(true)
    setStage("board")
    const name = firstName(otherName)
    toast({ title: name ? t("toast.boardOpenedBy", { name }) : t("toast.boardOpened") })
  })
  const hasBoard = canOpenBoard || boardOffered
  const boardOn = hasBoard && stage === "board"
  const showStage = (next: Stage) => {
    setStage(next)
    // Only the one who may open it brings the other person along.
    if (next === "board" && canOpenBoard) board.announce()
  }
  // An exercise: whoever shows one takes the other person to it; taking it off brings them back.
  const exercise = useCallExercise(
    call,
    () => {
      setStage("exercise")
      const name = firstName(otherName)
      toast({ title: name ? t("toast.exerciseOpenedBy", { name }) : t("toast.exerciseOpened") })
    },
    () => setStage((now) => (now === "exercise" ? "video" : now)),
  )
  const hasExercise = canRunExercises || exercise.run !== null
  const exerciseOn = hasExercise && stage === "exercise"
  // The stage is taken by something to work on, and the two videos are tiles beside it.
  const tiled = boardOn || exerciseOn
  const stages: Stage[] = ["video", ...(hasBoard ? (["board"] as const) : []), ...(hasExercise ? (["exercise"] as const) : [])]
  // Someone who joins (or comes back) while the board is up is brought to it too:
  // what was said before they were connected never reached them.
  const announceBoard = useRef(() => {})
  announceBoard.current = () => {
    if (boardOn && canOpenBoard) board.announce()
  }
  useEffect(() => {
    if (call.linkCount > 0) announceBoard.current()
  }, [call.linkCount])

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
          toast({ title: t("toast.completedTitle"), description: t("toast.completedDescription") })
        }
      }
    }

    // Written up and not sent: say where it is. (The panel closing has saved it.)
    if (notesStatus.current?.hasText && !notesStatus.current.sent) {
      toast({ title: t("toast.notesSavedTitle"), description: t("toast.notesSavedDescription") })
    }

    router.push(returnTo)
    router.refresh()
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      toast({ title: t("toast.linkCopiedTitle"), description: t("toast.linkCopiedDescription") })
    } catch {
      toast({ title: t("toast.linkNotCopied"), variant: "destructive" })
    }
  }

  const submitMessage = (event: React.FormEvent) => {
    event.preventDefault()
    if (call.sendMessage(draft)) setDraft("")
  }

  if (leaving) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center gap-2 bg-room text-sm text-room-muted">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        {t("leaving")}
      </div>
    )
  }

  /* ───────────── Before joining ───────────── */
  if (!inRoom) {
    return (
      <CallLobby
        media={media}
        userName={userName}
        title={title}
        isTest={isTest}
        otherName={otherName}
        appointment={appointment}
        full={phase === "full"}
        onJoin={handleJoin}
        onBack={() => router.push(returnTo)}
        onCopyLink={copyLink}
      />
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
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {stages.length > 1 && (
            <div role="group" aria-label={t("stage.choose")} className="inline-flex rounded-lg bg-white/10 p-0.5">
              {stages.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={stage === mode}
                  onClick={() => showStage(mode)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[0.8125rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent [@media(pointer:coarse)]:h-9",
                    stage === mode ? "bg-room-foreground text-room" : "text-room-foreground hover:bg-white/10",
                  )}
                >
                  {mode === "video" ? <Video className="size-4" aria-hidden /> : mode === "board" ? <PenLine className="size-4" aria-hidden /> : <Puzzle className="size-4" aria-hidden />}
                  <span className="max-sm:sr-only">{mode === "video" ? t("stage.video") : mode === "board" ? t("stage.board") : t("stage.exercise")}</span>
                </button>
              ))}
            </div>
          )}
          <p className="text-sm tabular-nums text-room-muted" aria-label={t("stage.timeConnected")}>
            {clock(seconds)}
          </p>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 gap-3 px-3 sm:px-4">
        {/* Stage */}
        <section
          aria-label={t("stage.label")}
          className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-room-surface"
        >
          {boardOn && <CallBoard board={board} connected={phase === "connected"} peerName={firstName(otherName)} className="absolute inset-0" />}
          {exerciseOn && (
            <CallExercise
              exercise={exercise}
              canRun={canRunExercises}
              connected={phase === "connected"}
              peerName={firstName(otherName)}
              homeworkFor={homeworkFor}
              className="absolute inset-0"
            />
          )}

          {/*
            The other person: the whole stage, or a tile beside the board. Only the
            box changes. The video itself stays where it is, always mounted, so
            their sound keeps playing when the camera is off or the board is up.
          */}
          <div
            className={cn(
              "absolute overflow-hidden",
              tiled
                ? "bottom-2 right-[7.75rem] z-10 aspect-video w-28 rounded-lg bg-room shadow-lg ring-1 ring-white/15 sm:bottom-auto sm:right-3 sm:top-3 sm:w-40"
                : "inset-0",
            )}
          >
          <StreamVideo
            stream={call.remoteStream}
            sinkId={media.speakerId}
            className={cn(
              "size-full bg-room-surface",
              call.remoteMedia.screen ? "object-contain" : "object-cover",
              !remoteShowsVideo && "invisible",
            )}
          />

          {!remoteShowsVideo && tiled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
              <Initials name={otherName || "?"} className="size-8 text-xs sm:size-10 sm:text-sm" />
              <p className="text-[0.6875rem] leading-4 text-room-muted">
                {phase === "waiting" ? t("tile.waiting") : phase === "connecting" ? t("tile.connecting") : phase === "failed" ? t("tile.failed") : t("tile.cameraOff")}
              </p>
            </div>
          )}

          {!remoteShowsVideo && !tiled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              {phase === "waiting" && (
                <>
                  <Initials name={otherName || "?"} className="size-20 text-2xl" />
                  <div>
                    <p className="type-h3">
                      {otherName ? t("waiting.titleNamed", { name: firstName(otherName) }) : t("waiting.title")}
                    </p>
                    <p className="mt-1 text-sm text-room-muted">{isTest ? t("waiting.hintTest") : t("waiting.hint")}</p>
                  </div>
                  {isTest && (
                    <button
                      type="button"
                      onClick={copyLink}
                      className="inline-flex h-10 items-center gap-2 rounded-md bg-white/10 px-4 text-sm font-medium transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                    >
                      <Copy className="size-4" aria-hidden />
                      {actions("copyLink")}
                    </button>
                  )}
                </>
              )}

              {phase === "connecting" && (
                <>
                  <LoaderCircle className="size-6 animate-spin text-room-accent" aria-hidden />
                  <p className="type-h3">
                    {firstName(otherName) ? t("connecting.titleNamed", { name: firstName(otherName) }) : t("connecting.title")}
                  </p>
                </>
              )}

              {phase === "failed" && (
                <>
                  <TriangleAlert className="size-6 text-warning" aria-hidden />
                  <div className="max-w-sm">
                    <p className="type-h3">{t("failed.title")}</p>
                    <p className="mt-1 text-sm text-room-muted">{t("failed.description")}</p>
                  </div>
                  <button
                    type="button"
                    onClick={call.retry}
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-room-accent px-4 text-sm font-medium text-room-accent-foreground transition-colors hover:bg-room-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room-surface"
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    {actions("tryAgain")}
                  </button>
                </>
              )}

              {(phase === "connected" || phase === "reconnecting") && (
                <>
                  <Initials name={otherName || "?"} className="size-24 text-3xl" />
                  <p className="text-sm text-room-muted">
                    {otherName ? t("them.cameraOffNamed", { name: firstName(otherName) }) : t("them.cameraOff")}
                  </p>
                </>
              )}
            </div>
          )}

          {/* Their name */}
          {(phase === "connected" || phase === "reconnecting") && otherName && tiled && !call.remoteMedia.mic && (
            <span className="absolute bottom-1.5 left-1.5 flex size-6 items-center justify-center rounded-full bg-room/80">
              <MicOff className="size-3.5" aria-label={t("them.mutedNamed", { name: firstName(otherName) })} />
            </span>
          )}
          {(phase === "connected" || phase === "reconnecting") && otherName && !tiled && (
            <p className="absolute bottom-3 left-3 inline-flex max-w-[60%] items-center gap-1.5 rounded-md bg-room/70 px-2.5 py-1 text-[0.8125rem] font-medium backdrop-blur">
              {!call.remoteMedia.mic && <MicOff className="size-3.5 shrink-0" aria-label={t("them.muted")} />}
              <span className="truncate">{otherName}</span>
            </p>
          )}

          </div>

          {/* Trouble */}
          {(phase === "reconnecting" || call.signalError) && (
            <p
              role="status"
              className="absolute left-1/2 top-3 inline-flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-warning px-3.5 py-1.5 text-[0.8125rem] font-medium text-warning-foreground"
            >
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
              {phase === "reconnecting" ? t("trouble.reconnecting") : t("trouble.server")}
            </p>
          )}

          {/* You */}
          <div
            className={cn(
              "absolute right-3 z-10 aspect-video w-28 overflow-hidden rounded-lg bg-room shadow-lg ring-1 ring-white/15",
              // Beside the board the two tiles sit together: one under the other on a wide screen, side by side on a phone.
              tiled ? "bottom-2 right-2 sm:bottom-auto sm:right-3 sm:top-[6.875rem] sm:w-40" : "bottom-3 sm:w-52 sm:rounded-xl",
            )}
          >
            {media.cameraOn && !sharing ? (
              <StreamVideo stream={media.stream} muted mirrored className="size-full object-cover" />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-1">
                {sharing ? (
                  <>
                    <MonitorUp className="size-5 text-room-accent" aria-hidden />
                    <p className="hidden text-xs text-room-muted sm:block">{t("you.sharing")}</p>
                  </>
                ) : (
                  <Initials name={userName} className="size-9 text-sm sm:size-12 sm:text-base" />
                )}
              </div>
            )}
            {!media.micOn && (
              <span className="absolute bottom-1.5 left-1.5 flex size-6 items-center justify-center rounded-full bg-room/80">
                <MicOff className="size-3.5" aria-label={t("you.muted")} />
              </span>
            )}
          </div>
        </section>

        {/* The expert's notes on this session. Closing the panel saves what is not saved yet. */}
        {notesOpen && notesFor && (
          <aside
            aria-label={t("notes.label")}
            className="flex flex-col overflow-hidden rounded-xl bg-room-surface max-md:absolute max-md:inset-x-3 max-md:inset-y-0 max-md:z-20 md:w-80 md:shrink-0"
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 pl-4 pr-2">
              <h2 className="type-h3">{t("notes.title", { name: notesFor.clientName })}</h2>
              <button
                type="button"
                onClick={() => setNotesOpen(false)}
                aria-label={t("notes.close")}
                className="flex size-9 items-center justify-center rounded-md text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <SessionNotesEditor
                appointmentId={notesFor.appointmentId}
                clientName={notesFor.clientName}
                meeting={notesFor.meeting}
                tone="room"
                onStatus={(status) => {
                  notesStatus.current = status
                }}
              />
            </div>
          </aside>
        )}

        {/* Chat */}
        {chatOpen && (
          <aside
            aria-label={t("chat.title")}
            className="flex flex-col overflow-hidden rounded-xl bg-room-surface max-md:absolute max-md:inset-x-3 max-md:inset-y-0 max-md:z-10 md:w-80 md:shrink-0"
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 pl-4 pr-2">
              <h2 className="type-h3">{t("chat.title")}</h2>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label={t("chat.close")}
                className="flex size-9 items-center justify-center rounded-md text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
              {call.messages.length === 0 && (
                <p className="text-sm text-room-muted">{call.chatReady ? t("chat.empty") : t("chat.notReady")}</p>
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
                aria-label={t("chat.message")}
                placeholder={call.chatReady ? t("chat.placeholder") : t("chat.placeholderNotReady")}
                className="h-10 min-w-0 flex-1 rounded-md border border-white/20 bg-room px-3 text-base text-room-foreground placeholder:text-room-muted focus-visible:border-room-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-room-accent/25 disabled:opacity-50 md:text-sm"
              />
              <button
                type="submit"
                disabled={!call.chatReady || !draft.trim()}
                aria-label={t("chat.send")}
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
          label={media.micOn ? t("controls.mute") : t("controls.unmute")}
          pressed={!media.micOn}
          tone={media.micOn ? "default" : "off"}
          disabled={!media.hasMic}
          onClick={media.toggleMic}
        >
          {media.micOn ? <Mic aria-hidden /> : <MicOff aria-hidden />}
        </ControlButton>
        <ControlButton
          label={media.cameraOn ? t("controls.cameraOff") : t("controls.cameraOn")}
          pressed={!media.cameraOn}
          tone={media.cameraOn ? "default" : "off"}
          disabled={!media.hasCamera}
          onClick={media.toggleCamera}
        >
          {media.cameraOn ? <Video aria-hidden /> : <VideoOff aria-hidden />}
        </ControlButton>
        {canShare && (
          <ControlButton
            label={sharing ? t("controls.stopSharing") : t("controls.share")}
            pressed={sharing}
            tone={sharing ? "active" : "default"}
            onClick={sharing ? stopSharing : startSharing}
          >
            <MonitorUp aria-hidden />
          </ControlButton>
        )}
        <ControlButton
          label={chatOpen ? t("chat.close") : unread > 0 ? t("chat.openUnread", { count: unread }) : t("chat.open")}
          pressed={chatOpen}
          tone={chatOpen ? "active" : "default"}
          onClick={() => {
            setNotesOpen(false)
            setChatOpen((open) => !open)
          }}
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
        {notesFor && (
          <ControlButton
            label={notesOpen ? t("notes.close") : t("notes.open")}
            pressed={notesOpen}
            tone={notesOpen ? "active" : "default"}
            onClick={() => {
              setChatOpen(false)
              setNotesOpen((open) => !open)
            }}
          >
            <NotebookPen aria-hidden />
          </ControlButton>
        )}
        <button
          type="button"
          onClick={handleLeave}
          disabled={leaving}
          className="ml-1 inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-[oklch(0.58_0.2_27)] px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[oklch(0.53_0.2_27)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-room disabled:opacity-60 sm:ml-3"
        >
          {leaving ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <PhoneOff className="size-5" aria-hidden />}
          {t("controls.leave")}
        </button>
      </footer>
    </div>
  )
}
