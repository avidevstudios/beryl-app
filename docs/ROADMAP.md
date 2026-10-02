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

## Planned

| Phase | Scope |
|---|---|
| 10 | Message actions (edit, delete, react, reply, forward) |
| 11 | Unified chats list + notifications |
| 12 | Group extras: invite links, join approvals, group calls |
| 13 | Channels/status media + comments |
| 14 | Privacy, devices, settings, themes |
| 15 | UI redesign to match `docs/design/` |
| 16 | Hardening: Next.js/deps upgrade + `npm audit`, ESLint config, missing `docs/deployment.md` and seed scripts, non-atomic message writes, before deploy: generate a fresh ES256 realtime signing key (the current one was shown in a local session) and import/rotate it per `docs/realtime-setup.md`, remove Atlas `0.0.0.0/0` network access, rotate the Atlas DB password |

## Known issues

- **No real SMS provider.** Phone verification prints codes to the server console in development and fails in production until a provider is wired into `server/services/sms/sms-provider.ts`.
- **"Approve new members" is only a stored setting.** The approval flow arrives with Phase 12.
- **Production returns 500 when Supabase is missing,** even though the message was already saved (realtime publish throws after persistence). → Phase 9 / 16.
- **Cloudinary free plan blocks PDF/ZIP delivery by default.** Enable "Allow delivery of PDF and ZIP files" in Cloudinary Settings → Security for file attachments to open.
