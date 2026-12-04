"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

export type MediaAccess = "asking" | "ready" | "audio-only" | "blocked" | "unavailable"

/** A camera, a microphone or a speaker, as the browser names it. */
export interface MediaDeviceChoice {
  id: string
  label: string
}

/** A device as the browser lists it. */
interface ListedDevice {
  id: string
  kind: MediaDeviceKind
  group: string
  label: string
}

/**
 * "default" and "communications" are not devices: they are the browser's names
 * for whichever real device the computer uses, and a microphone opened without
 * a choice reports itself under one of them.
 */
const isAlias = (id: string) => id === "default" || id === "communications"

type Kind = "camera" | "mic" | "speaker"

/** The device a person picked is remembered on this computer, for the next call. */
const SAVED: Record<Kind, string> = { camera: "speakpick_camera", mic: "speakpick_mic", speaker: "speakpick_speaker" }

function saved(kind: Kind): string {
  try {
    return localStorage.getItem(SAVED[kind]) ?? ""
  } catch {
    return ""
  }
}

function save(kind: Kind, id: string) {
  try {
    if (id) localStorage.setItem(SAVED[kind], id)
    else localStorage.removeItem(SAVED[kind])
  } catch {
    // Private windows may refuse storage. The choice then lasts for this call only.
  }
}

const stop = (stream: MediaStream | null | undefined) => stream?.getTracks().forEach((track) => track.stop())

/** One ask of the browser: camera and microphone, or the microphone alone when no camera can be had. */
async function open(camera: string, mic: string): Promise<{ stream: MediaStream | null; result: MediaAccess }> {
  const audio: MediaTrackConstraints | boolean = mic ? { deviceId: { exact: mic } } : true
  try {
    return {
      stream: await navigator.mediaDevices.getUserMedia({
        audio,
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          ...(camera ? { deviceId: { exact: camera } } : { facingMode: "user" }),
        },
      }),
      result: "ready",
    }
  } catch {
    // No camera, or the camera alone was refused: a voice call is still a call.
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio }), result: "audio-only" }
    } catch (audioError) {
      const name = (audioError as DOMException)?.name
      return { stream: null, result: name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "unavailable" }
    }
  }
}

const RANK: Record<MediaAccess, number> = { ready: 3, "audio-only": 2, unavailable: 1, blocked: 0, asking: 0 }

/**
 * Camera and microphone for this tab, and which of the computer's devices they
 * are. Tracks are stopped when the room closes.
 *
 * A picked device is asked for by its id. If it has been unplugged since, the
 * ask is repeated without it, so a stale choice never costs the person their
 * camera or microphone.
 */
