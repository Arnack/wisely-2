"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { RealtimeChannel } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/client"

/**
 * A one-to-one call over plain WebRTC.
 *
 * Media and chat travel peer to peer. Only the handshake (who is here, session
 * descriptions, ICE candidates) goes through a Supabase Realtime broadcast
 * channel named `call:<room>`.
 *
 * Cloudflare's public STUN server finds each side's public address. There is no
 * TURN relay, so two people behind networks that block direct connections
 * (symmetric NAT, strict firewalls) cannot connect.
 */
export const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }]

/** How long to wait for the connection before calling it failed. */
const CONNECT_TIMEOUT_MS = 30_000

export type CallPhase =
  | "idle" // not joined yet
  | "waiting" // joined, the other person is not here
  | "connecting" // the other person is here, negotiating
  | "connected"
  | "reconnecting" // was connected, the link dropped, trying again
  | "failed" // could not connect; offer a retry
  | "full" // two people are already in this room

export interface CallPeer {
  clientId: string
  userId: string
  name: string
}

export interface MediaState {
  mic: boolean
  camera: boolean
  screen: boolean
}

export interface ChatMessage {
  id: string
  mine: boolean
  text: string
  at: number
}

/**
 * `hello`    "I am here." Whoever is present answers with `welcome`.
 * `welcome`  "I have just built a fresh connection for you under this session; build yours."
 *            Also how either side asks for a rebuild later (retry).
 * Everything after that carries the session, so leftovers from a replaced connection are dropped.
 */
type Signal =
  | { kind: "hello"; from: string; userId: string; name: string }
  | { kind: "welcome"; from: string; to: string; userId: string; name: string; session: string }
  | { kind: "full"; from: string; to: string }
  | { kind: "bye"; from: string }
  | { kind: "description"; from: string; to: string; session: string; description: RTCSessionDescriptionInit }
  | { kind: "candidates"; from: string; to: string; session: string; candidates: RTCIceCandidateInit[] }

type DataMessage =
  | { t: "chat"; id: string; text: string; at: number }
  | ({ t: "media" } & MediaState)
  // Anything else the room adds on top of the call (the whiteboard). A tab that
  // does not know a topic, or this kind at all, ignores it.
  | { t: "app"; topic: string; body: unknown }

/** The most a single message on the direct link may weigh. Browsers disagree above 16 KB. */
const MAX_APP_MESSAGE_CHARS = 14_000

