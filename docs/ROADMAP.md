# Beryl — Roadmap

Read this (and `docs/design/`) before starting any phase.

## Done

| Phase | Scope | Commit |
|---|---|---|
| 1–4 | Foundation: Next.js app, email-OTP auth + sessions, personal/channel profiles, phone & username search, follow/friend relationships, follower/following lists | (pre-`ecc4a7b` history) |
| 5 | Private chat & messaging: chats, cursor-paginated history, read/delivered state, typing, Supabase broadcast realtime | `ecc4a7b` |
| 6 | Group chat & permissions: groups, members, admin roles, send/info/add-member policies | `341a669` |
| 7 | Media attachments (image/video/audio/file) via signed direct-to-Cloudinary uploads with server-side verification; group avatar upload | `f6fcb61` |
| fix | Chat list shows the viewing user's own unread count | `ffa7e30` |
| 8 | Discovery & onboarding (optional phone verification with dev SMS console fallback, channel setup, Follow / Following / Friends / Blocked profile states, Message only when `canMessage` allows) + group management UI (add members, edit name/description, admin-only group settings, inline error feedback) | `9982f24` |
| 9 | Realtime security + presence: private `chat:{id}` / `group:{id}` channels gated by server-minted ES256 tokens (MongoDB membership checks) and an RLS policy, public access off; REST broadcast publishing; channel join retry with backoff; presence heartbeat writing `isOnline` / `lastSeenAt`. Setup: `docs/realtime-setup.md` | `f77966a` |
| 10 | Message actions for chats and groups: reply (quotes, jump to original), edit (own text/captions, 15 min, "(edited)"), delete for me / for everyone (own within 1 h; group admins any), forward (up to 5 targets, attachments copied server-side, "Forwarded"), one-emoji reactions with who-reacted, copy, message info (delivered/read times; group readers), sending → sent → delivered → read ticks with live `message:edited/deleted/reaction/delivered` events; rate-limited edits, reactions and forwards | `4d210e8` |
| 11 | Unified chats list (chats + groups in one list; All / Unread / Chats / Groups / Muted tabs; live previews, unread counts and "typing…") and mute for chats and groups, fed by a private per-user realtime topic `user:{id}`; in-app notifications (new follower, follow back, added to a group, made admin, reaction to your message) with a bell, a notifications page, mark read / mark all read, block filtering, one row per source (unique `dedupeKey`, atomic upserts), a per-actor 10-minute cooldown against toggle spam, cleanup when the source goes away, batched fan-out; opt-in in-tab browser notifications (hidden tab only, never for muted). Handoff: `docs/notifications.md` | `46832d4` |
| 12 | Group invite links + join approvals: one link per group (random token, only a SHA-256 hash stored, shown once on create/reset; optional 1-day/7-day expiry and max uses; atomic use counting; one generic error for bad links; admins reset/revoke), `/join/[token]` preview (name, photo, member count only) with sign-in return; with "approve new members" on, link joins and non-admin adds become pending requests that admins approve/decline (cap and blocks re-checked) and requesters can cancel; join-request/approved notifications with cleanup; rate-limited link creation, previews and joins | `6d9b97b` |
| 12b | 1:1 voice and video calls: ringing → accepted → ended plus declined / cancelled / missed / busy, each an atomic status change; one active call per user (`CallLine`); lazy timeouts (40 s ring → missed, 45 s without a heartbeat → ended) with no background worker; server-relayed signaling over the private `user:{id}` topic (participants only, validated, size- and rate-limited, never logged); per-call ICE servers (public STUN, optional time-limited TURN from a shared secret, server-only env vars); call screens, rings in every tab on any page, audio-only fallback, devices always released; Calls page (All / Missed / Incoming / Outgoing, call back); missed-call notifications and browser notifications. Details: `docs/calling.md` | `e336d75` |
| 12c | Group voice and video calls: full mesh of up to 4 people behind a `GroupMediaTopology` interface; start (members allowed to send messages), join and leave any time; one call per group, one per user, atomic joins; removed/leaving members dropped at once; ends when the last person leaves or everyone goes silent (lazy 45 s check); groups of ≤ 8 ring free members, everyone sees a live "Ongoing call" banner and a chats-list indicator; pair-to-pair signal relay (smaller user id offers); call grid with mute/camera indicators; group calls in history with "call again"; missed group call notifications. Details: `docs/calling.md` | `9182333` |

