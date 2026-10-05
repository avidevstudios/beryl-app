# Calling (Phase 12b — 1:1 voice and video)

How a 1:1 call works, end to end. Server: `server/services/call.service.ts` (all state changes),
`models/Misc.ts` (`Call`, `CallLine`), routes under `app/api/calls/`. Client: `lib/calls/`
(`CallController`, `CallSession`, `getCallMedia`), `components/calls/` (`CallManager`, `CallScreen`,
`CallHistory`), `store/call-store.ts`. Group calls are not built yet.

## States

```
ringing ──accept──▶ accepted ──hang up / stale──▶ ended
   │
   ├─ callee declines ─────────▶ declined
   ├─ caller hangs up ─────────▶ cancelled   (a missed call for the callee)
   ├─ 40 s without an answer ──▶ missed      (a missed call for the callee)
   └─ callee already on a call ▶ busy        (recorded at start; a missed call for the callee)
```

- **Start** — `startCall(caller, callee, type, deviceId)`: authorized by `canCall` (same rule as
  messaging: blocks either way and the callee's privacy setting), rate-limited, then creates the
  `Call` and takes a `CallLine` for both people. Publishes `call:incoming` to the callee.
- **Accept** — `acceptCall(callId, user, deviceId)`: callee only, while ringing and before
  `ringingExpiresAt`. Publishes `call:accepted` (with the answering tab's id) to both people.
- **Decline / hang up** — `declineCall`, `endCall`: `endCall` cancels (caller, ringing), declines
  (callee, ringing) or ends (accepted, with `durationSeconds`).
- **Every transition is one conditional update** on the current status (`finish()` uses
  `findOneAndUpdate({ status: { $in: from } })`), so two tabs or two requests can't both accept or both
  end a call; the loser gets `not_ringing` / `not_active`.
- **Terminal statuses** release both `CallLine`s, publish `call:ended` to both people, and — for
  missed / cancelled / busy — create a `missed_call` notification for the callee.

## One call per user

`CallLine` has one row per user (unique `userId`) while they're ringing or on a call. `startCall`
takes the caller's line, then the callee's; if the callee already has one the call is recorded as
`busy`. A line left pointing at a finished call (a crash between steps) is reclaimed by
`reserveLine`.

## Timeouts (no background worker)

`expireStaleCalls(userIds)` runs before every call operation and history read for the users involved:

- **Ringing** past `RING_TIMEOUT_SECONDS` (40) → `missed`. Holds even if the caller's tab closed: the
  ringing tab asks for the call (`GET /api/calls/{id}`) after its own 40 s timer, which settles it.
- **Accepted** with either side silent for `CALL_STALE_SECONDS` (45) → `ended`, with the duration up to
  the last time both were seen. Each side calls `heartbeatCall` every 15 s (`HEARTBEAT_MS`).
- Closing the page sends `navigator.sendBeacon(/api/calls/{id}/end)` (`CallController.handlePageHide`),
  so the other side usually hears about it at once; the heartbeat rule is the fallback.

## Signaling (server-relayed)

Browsers can't broadcast on Beryl's private realtime channels (Phase 9), so `relaySignal` forwards
signals through the server:

1. A browser POSTs an offer, answer or a batch of ICE candidates to `/api/calls/{id}/signal`.
2. The route validates it with `callSignalSchema` (SDP ≤ 16 000 chars; ≤ 50 candidates of ≤ 1 000
   chars), the service checks the sender is a participant of an **accepted** call and rate-limits it
   (`CALL_SIGNAL_RATE_LIMIT`: 300 / min per user per call).
3. It publishes `call:signal` to the other person's private `user:{id}` topic, addressed (`toDevice`)
   to the tab that placed or answered the call; their other tabs ignore it.

The caller makes the offer once `call:accepted` arrives; the callee answers (`CallSession`). Local
candidates are batched every `CANDIDATE_BATCH_MS` (100 ms); remote ones are queued until the remote
description is set. **SDP and candidates are never stored or logged** — the dev console provider
prints `[call signal — not logged]` for `call:signal`.

Reconnecting: if the connection drops, the caller sends an ICE-restart offer (up to
`MAX_ICE_RESTARTS`); if it isn't back within `GIVE_UP_MS` (15 s) the call ends with "The connection was
lost."

## ICE servers (STUN/TURN)

`GET /api/calls/{id}/ice-servers` → `getIceServers`: only for a participant of a ringing/accepted call,
served with `Cache-Control: no-store`. All variables are **server-only**:

| Env var | Meaning |
|---|---|
| `STUN_URLS` | Optional, comma-separated. Default: Google's public STUN servers. |
| `TURN_URLS` | Optional, comma-separated `turn:`/`turns:` URLs. TURN is added only when this and the secret are set. |
| `TURN_SHARED_SECRET` | The TURN server's shared secret (coturn `use-auth-secret` / "TURN REST API" scheme). A secret. |
| `TURN_CREDENTIAL_TTL_SECONDS` | Lifetime of issued credentials (default 3600). |

`turnCredentials` makes time-limited credentials: username `"<expiry unix seconds>:<userId>"`,
credential `base64(HMAC-SHA1(secret, username))`. With STUN only, calls work on one computer or one
network; across strict NATs they need TURN.

## Client

- `CallManager` is mounted once in `app/(app)/layout.tsx`, so a call rings on any page and in every tab.
  `UserRealtime` owns the `user:{id}` subscription and forwards `call:*` events (`emitCallEvent`).
- The mic/camera are requested only from a click (Call or Accept) via `getCallMedia`. Permission denied
  → a clear message (and an incoming call is declined). Camera busy or missing on a video call →
  continues audio-only with a notice.
- Answering in one tab stops the others ringing (`call:accepted` carries the answering tab's id).
- The mic/camera are released on end, failure and page close (`cleanupMedia`).
- A tab opened while a call is ringing picks it up from `GET /api/calls/active`.

## Limits

| What | Limit |
|---|---|
| Starting calls | 10 / min per user (`CALL_START_RATE_LIMIT`) |
| Signals | 300 / min per user per call |
| Ringing | 40 s |
| Silent side of an accepted call | 45 s |

## History and notifications

`GET /api/calls?filter=all|missed|incoming|outgoing` (`listCalls`) — finished calls, newest first.
"Missed" = calls you received that ended missed, cancelled or busy. The Calls page (`/calls`,
`CallHistory`) has a call-back button per row. Missed calls notify through the notification service
(`missed_call`, one row per caller, cooldown applies) — see `docs/notifications.md`. An incoming call in
a hidden tab shows a browser notification if the user opted in.

## Not built (see `docs/ROADMAP.md`)

No ringtone; no speaker selection; a reload hangs up; only the caller restarts ICE; no camera switch or
screen share; no "call" entry in the chat; TURN-relayed calls longer than the credential TTL may drop.
