# Beryl — Core Architecture Review

This document exists to be checked *before* more features get built on
top of it. It covers exactly the three areas flagged for review, plus
the relationship/permission service that backs all of them.

---

## 1. Phone vs. username discovery

Two genuinely different flows, enforced **server-side**, not just
routed differently in the UI:

```
Phone search  →  resolves directly to the User's personal identity
                  →  chat is allowed immediately (subject to canMessage())
                  →  tapping the header opens the Personal Profile

Username search → resolves to the ChannelProfile only
                  →  no chat access yet
                  →  Follow is the only available action initially
                  →  chat unlocks only once Friendship exists
```

The important design point: **the two flows return different data
shapes from different endpoints**, so there's no single "get user"
endpoint that a client could call with a phone number to bypass the
username flow, or vice versa.

- `POST /api/search/phone` → looks up `User` by phone (server-side
  only; phone numbers are `select: false` in the schema — see
  `docs/database.md`), returns a **PersonalProfileSummary** DTO
  (name, avatar, username, verified badge — never the raw number back
  to the client beyond confirming a match).
- `GET /api/search/username?q=` → looks up `ChannelProfile`, returns a
  **ChannelProfileSummary** DTO (avatar, cover, bio, follower/video
  counts, follow state).

Whether a chat can actually be opened is **not** decided by which
search box was used — it's decided by `canMessage()` at the moment the
message-send API is called (see §4). Phone search *usually* results in
an allowed chat because phone-book-style discovery implies an existing
real-world relationship, but the permission check still runs — if the
target has set `whoCanMessage: "friends"` in their privacy settings,
phone-discovered chat is blocked too, same as anywhere else. This
means the two-flow distinction is a **discovery/UX** rule, while
messaging permission is a **single, consistently-enforced** rule
underneath it. That's the correct layering: UI flows can multiply, but
there is exactly one place that decides if a message is allowed.

---

## 2. Calling architecture