## Planned

| Phase | Scope |
|---|---|
| 13a | Status: text/photo/video status updates that expire after 24 h, audience per status, viewer, views, replies |
| 13b | Channels: channel media + comments |
| 14 | Privacy, devices, settings, themes |
| 15 | UI redesign to match `docs/design/` |
| 16 | Hardening: Next.js/deps upgrade + `npm audit`, ESLint config, missing `docs/deployment.md` and seed scripts, non-atomic message writes, before deploy: generate a fresh ES256 realtime signing key (the current one was shown in a local session) and import/rotate it per `docs/realtime-setup.md`, remove Atlas `0.0.0.0/0` network access, rotate the Atlas DB password; Web Push + a service worker so notifications arrive when no Beryl tab is open (Phase 11 only does in-tab browser notifications); a TURN server for calls across networks (Phase 12b only has public STUN, so calls between strict NATs / different networks may not connect); a ringtone for incoming and outgoing calls; notifications: retention/TTL (e.g. drop read rows after N days, cap per user) and a `{groupId}` index for group-delete cleanup; remaining notification cleanup gaps — a member's reaction notifications in a group they left, the reverse "you're now friends" row after an unfollow, rows from deleted accounts; decide whether an admin auto-promoted when the last admin leaves gets a `group_admin` notification |

## Known issues

- **No real SMS provider.** Phone verification prints codes to the server console in development and fails in production until a provider is wired into `server/services/sms/sms-provider.ts`.
- **"Delete for me" doesn't update your own list preview,** and isn't synced to your other open tabs/devices until they reload.
- **"Delete for everyone" doesn't remove media from Cloudinary** (forwarded copies share the asset URL) — the stored message loses its references, but the file stays on the CDN.
- **No edit history** — only the latest text and an "(edited)" label are kept.
- **Jumping to a quoted message only works if it's loaded;** otherwise the user is told to scroll up.
- **Invite links are shown only once.** Only a hash is stored, so after leaving group info the link can't be copied again — reset it for a new one. Changing expiry/max uses also means resetting.
- **Join requests:** pending requests never expire, and an admin's list shows at most 200; admins promoted after a request was made don't get its notification; the requests list doesn't update live (the bell does); every request uses one link use, even if later declined; the block check at join covers only the link's creator, not every member; someone added by a non-admin isn't told while pending and can't cancel.
- **`addGroupMembers` checks the member cap non-atomically** (link joins and approvals reserve a seat atomically).
- **Group calls:** a group call doesn't ring again in a tab opened after it started (the banner offers Join); a peer whose connection fails is retried only when the next participant update arrives; no active-speaker highlight; members of groups with 9+ people get no ring and no missed-call notification (only the banner); the mesh is capped at 4 people — larger calls need a media server (SFU).
- **Calls (1:1):** no ringtone and no speaker selection; reloading the page hangs up (a call can't be resumed); only the caller attempts ICE restarts; no camera switch or screen sharing; no "call" entry in the chat itself; inside the 10-minute notification cooldown a second missed call from the same person updates the notification quietly; TURN-relayed calls longer than `TURN_CREDENTIAL_TTL_SECONDS` (default 1 h) may drop; without a TURN server, calls across strict NATs may not connect.
- **Cloudinary free plan blocks PDF/ZIP delivery by default.** Enable "Allow delivery of PDF and ZIP files" in Cloudinary Settings → Security for file attachments to open.
