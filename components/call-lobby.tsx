"use client"

import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Copy, LoaderCircle, Mic, MicOff, RotateCcw, TriangleAlert, Video, VideoOff, Volume2 } from "lucide-react"
import { ControlButton, Initials, StreamVideo } from "@/components/call-parts"
import { LocaleSwitch } from "@/components/locale-switch"
import type { LocalMedia, MediaDeviceChoice } from "@/hooks/use-local-media"
import { BRAND } from "@/lib/brand"
import { firstName } from "@/lib/format"
import { dateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"

interface CallLobbyProps {
  media: LocalMedia
  userName: string
  /** The session's name, or nothing for a test call. */
  title: string
  isTest: boolean
  /** The other person, when we know who it is. */
  otherName: string
  appointment?: { scheduledAt: string; durationMinutes: number } | null
  /** Two people are in the room already. */
  full: boolean
  onJoin: () => void
  onBack: () => void
  onCopyLink: () => void
}

type AudioContextClass = typeof AudioContext

function audioContextClass(): AudioContextClass | null {
  if (typeof window === "undefined") return null
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext ?? null
}

/**
 * How loud the microphone hears the room, as a bar. The sound is only measured:
 * it is not played back and not sent anywhere.
 *
 * Silence has several causes here (a muted microphone, a browser that has not
 * let the meter start yet), so silence is never reported as "we can't hear you".
 */
function MicLevel({ stream, on }: { stream: MediaStream | null; on: boolean }) {
  const t = useTranslations("lobby.mic")
  const bar = useRef<HTMLSpanElement>(null)
  const [heard, setHeard] = useState(false)
  const [running, setRunning] = useState(false)
  const track = stream?.getAudioTracks()[0] ?? null

  useEffect(() => {
    setHeard(false)
    setRunning(false)
    const Context = audioContextClass()
    if (!track || !Context) return

    const context = new Context()
    const source = context.createMediaStreamSource(new MediaStream([track]))
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    // Measured only: nothing is connected to the speakers.
    source.connect(analyser)

    const samples = new Uint8Array(analyser.fftSize)
    let frame = 0
    let shown = 0
    let loudFrames = 0
    const tick = () => {
      analyser.getByteTimeDomainData(samples)
      let sum = 0
      for (const sample of samples) {
        const value = (sample - 128) / 128
        sum += value * value
      }
      // Speech sits around 0.05 to 0.25 on this scale, so it is stretched to fill the bar.
      const level = Math.min(1, Math.sqrt(sum / samples.length) * 4)
      // Up at once, down slowly, so the bar is readable.
      shown = Math.max(level, shown * 0.9)
      if (bar.current) bar.current.style.transform = `scaleX(${shown.toFixed(3)})`
      if (level > 0.08) {
        loudFrames += 1
        if (loudFrames === 6) setHeard(true)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    const sync = () => setRunning(context.state === "running")
    context.addEventListener("statechange", sync)
    sync()
    // A browser may hold the meter back until the page has been touched.
    const wake = () => {
      context.resume().catch(() => {})
    }
    window.addEventListener("pointerdown", wake)
    window.addEventListener("keydown", wake)

    return () => {
      cancelAnimationFrame(frame)
      context.removeEventListener("statechange", sync)
      window.removeEventListener("pointerdown", wake)
      window.removeEventListener("keydown", wake)
      source.disconnect()
      context.close().catch(() => {})
    }
  }, [track])

  const note = !track ? t("none") : !on ? t("muted") : heard ? t("heard") : running ? t("sayToMove") : t("sayToTest")

  return (
    <div className="mt-3 flex items-center gap-3">
      {on && track ? <Mic className="size-4 shrink-0 text-room-muted" aria-hidden /> : <MicOff className="size-4 shrink-0 text-room-muted" aria-hidden />}
      <span aria-hidden className={cn("block h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-white/15 sm:w-40", (!on || !track) && "opacity-40")}>
        <span ref={bar} className="block h-full origin-left scale-x-0 rounded-full bg-room-accent" />
      </span>
      <p aria-live="polite" className={cn("min-w-0 text-[0.8125rem] leading-5", heard && on ? "text-room-accent" : "text-room-muted")}>
        {note}
      </p>
    </div>
  )
}

/** Three short notes through the chosen speakers. */
function useTestSound(speakerId: string) {
  const [playing, setPlaying] = useState(false)

  const play = async () => {
    const Context = audioContextClass()
    if (!Context || playing) return
    setPlaying(true)

    const context = new Context()
    const out = context.createMediaStreamDestination()

    // Through an audio element, because that is what can be pointed at a speaker.
    const audio = new Audio() as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }
    audio.srcObject = out.stream
    if (speakerId && audio.setSinkId) await audio.setSinkId(speakerId).catch(() => {})
    await audio.play().catch(() => {})

    // The notes are set only once the speakers are playing, so a slow output
    // (Bluetooth, say) does not swallow the first of them.
    const start = context.currentTime + 0.1
    ;[523.25, 659.25, 783.99].forEach((frequency, index) => {
      const at = start + index * 0.22
      const tone = context.createOscillator()
      const volume = context.createGain()
      tone.frequency.value = frequency
      volume.gain.setValueAtTime(0.0001, at)
      volume.gain.exponentialRampToValueAtTime(0.25, at + 0.03)
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.42)
      tone.connect(volume)
      volume.connect(out)
      tone.start(at)
      tone.stop(at + 0.45)
    })

    setTimeout(() => {
      audio.pause()
      audio.srcObject = null
      context.close().catch(() => {})
      setPlaying(false)
    }, 1300)
  }

  return { play, playing }
}

/**
 * The parts of "Today, 16:00 to 16:50", in the viewer's own time: which day it
 * is (a day next to today has a word of its own; any other is `other`, and is
 * written as `date`), and the clock at each end. The message puts them together.
 */
function whenParts(now: number, scheduledAt: string, minutes: number, locale: string) {
  const start = new Date(scheduledAt)
  const end = new Date(start.getTime() + minutes * 60_000)
  const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((dayOf(start) - dayOf(new Date(now))) / 86_400_000)
  // English keeps the form of the viewer's own computer, as before translation.
  const tag = locale === "en" ? undefined : dateLocale(locale)
  const time = (date: Date) => date.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit" })
  return {
    day: days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : "other",
    date: start.toLocaleDateString(tag, { weekday: "short", day: "numeric", month: "short" }),
    start: time(start),
    end: time(end),
  }
}

/** How soon it starts: the minutes left, 0 once it has started, or null when it is far off or over. */
function startsIn(now: number, scheduledAt: string, minutes: number): number | null {
  const start = new Date(scheduledAt).getTime()
  const end = start + minutes * 60_000
  const left = Math.ceil((start - now) / 60_000)
  if (left > 60 || now >= end) return null
  return left >= 1 ? left : 0
}

const selectClass =
  "h-10 w-full min-w-0 truncate rounded-md border border-white/15 bg-room-surface px-3 text-sm text-room-foreground transition-colors hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent disabled:opacity-60 [@media(pointer:coarse)]:h-11"

function DeviceSelect({
  label,
  value,
  options,
  onChange,
  first,
}: {
  label: string
  value: string
  options: MediaDeviceChoice[]
  onChange: (id: string) => void
  /** An entry before the devices, for "whatever the computer uses". */
  first?: string
}) {
  const t = useTranslations("lobby.devices")
  return (
    <>
      <span className="text-sm text-room-muted">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={selectClass} style={{ colorScheme: "dark" }}>
        {first && <option value="">{first}</option>}
        {/* The device in use, when the browser's list does not name it. */}
        {!first && value && !options.some((option) => option.id === value) && <option value={value}>{t("inUse")}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  )
}

/**
 * Before the call: see yourself as the other person will, check that the
 * microphone hears you, pick the camera, microphone and speakers, then join.
 *
 * On a laptop the whole screen, Join included, shows without scrolling; on a
 * phone Join comes before the device pickers for the same reason.
 */
export function CallLobby({ media, userName, title, isTest, otherName, appointment, full, onJoin, onBack, onCopyLink }: CallLobbyProps) {
  const t = useTranslations("lobby")
  // The microphone and camera buttons are the room's own, and are named as they are there.
  const controls = useTranslations("call.controls")
  const actions = useTranslations("common.actions")
  const locale = useLocale()

  // The clock is the viewer's: nothing about time is drawn until the page is in their browser.
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(timer)
  }, [])

  const sound = useTestSound(media.speakerId)

  const mediaNotice =
    media.access === "blocked"
      ? t("media.blocked")
      : media.access === "unavailable"
        ? t("media.unavailable")
        : media.access === "audio-only"
          ? t("media.audioOnly")
          : ""

  const starts = appointment && now ? startsIn(now, appointment.scheduledAt, appointment.durationMinutes) : null
  const when = appointment && now ? whenParts(now, appointment.scheduledAt, appointment.durationMinutes, locale) : null
  const seenBy = firstName(otherName)

  const { cameras, mics, speakers } = media.devices
  const pickSpeaker = media.canPickSpeaker && speakers.length > 0
  const hasPickers = cameras.length > 0 || mics.length > 0 || pickSpeaker

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-room text-room-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between px-4">
        <p className="inline-flex items-baseline gap-1 font-heading text-xl leading-none">
          {BRAND.name}
          <span aria-hidden className="size-1.5 rounded-full bg-room-accent" />
        </p>
        <div className="flex items-center gap-1">
          <LocaleSwitch tone="room" />
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
          >
            <ArrowLeft className="size-4" aria-hidden />
            {actions("back")}
          </button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-6">
        <div className="grid w-full max-w-5xl grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_21rem] md:gap-10">
          <div className="min-w-0">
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
                  <p className="text-sm text-room-muted">{media.access === "asking" ? t("preview.asking") : t("preview.cameraOff")}</p>
                </div>
              )}
              {media.access !== "asking" && (
                <p className="absolute left-3 top-3 rounded-md bg-room/70 px-2 py-1 text-xs font-medium backdrop-blur">
                  {isTest || !seenBy ? t("preview.you") : t("preview.youSeenBy", { name: seenBy })}
                </p>
              )}
              <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
                <ControlButton
                  label={media.micOn ? controls("mute") : controls("unmute")}
                  pressed={!media.micOn}
                  tone={media.micOn ? "default" : "off"}
                  disabled={!media.hasMic}
                  onClick={media.toggleMic}
                  className={media.micOn ? "bg-room/70 backdrop-blur" : undefined}
                >
                  {media.micOn ? <Mic aria-hidden /> : <MicOff aria-hidden />}
                </ControlButton>
                <ControlButton
                  label={media.cameraOn ? controls("cameraOff") : controls("cameraOn")}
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

            {media.access !== "asking" && media.access !== "blocked" && <MicLevel stream={media.stream} on={media.micOn} />}
          </div>

          <div className="flex min-w-0 flex-col">
            <div className="order-1">
              <p className="text-xs font-semibold uppercase leading-4 tracking-[0.08em] text-room-accent">
                {isTest
                  ? t("test.eyebrow")
                  : starts === null
                    ? t("session.eyebrow")
                    : starts >= 1
                      ? t("session.startsIn", { minutes: starts })
                      : t("session.started")}
              </p>
              <h1 className="type-h2 mt-2 text-balance">{isTest ? t("test.title") : title}</h1>
              <p className="mt-1.5 text-room-muted">
                {isTest
                  ? t("test.hint")
                  : when && otherName
                    ? t("session.whenWith", { ...when, name: otherName })
                    : when
                      ? t("session.when", when)
                      : otherName
                        ? t("session.with", { name: otherName })
                        : t("session.check")}
              </p>
            </div>

            {full ? (
              <p role="alert" className="order-2 mt-4 flex items-start gap-2.5 rounded-lg bg-white/10 p-3 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                {t("full")}
              </p>
            ) : (
              mediaNotice && (
                <div className="order-2 mt-4 rounded-lg bg-white/10 p-3 text-sm">
                  <p className="flex items-start gap-2.5">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                    {mediaNotice}
                  </p>
                  {media.access !== "audio-only" && (
                    <button
                      type="button"
                      onClick={media.request}
                      className="ml-[1.625rem] mt-1.5 inline-flex items-center gap-1.5 font-medium text-room-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                    >
                      <RotateCcw className="size-3.5" aria-hidden />
                      {actions("tryAgain")}
                    </button>
                  )}
                </div>
              )
            )}

            {/* Camera, microphone and speakers: after Join on a phone, so Join stays in view. */}
            {hasPickers && (
              <div className="order-4 mt-5 grid grid-cols-[5.75rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 md:order-3">
                {cameras.length > 0 && <DeviceSelect label={t("devices.camera")} value={media.cameraId} options={cameras} onChange={media.chooseCamera} />}
                {mics.length > 0 && <DeviceSelect label={t("devices.microphone")} value={media.micId} options={mics} onChange={media.chooseMic} />}
                {pickSpeaker && (
                  <DeviceSelect
                    label={t("devices.sound")}
                    value={media.speakerId}
                    options={speakers}
                    onChange={media.chooseSpeaker}
                    first={t("devices.computerChoice")}
                  />
                )}
              </div>
            )}

            <div className="order-3 mt-5 flex flex-col gap-1.5 md:order-4">
              <button
                type="button"
                onClick={onJoin}
                disabled={media.access === "asking"}
                className="inline-flex h-[3.25rem] items-center justify-center gap-2 rounded-md bg-room-accent px-6 text-base font-medium text-room-accent-foreground shadow-[3px_3px_0_oklch(var(--room-foreground))] transition-[background-color,box-shadow,transform] duration-150 hover:bg-room-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent focus-visible:ring-offset-2 focus-visible:ring-offset-room active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_oklch(var(--room-foreground))] disabled:pointer-events-none disabled:opacity-50"
              >
                <Video className="size-5" aria-hidden />
                {full ? t("joinAgain") : t("join")}
              </button>
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <button
                  type="button"
                  onClick={sound.play}
                  disabled={sound.playing}
                  className="inline-flex h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent disabled:text-room-accent"
                >
                  <Volume2 className="size-4" aria-hidden />
                  {sound.playing ? t("testSoundPlaying") : t("testSound")}
                </button>
                {isTest && (
                  <button
                    type="button"
                    onClick={onCopyLink}
                    className="inline-flex h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-room-muted transition-colors hover:bg-white/10 hover:text-room-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-room-accent"
                  >
                    <Copy className="size-4" aria-hidden />
                    {actions("copyLink")}
                  </button>
                )}
              </div>
            </div>

            <p className="order-5 mt-2 text-[0.8125rem] leading-5 text-room-muted">{t("notRecorded")}</p>
          </div>
        </div>
      </main>
    </div>
  )
}