interface UsePeerCallOptions {
  roomName: string
  /**
   * What the signalling channel is named after. A booking's room has a key of
   * its own, so knowing the booking's id is not enough to listen in.
   */
  channelKey?: string
  userId: string
  userName: string
  /** Camera and microphone. May be null (joined without them) and may change. */
  localStream: MediaStream | null
  /** What we are sending right now, mirrored to the other side. */
  mediaState: MediaState
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export function usePeerCall({ roomName, channelKey, userId, userName, localStream, mediaState }: UsePeerCallOptions) {
  const [phase, setPhase] = useState<CallPhase>("idle")
  const [peer, setPeer] = useState<CallPeer | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [remoteHasVideo, setRemoteHasVideo] = useState(false)
  const [remoteMedia, setRemoteMedia] = useState<MediaState>({ mic: true, camera: true, screen: false })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [chatReady, setChatReady] = useState(false)
  const [linkCount, setLinkCount] = useState(0)
  const appHandlers = useRef(new Map<string, Set<(body: unknown) => void>>())
  const [signalError, setSignalError] = useState(false)

  const clientId = useRef("")
  const channel = useRef<RealtimeChannel | null>(null)
  const pc = useRef<RTCPeerConnection | null>(null)
  const dc = useRef<RTCDataChannel | null>(null)
  const peerRef = useRef<CallPeer | null>(null)
  const joined = useRef(false)
  /**
   * Which connection attempt we are on, e.g. "000003:<clientId>". It only ever grows, and a
   * higher one always wins, so two tabs that both ask for a rebuild at once still agree.
   */
  const session = useRef("")
  const sessionCount = useRef(0)

  // Perfect negotiation state (https://w3c.github.io/webrtc-pc/#perfect-negotiation-example)
  const polite = useRef(false)
  const makingOffer = useRef(false)
  const ignoreOffer = useRef(false)

  const inboundCandidates = useRef<RTCIceCandidateInit[]>([])
  const outboundCandidates = useRef<RTCIceCandidateInit[]>([])
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const connectTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triedIceRestart = useRef(false)
  const everConnected = useRef(false)
  /** The other tab dropped off the signalling channel; if media drops too, they have gone. */
  const peerOffline = useRef(false)
  /** Signals are handled one at a time, in arrival order. */
  const queue = useRef<Promise<void>>(Promise.resolve())

  /** `peerLeft`, reachable from the connection's own event handlers. */
  const leftRef = useRef<() => void>(() => {})

  const localStreamRef = useRef(localStream)
  const mediaStateRef = useRef(mediaState)
  /** A track that temporarily replaces the camera (screen sharing). */
  const videoOverride = useRef<MediaStreamTrack | null>(null)
  const identity = useRef({ userId, userName })
  identity.current = { userId, userName }

  const send = useCallback((signal: Signal) => {
    channel.current?.send({ type: "broadcast", event: "signal", payload: signal }).catch(() => {})
  }, [])

  const sendData = useCallback((message: DataMessage) => {
    if (dc.current?.readyState === "open") dc.current.send(JSON.stringify(message))
  }, [])

  const clearTimers = () => {
    if (flushTimer.current) clearTimeout(flushTimer.current)
    if (connectTimer.current) clearTimeout(connectTimer.current)
    flushTimer.current = null
    connectTimer.current = null
  }

  const nextSession = () => `${String(sessionCount.current + 1).padStart(6, "0")}:${clientId.current}`

  const closeConnection = useCallback(() => {
    clearTimers()
    if (dc.current) {
      dc.current.onopen = dc.current.onclose = dc.current.onmessage = null
      dc.current.close()
      dc.current = null
    }
    if (pc.current) {
      const old = pc.current
      old.onnegotiationneeded = old.onicecandidate = old.ontrack = old.onconnectionstatechange = null
      old.close()
      pc.current = null
    }
    inboundCandidates.current = []
    outboundCandidates.current = []
    makingOffer.current = false
    ignoreOffer.current = false
    triedIceRestart.current = false
    everConnected.current = false
    peerOffline.current = false
    setChatReady(false)
    setRemoteStream(null)
    setRemoteHasVideo(false)
    setRemoteMedia({ mic: true, camera: true, screen: false })
  }, [])

  /** Put our current tracks on the connection: add what is missing, swap what changed. */
  const syncTracks = useCallback(() => {
    const connection = pc.current
    if (!connection) return
    const stream = localStreamRef.current
    const audio = stream?.getAudioTracks()[0] ?? null
    const video = videoOverride.current ?? stream?.getVideoTracks()[0] ?? null

    for (const [kind, track] of [
      ["audio", audio],
      ["video", video],
    ] as const) {
      const transceiver = connection
        .getTransceivers()
        .find((t) => t.sender.track?.kind === kind || (!t.sender.track && t.receiver.track?.kind === kind))
      if (transceiver) {
        if (transceiver.sender.track !== track) {
          transceiver.sender.replaceTrack(track).catch(() => {})
          // A transceiver created by the other side's offer starts receive-only.
          if (track && (transceiver.direction === "recvonly" || transceiver.direction === "inactive")) {
            transceiver.direction = "sendrecv"
          }
        }
      } else if (track) {
        connection.addTrack(track, stream ?? new MediaStream([track]))
      }
    }
  }, [])

  const startConnection = useCallback(
    (remote: CallPeer, sessionId: string) => {
      closeConnection()
      session.current = sessionId
      sessionCount.current = Math.max(sessionCount.current, parseInt(sessionId, 10) || 0)
      peerRef.current = remote
      setPeer(remote)
      setPhase("connecting")

      const connection = new RTCPeerConnection({ iceServers: ICE_SERVERS })
      pc.current = connection
      // One side yields when both make an offer at once. Any stable rule works.
      polite.current = clientId.current > remote.clientId

      // Both sides open the same pre-agreed channel, so neither has to wait for the other.
      const data = connection.createDataChannel("call", { negotiated: true, id: 0 })
      dc.current = data
      data.onopen = () => {
        setChatReady(true)
        // Counted, because a rebuilt connection opens a new link without the old one being seen to close.
        setLinkCount((count) => count + 1)
        sendData({ t: "media", ...mediaStateRef.current })
      }
      data.onclose = () => {
        setChatReady(false)
        // Their side closed the connection and they are off the channel too: they have left.
        if (dc.current === data && peerOffline.current) leftRef.current()
      }
      data.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as DataMessage
          if (message.t === "chat") {
            setMessages((prev) => [...prev, { id: message.id, mine: false, text: message.text, at: message.at }])
          } else if (message.t === "media") {
            setRemoteMedia({ mic: message.mic, camera: message.camera, screen: message.screen })
          } else if (message.t === "app" && typeof message.topic === "string") {
            appHandlers.current.get(message.topic)?.forEach((handler) => {
              // One listener failing must not cost the others, or the call, their messages.
              try {
                handler(message.body)
              } catch {
                // Ignored.
              }
            })
          }
        } catch {
          // Not ours; ignore.
        }
      }

      const incoming = new MediaStream()
      connection.ontrack = ({ track }) => {
        if (!incoming.getTracks().includes(track)) incoming.addTrack(track)
        track.onended = () => {
          incoming.removeTrack(track)
          setRemoteHasVideo(incoming.getVideoTracks().length > 0)
        }
        // The stream object stays the same, so track changes are reported separately.
        setRemoteStream(incoming)
        setRemoteHasVideo(incoming.getVideoTracks().length > 0)
      }

      connection.onnegotiationneeded = async () => {
        try {
          makingOffer.current = true
          await connection.setLocalDescription()
          if (connection.localDescription) {
            send({
              kind: "description",
              from: clientId.current,
              to: remote.clientId,
              session: sessionId,
              description: connection.localDescription.toJSON(),
            })
          }
        } catch (error) {
          console.error("[call] could not create an offer", error)
        } finally {
          makingOffer.current = false
        }
      }

      // Candidates arrive in bursts; send them in small batches.
      connection.onicecandidate = ({ candidate }) => {
        if (!candidate) return
        outboundCandidates.current.push(candidate.toJSON())
        if (flushTimer.current) return
        flushTimer.current = setTimeout(() => {
          flushTimer.current = null
          const candidates = outboundCandidates.current
          outboundCandidates.current = []
          if (candidates.length > 0) {
            send({ kind: "candidates", from: clientId.current, to: remote.clientId, session: sessionId, candidates })
          }
        }, 120)
      }

      connection.onconnectionstatechange = () => {
        if (pc.current !== connection) return
        switch (connection.connectionState) {
          case "connected":
            if (connectTimer.current) clearTimeout(connectTimer.current)
            connectTimer.current = null
            triedIceRestart.current = false
            everConnected.current = true
            setPhase("connected")
            break
          case "disconnected":
            if (peerOffline.current) {
              leftRef.current()
              break
            }
            // Often recovers by itself within a few seconds.
            if (everConnected.current) setPhase("reconnecting")
            break
          case "failed":
            if (peerOffline.current) {
              leftRef.current()
            } else if (!triedIceRestart.current) {
              triedIceRestart.current = true
              setPhase(everConnected.current ? "reconnecting" : "connecting")
              connection.restartIce()
            } else {
              setPhase("failed")
            }
            break
        }
      }

      connectTimer.current = setTimeout(() => {
        if (pc.current === connection && connection.connectionState !== "connected") setPhase("failed")
      }, CONNECT_TIMEOUT_MS)

      syncTracks()
    },
    [closeConnection, send, sendData, syncTracks],
  )

  const peerLeft = useCallback(() => {
    closeConnection()
    peerRef.current = null
    setPeer(null)
    if (joined.current) setPhase("waiting")
  }, [closeConnection])
  leftRef.current = peerLeft

  const handleSignal = useCallback(
    async (signal: Signal) => {
      const me = clientId.current
      if (!joined.current || signal.from === me) return
      if ("to" in signal && signal.to !== me) return
      const current = peerRef.current

      switch (signal.kind) {
        case "hello": {
          const remote: CallPeer = { clientId: signal.from, userId: signal.userId, name: signal.name }
          if (current && current.clientId === remote.clientId) {
            // The same tab saying hello again (its signalling reconnected). Only rebuild if we lost them.
            const state = pc.current?.connectionState
            if (state === "connected" || state === "connecting" || state === "new") return
          } else if (current && current.userId !== remote.userId) {
            // A third person. A call has two seats.
            send({ kind: "full", from: me, to: remote.clientId })
            return
          }
          // First arrival, or the same person back after a reload: start afresh with them.
          const sessionId = nextSession()
          send({
            kind: "welcome",
            from: me,
            to: remote.clientId,
            userId: identity.current.userId,
            name: identity.current.userName,
            session: sessionId,
          })
          startConnection(remote, sessionId)
          return
        }

        case "welcome": {
          const remote: CallPeer = { clientId: signal.from, userId: signal.userId, name: signal.name }
          if (current && current.clientId !== remote.clientId && current.userId !== remote.userId) return
          // Ours is the same or newer (both sides asked at once): they will come over to ours.
          if (current?.clientId === remote.clientId && signal.session <= session.current) return
          startConnection(remote, signal.session)
          return
        }

        case "full":
          if (!current) {
            joined.current = false
            setPhase("full")
            const ch = channel.current
            channel.current = null
            if (ch) createClient().removeChannel(ch)
          }
          return

        case "bye":
          if (current?.clientId === signal.from) peerLeft()
          return

        case "description": {
          const connection = pc.current
          if (!connection || current?.clientId !== signal.from || signal.session !== session.current) return
          const { description } = signal
          const collision =
            description.type === "offer" && (makingOffer.current || connection.signalingState !== "stable")
          ignoreOffer.current = !polite.current && collision
          if (ignoreOffer.current) return

          await connection.setRemoteDescription(description)
          const queued = inboundCandidates.current
          inboundCandidates.current = []
          for (const candidate of queued) {
            await connection.addIceCandidate(candidate).catch(() => {})
          }
          if (description.type === "offer") {
            // Their offer may have created receive-only transceivers; attach our tracks to them.
            syncTracks()
            await connection.setLocalDescription()
            if (connection.localDescription) {
              send({
                kind: "description",
                from: me,
                to: signal.from,
                session: signal.session,
                description: connection.localDescription.toJSON(),
              })
            }
          }
          return
        }

        case "candidates": {
          const connection = pc.current
          if (!connection || current?.clientId !== signal.from || signal.session !== session.current) return
          for (const candidate of signal.candidates) {
            if (!connection.remoteDescription) {
              // Too early: keep it until the description it belongs to is set.
              inboundCandidates.current.push(candidate)
              continue
            }
            try {
              await connection.addIceCandidate(candidate)
            } catch (error) {
              if (!ignoreOffer.current) console.warn("[call] candidate rejected", error)
            }
          }
          return
        }
      }
    },
    [peerLeft, send, startConnection, syncTracks],
  )

  const leave = useCallback(() => {
    const ch = channel.current
    if (ch && joined.current) {
      ch.send({ type: "broadcast", event: "signal", payload: { kind: "bye", from: clientId.current } }).catch(() => {})
    }
    joined.current = false
    closeConnection()
    peerRef.current = null
    setPeer(null)
    setPhase("idle")
    channel.current = null
    if (ch) createClient().removeChannel(ch)
  }, [closeConnection])

  const join = useCallback(() => {
    if (joined.current) return
    joined.current = true
    clientId.current = newId()
    session.current = ""
    sessionCount.current = 0
    setSignalError(false)
    setMessages([])
    setPhase("waiting")

    const me = clientId.current
    const ch = createClient().channel(`call:${channelKey || roomName}`, {
      config: { broadcast: { self: false }, presence: { key: me } },
    })
    channel.current = ch

    ch.on("broadcast", { event: "signal" }, ({ payload }) => {
      queue.current = queue.current
        .then(() => handleSignal(payload as Signal))
        .catch((error) => console.error("[call] signal failed", error))
    })

    // Presence tells us when the other tab disappears without saying goodbye.
    // A healthy call survives a signalling blip, so only act once media has dropped too.
    ch.on("presence", { event: "leave" }, ({ key }) => {
      if (peerRef.current?.clientId !== key) return
      const mediaAlive = pc.current?.connectionState === "connected" && dc.current?.readyState === "open"
      if (mediaAlive) peerOffline.current = true
      else peerLeft()
    })
    ch.on("presence", { event: "join" }, ({ key }) => {
      if (peerRef.current?.clientId === key) peerOffline.current = false
    })

    ch.subscribe((status) => {
      if (channel.current !== ch) return
      if (status === "SUBSCRIBED") {
        setSignalError(false)
        ch.track({ userId: identity.current.userId, name: identity.current.userName }).catch(() => {})
        // Offers are not stored anywhere, so announce ourselves and let whoever is here answer.
        send({ kind: "hello", from: me, userId: identity.current.userId, name: identity.current.userName })
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setSignalError(true)
      }
    })
  }, [channelKey, handleSignal, peerLeft, roomName, send])

  /** Throw the connection away and negotiate again with the same person. Both sides rebuild. */
  const retry = useCallback(() => {
    const remote = peerRef.current
    if (!joined.current) return
    if (remote) {
      const sessionId = nextSession()
      send({
        kind: "welcome",
        from: clientId.current,
        to: remote.clientId,
        userId: identity.current.userId,
        name: identity.current.userName,
        session: sessionId,
      })
      startConnection(remote, sessionId)
    } else {
      send({
        kind: "hello",
        from: clientId.current,
        userId: identity.current.userId,
        name: identity.current.userName,
      })
    }
  }, [send, startConnection])

  const sendMessage = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed || dc.current?.readyState !== "open") return false
      const message: ChatMessage = { id: newId(), mine: true, text: trimmed, at: Date.now() }
      sendData({ t: "chat", id: message.id, text: message.text, at: message.at })
      setMessages((prev) => [...prev, message])
      return true
    },
    [sendData],
  )

  /**
   * Sends something of the room's own over the direct link. False when it did
   * not go: nobody is connected, or the message is too large. Never throws, so
   * it is safe to call from a pointer handler.
   */
  const sendApp = useCallback((topic: string, body: unknown) => {
    const link = dc.current
    if (link?.readyState !== "open") return false
    try {
      const text = JSON.stringify({ t: "app", topic, body })
      if (text.length > MAX_APP_MESSAGE_CHARS) return false
      link.send(text)
      return true
    } catch {
      return false
    }
  }, [])

  /** Listens for what the other side sends under a topic. Returns how to stop. */
  const subscribeApp = useCallback((topic: string, handler: (body: unknown) => void) => {
    const handlers = appHandlers.current.get(topic) ?? new Set()
    handlers.add(handler)
    appHandlers.current.set(topic, handlers)
    return () => {
      handlers.delete(handler)
    }
  }, [])

  /** Send this track instead of the camera (screen sharing). Pass null to go back. */
  const setVideoOverride = useCallback(
    (track: MediaStreamTrack | null) => {
      videoOverride.current = track
      syncTracks()
    },
    [syncTracks],
  )

  // Camera or microphone arrived or changed after joining.
  useEffect(() => {
    localStreamRef.current = localStream
    syncTracks()
  }, [localStream, syncTracks])

  // Tell the other side what we are sending, so it can show "camera off" rather than a black tile.
  useEffect(() => {
    mediaStateRef.current = mediaState
    sendData({ t: "media", ...mediaState })
  }, [mediaState, sendData])

  // Leave cleanly when the page goes away.
  useEffect(() => {
    const onPageHide = () => {
      if (joined.current) {
        channel.current
          ?.send({ type: "broadcast", event: "signal", payload: { kind: "bye", from: clientId.current } })
          .catch(() => {})
      }
    }
    window.addEventListener("pagehide", onPageHide)
    return () => {
      window.removeEventListener("pagehide", onPageHide)
      leave()
    }
  }, [leave])

  return {
    phase,
    peer,
    remoteStream,
    remoteHasVideo,
    remoteMedia,
    messages,
    chatReady,
    signalError,
    join,
    leave,
    retry,
    sendMessage,
    setVideoOverride,
    /** How many times the direct link has opened: 0 before the first connection, more after each rebuild. */
    linkCount,
    sendApp,
    subscribeApp,
  }
}