> **Status: not built yet.** This section is the intended design. No calling code exists today:
> the chat header's phone/video icons are placeholders, there is no signaling code, no
> `RTCPeerConnection`, and the `Call` model is unused. 1:1 voice/video calls are being built in
> **Phase 12b**; group calls come after. Since Phase 9, browsers can't broadcast on Beryl's
> private realtime channels, so Phase 12b relays signaling through the server (an authenticated
> API route that publishes to the other participant's private topic) instead of browser-to-browser
> Supabase broadcast.

**Media**: real WebRTC `RTCPeerConnection`, browser-native, free,
no vendor.

**Signaling — deliberately NOT on Vercel serverless.** Vercel
functions are request/response and don't hold persistent WebSocket
connections, so offer/answer/ICE-candidate exchange can't live there.
Two free-tier-friendly options were considered:

| Option | Free tier | Verdict |
|---|---|---|
| Supabase Realtime (Postgres-backed pub/sub, used only as a signaling bus) | Generous free tier, already justified for typing/presence | **Chosen** — one less service to manage, already in the stack |
| A dedicated Node/`ws` signaling server on Railway/Render free tier | Free tier exists but sleeps/has cold starts on some plans | Rejected as first choice — adds a second deployable to babysit for no benefit over Supabase |

Planned: signaling sits behind the existing server-side realtime
provider (`server/services/realtime/realtime-provider.ts`), so outgrowing
Supabase's free tier or moving to a dedicated signaling server later is
a provider swap — nothing in the call UI or the `Call` model changes.
(The `CallSignalingProvider` / `SupabaseSignalingProvider` described in
earlier drafts of this document were never built.)

**TURN (needed because plain STUN fails behind symmetric NATs/strict
corporate networks — realistically ~10-20% of real-world calls need a
relay)**: planned — credentials issued by the server, never shipped to
the browser as static env vars. MVP default is public STUN servers plus a documented free-tier
TURN option (e.g. Metered.ca's free 50GB/month TURN, or
OpenRelay) — configured entirely through environment variables, no
code change needed to swap providers. Group calls beyond 2 participants
use a full-mesh of peer connections for the MVP (fine up to ~4
participants); an SFU (e.g. LiveKit's free tier) is the documented
upgrade path for larger group calls, again behind the same interface
so it's a provider swap, not a rewrite.

**What's stored vs. ephemeral**: the `Call` model persists only the
*record* (participants, type, status, duration) for call history.
Offer/answer SDP and ICE candidates are never persisted — they're
transient signaling data, relayed and discarded.

---

## 3. Identity / profile architecture

- `User` (personal identity: phone, name, avatar, privacy settings) and
  `ChannelProfile` (creator identity: username, cover, follower counts)
  are **separate models**, linked 1:1 by `ChannelProfile.userId`, per
  the reasoning in `docs/database.md`. A user does not need a
  `ChannelProfile` to exist — it's created when they first "activate"
  a channel (onboarding step 5 in the reference flow, or later from
  Settings).
- Phone discovery → Personal Profile. Username discovery and the
  Channels feed → Channel Profile. Both are enforced by the two
  distinct search endpoints above — a client cannot request a
  ChannelProfile's owner's phone number, and cannot request a User's
  personal profile via username search.
- **One reusable component**, `<ChannelProfileCard />`, renders the
  channel profile identically in every entry point named in the brief
  (channel feed, username search result, chat header tap-through when
  applicable, status, video author). It takes a `channelProfileId` and
  the current viewer's relationship state and renders consistently —
  no per-surface forks.

---

## Relationship / permission service

`server/services/relationship.service.ts` is the single source of
truth. Nothing else in the codebase is allowed to hand-roll a
"can this user message that user" check — every API route imports
from here.

```ts
getRelationshipState(viewerId, targetId): Promise<RelationshipState>
canMessage(viewerId, targetId): Promise<PermissionResult>
canFollow(viewerId, targetId): Promise<PermissionResult>
canCall(viewerId, targetId): Promise<PermissionResult>
canViewStatus(viewerId, authorId): Promise<PermissionResult>
canViewProfile(viewerId, targetId): Promise<PermissionResult>
```

Every function returns `{ allowed: boolean; reason?: string }` rather
than a bare boolean, so API routes can turn a denial into a correct
403 message (`"blocked"`, `"not_friends"`, `"private_status"`, etc.)
instead of a generic failure — this matters for good empty/error
states in the UI (§25 of the brief).

Rules encoded (server-side, unit-tested — see `tests/relationship.service.test.ts`):

- **Blocked** (either direction) → everything is denied, full stop.
  This check runs first in every function.
- `canFollow` → denied only by a block. Following is otherwise always
  allowed (it's how strangers become friends).
- `canMessage` → allowed if a `Friendship` exists, **or** if the
  target's `privacy.whoCanMessage` is `"everyone"`, **or** if it's
  `"contacts"` and the two have an existing `Chat` document already
  (i.e. phone-discovered chats that predate a formal friendship still
  work, matching §2 of the brief). Denied otherwise.
- `canCall` → same as `canMessage` (you can't call someone you can't
  message), plus checked again independently at call-initiation time
  in case privacy settings changed between opening the chat and
  placing the call.
- `canViewStatus` → checks the status's own `privacy` field
  (`everyone` / `contacts` / `friends` / `custom` audience list)
  against the relationship state, not the viewer's general messaging
  permission — a friend can be excluded from one specific status via
  `customAudienceIds` even though `canMessage` would otherwise allow it.
- `canViewProfile` → the Personal Profile always requires at least
  "not blocked"; additional fields (phone number) are further gated by
  `privacy.findByPhone`. The Channel Profile is public by design
  (that's the point of a channel) unless blocked.

## Phone-number discovery privacy + rate limiting

- `User.privacy.findByPhone` (`everyone` / `contacts` / `nobody`) is
  checked inside `POST /api/search/phone` before a match is even
  confirmed — if set to `nobody`, the endpoint returns "not found"
  regardless of whether the number exists, so the setting can't be
  used as an oracle to detect account existence.
- **Rate limiting** is enforced server-side via a `RateLimit`
  collection (`{ key, windowStart, count }`, TTL-indexed) rather than
  an external Redis service, to stay at $0 — a phone-search-specific
  limiter (`server/lib/rate-limit.ts`) caps each authenticated user to
  20 phone lookups per 10 minutes and 100/day. This is intentionally a
  swappable interface too: if you outgrow it, Upstash Redis (free
  tier, HTTP-based, works from Vercel serverless) is a drop-in
  replacement — same interface, no call-site changes.
- All phone lookups are logged (`userId`, timestamp, hit/miss — never
  the queried number in plaintext logs) so abuse patterns are
  reviewable later without having designed that in as an afterthought.

## Why this is sound to build on

- Every permission decision lives in one module, is unit-testable in
  isolation (no DB mocking gymnastics — see the test file), and every
  API route is a thin wrapper that calls it and translates the result
  to an HTTP status. Adding a new surface (e.g. "can this user see
  this video comment") means adding one function here, not auditing
  every route.
- The two discovery flows are separated at the **endpoint/DTO** level,
  not just the UI, so there's no accidental data leak path.
- Calling (planned, Phase 12b) is meant to keep its free-tier choices
  (Supabase Realtime as the relay, public STUN + a free TURN tier)
  swappable later without touching `Call`, the UI, or each other.

If anything here should change, this is the file to edit — the
service and its tests are the next thing built, so the contract above
is what the rest of the app will assume.