export function useLocalMedia() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [access, setAccess] = useState<MediaAccess>("asking")
  const [micOn, setMicOn] = useState(true)
  const [cameraOn, setCameraOn] = useState(true)
  const [listed, setListed] = useState<ListedDevice[]>([])
  const [cameraId, setCameraId] = useState("")
  const [micId, setMicId] = useState("")
  const [speakerId, setSpeakerId] = useState("")
  const [canPickSpeaker, setCanPickSpeaker] = useState(false)
  const streamRef = useRef<MediaStream | null>(null)
  const requestId = useRef(0)
  // What the person switched off stays off when the device changes.
  const wanted = useRef({ mic: true, camera: true })

  /** The devices the browser lists. Names appear only once access has been given. */
  const listDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      // A device with no name has not been allowed yet: nothing to offer.
      const next = all
        .filter((device) => device.label && device.deviceId)
        .map((device) => ({ id: device.deviceId, kind: device.kind, group: device.groupId, label: device.label }))
      setListed(next)
      // Speakers picked earlier and since unplugged: back to the computer's own choice.
      setSpeakerId((current) => (current && !next.some((device) => device.kind === "audiooutput" && device.id === current) ? "" : current))
    } catch {
      // No list, no pickers. The call itself does not need them.
    }
  }, [])

  /**
   * Opens the camera and microphone. `fresh` is the first ask or "Try again":
   * it shows the asking state and starts with both switched on. A change of
   * device is not fresh: it keeps what was switched off.
   */
  const request = useCallback(
    async (choice: { camera: string; mic: string }, fresh: boolean) => {
      const id = ++requestId.current
      if (fresh) setAccess("asking")

      if (!navigator.mediaDevices?.getUserMedia) {
        setAccess("unavailable")
        return
      }

      // Phones often refuse to open a camera while another is held, so let go first.
      if (!fresh) stop(streamRef.current)

      // The choice as asked, then with each picked device dropped in turn.
      const tries = [
        choice,
        { camera: "", mic: choice.mic },
        { camera: choice.camera, mic: "" },
        { camera: "", mic: "" },
      ].filter((item, index, list) => list.findIndex((other) => other.camera === item.camera && other.mic === item.mic) === index)

      let best: { stream: MediaStream | null; result: MediaAccess; asked: { camera: string; mic: string } } | null = null
      for (const asked of tries) {
        const got = await open(asked.camera, asked.mic)
        if (!best || RANK[got.result] > RANK[best.result]) {
          stop(best?.stream)
          best = { ...got, asked }
        } else {
          stop(got.stream)
        }
        // Nothing better to find, or the browser said no to the page as a whole.
        if (got.result === "ready" || got.result === "blocked") break
      }

      // A newer request (or the room closing) overtook this one.
      if (id !== requestId.current) {
        stop(best?.stream)
        return
      }

      const next = best?.stream ?? null
      // A picked device that could not be opened is forgotten.
      if (choice.camera && best?.asked.camera !== choice.camera) save("camera", "")
      if (choice.mic && best?.asked.mic !== choice.mic) save("mic", "")

      stop(streamRef.current)
      streamRef.current = next
      if (fresh) wanted.current = { mic: true, camera: true }
      next?.getAudioTracks().forEach((track) => (track.enabled = wanted.current.mic))
      next?.getVideoTracks().forEach((track) => (track.enabled = wanted.current.camera))
      setStream(next)
      setMicOn(wanted.current.mic)
      setCameraOn(wanted.current.camera)
      setAccess(best?.result ?? "unavailable")
      setCameraId(next?.getVideoTracks()[0]?.getSettings().deviceId ?? "")
      setMicId(next?.getAudioTracks()[0]?.getSettings().deviceId ?? "")
      listDevices()
    },
    [listDevices],
  )

  useEffect(() => {
    setCanPickSpeaker(typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype)
    setSpeakerId(saved("speaker"))
    request({ camera: saved("camera"), mic: saved("mic") }, true)

    // Headphones plugged in, a webcam pulled out.
    const mediaDevices = navigator.mediaDevices
    mediaDevices?.addEventListener?.("devicechange", listDevices)
    return () => {
      mediaDevices?.removeEventListener?.("devicechange", listDevices)
      requestId.current++
      stop(streamRef.current)
      streamRef.current = null
    }
  }, [request, listDevices])

  /** The real devices of each kind, for the pickers. */
  const devices = useMemo(() => {
    const real = (kind: MediaDeviceKind): MediaDeviceChoice[] =>
      listed
        .filter((device) => device.kind === kind && !isAlias(device.id))
        // Chrome ends a USB device's name with its ids, "(05ac:8514)".
        .map((device) => ({ id: device.id, label: device.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "") }))
    return { cameras: real("videoinput"), mics: real("audioinput"), speakers: real("audiooutput") }
  }, [listed])

  /** The real device behind "default", so the picker can name what is in use. */
  const named = (id: string, kind: MediaDeviceKind) => {
    if (!isAlias(id)) return id
    const alias = listed.find((device) => device.kind === kind && device.id === id)
    const real = alias && listed.find((device) => device.kind === kind && !isAlias(device.id) && device.group === alias.group)
    return real?.id ?? id
  }

  const hasMic = !!stream?.getAudioTracks().length
  const hasCamera = !!stream?.getVideoTracks().length

  const toggleMic = () => {
    if (!hasMic) return
    stream!.getAudioTracks().forEach((track) => (track.enabled = !micOn))
    wanted.current.mic = !micOn
    setMicOn(!micOn)
  }

  const toggleCamera = () => {
    if (!hasCamera) return
    stream!.getVideoTracks().forEach((track) => (track.enabled = !cameraOn))
    wanted.current.camera = !cameraOn
    setCameraOn(!cameraOn)
  }

  return {
    stream,
    access,
    /** "Try again": asks afresh, with the devices picked earlier. */
    request: () => request({ camera: saved("camera"), mic: saved("mic") }, true),
    hasMic,
    hasCamera,
    micOn: hasMic && micOn,
    cameraOn: hasCamera && cameraOn,
    toggleMic,
    toggleCamera,
    devices,
    cameraId: named(cameraId, "videoinput"),
    micId: named(micId, "audioinput"),
    speakerId,
    /** The browser can send sound to a chosen speaker (Safari cannot). */
    canPickSpeaker,
    chooseCamera: (id: string) => {
      save("camera", id)
      request({ camera: id, mic: micId }, false)
    },
    chooseMic: (id: string) => {
      save("mic", id)
      request({ camera: cameraId, mic: id }, false)
    },
    chooseSpeaker: (id: string) => {
      save("speaker", id)
      setSpeakerId(id)
    },
  }
}

export type LocalMedia = ReturnType<typeof useLocalMedia>
