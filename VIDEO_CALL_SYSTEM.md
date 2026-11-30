# Video calls

One-to-one calls run in the browser over plain WebRTC, peer to peer. There is no media server and no LiveKit.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| Peer connection | `hooks/use-peer-call.ts` | `RTCPeerConnection`, perfect negotiation, ICE, data channel |
| Room UI | `components/video-call.tsx` | Pre-join check, stage, controls, chat |
| Access check | `app/(dashboard)/call/[roomName]/page.tsx` | Who may open which room, and when |
| Timing rules | `lib/call-window.ts` | Call window and room names |
| Test page | `app/(dashboard)/call-demo/page.tsx` | Starts a private test room |

- **Media and chat** go directly between the two browsers. Chat uses an `RTCDataChannel` and is not stored.
- **Signalling** (who is here, session descriptions, ICE candidates) goes over a Supabase Realtime broadcast channel named `call:<roomName>`. Nothing is written to the database for it.
- **ICE** uses Cloudflare's public STUN server, `stun:stun.cloudflare.com:3478`. No TURN.

### Joining

1. Each tab subscribes to the channel and broadcasts `hello`.
2. Whoever is already there answers `welcome`, and both sides create a peer connection.
3. Both may make an offer at once. One side is "polite" (decided by comparing client ids) and yields.
4. ICE candidates are sent in small batches and held until the remote description is set.

Offers are never stored, so nothing is lost if one person arrives late: the late tab says `hello` and negotiation starts then. A reload does the same.

## Rooms and access

| Room name | Who can join | When |
| --- | --- | --- |
| `appointment-<id>` | The customer and the expert on that booking, if it is `approved` | 15 min before the start until 30 min after the end |
| `test-<slug>` | Any signed-in user | Any time |

Anything else is redirected to the appointments page with an `?error=` code. The appointment id is read from the room name, so a query parameter cannot point a room at another booking.

A database trigger writes `meeting_url = /call/appointment-<id>?appointmentId=<id>` on approval. It lives with the rest of the schema in `supabase/migrations/`.

## In the room

Microphone, camera, screen sharing, chat, leave. Each side tells the other what it is sending, so a switched-off camera shows initials rather than a black tile.

A session is marked `completed` when someone leaves after more than a minute connected **and** within five minutes of the scheduled end (or later). Leaving earlier keeps the booking open so either side can rejoin.

Each join inserts a row into `call_logs` (best effort; a failure never blocks the call).

## Limits to know about

- **No TURN relay.** Two people behind networks that block direct connections (symmetric NAT, strict corporate firewalls) cannot connect. The room says so and offers a retry. Adding a TURN server means one more entry in `ICE_SERVERS`.
- **Two people only.** A third person is told the call is full.
- **Channel privacy.** The signalling channel is a public Realtime channel; its name contains the appointment id (a UUID). To lock it down further, turn on Realtime Authorization and make the channel private.
- **No recording.**

## Configuration

No environment variables beyond the existing Supabase ones. Realtime must be enabled for the project (it is by default).

## Testing

Open `/call-demo`, start a test call, then open the copied link in a second browser or on a phone signed in to the app.
