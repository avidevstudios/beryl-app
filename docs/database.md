# Beryl — Database Architecture

MongoDB Atlas (free M0 tier) + Mongoose. Decisions below follow the
principle: **embed what's small, bounded, and always read together;
use a separate collection when data is unbounded, queried
independently, or needs its own indexes.**

## Collections

| Collection | Why it's a separate collection |
|---|---|
| `User` | Core identity + auth. Personal profile fields (name, bio, avatar) are **embedded directly on User** — they're 1:1, small, and always fetched together with the account. No separate `PersonalProfile` collection. |
| `ChannelProfile` | A user *may* activate a creator/channel identity. Queried independently (channel feed, username search) far more often than the personal account, and can grow its own follower/video-count fields — kept separate so channel queries never touch the full user document. |
| `Follow` | Unbounded, high-write-volume edge (`followerId → followingId`). Compound unique index `{followerId, followingId}` and a reverse index `{followingId, followerId}` for followers lists. |
| `Friendship` | Materialized when a mutual follow is detected (see `docs/authentication.md`/service layer). Kept as its own collection instead of computing "mutual follow" on every chat-access check, because friendship gates private messaging and is checked on the hot path of every chat open. Denormalizing here trades a small amount of write complexity for cheap reads. |
| `Block` | Independent moderation edge, checked on nearly every read path (messages, search, profiles) — needs its own index `{blockerId, blockedId}`. |
| `Chat` | One document per private conversation. Holds `participantIds` (max 2), `lastMessage` (denormalized preview for the chat list), and per-participant `mutedUntil` / `unreadCount`. Also holds `participantsKey` — a canonical, order-independent string derived from the two participant IDs, with a unique index — so `findOrCreateChat` can be a single atomic upsert instead of a race-prone find-then-create (two near-simultaneous "message this person" clicks must resolve to one chat, not two). Messages live separately (see below) — a chat can have thousands of messages, far past what should ever be embedded. |
| `Group` | Group metadata + settings (permissions, description, avatar), plus `lastMessage` (denormalized, same pattern as `Chat`, for the group list preview). Lives in its own file, `models/Group.ts`, split out of `Chat.ts` in Phase 6 for clarity once it was actively built on rather than unused scaffolding. |
| `GroupMember` | Separate collection, not an embedded array on `Group`, because group membership needs independent indexing (`{groupId, userId}` unique, plus `{userId}` for "groups I'm in") and groups can have up to `MAX_GROUP_MEMBERS` (250) — embedding would bloat every group read and risk MongoDB's 16MB document cap. Holds `unreadCount`/`lastReadAt` as **plain fields**, not a `Map` the way `Chat.unreadCounts` works — each row already belongs to exactly one user, so a per-row scalar sidesteps the `.lean()`-vs-hydrated `Map` bugs hit twice while building Phase 5's `Chat.unreadCounts`. Member lists are **not** cursor-paginated (unlike Follow) — the 250-member cap keeps a full-list fetch reasonable, and that's how group member lists are conventionally shown. The 250 cap itself is enforced in `group.service.ts` (`createGroup`/`addGroupMembers`), not as a schema validator — `GroupMember` is a separate collection, not an array field on `Group`, so there's no schema-level array to attach a length rule to. |
| `Message` | One document per message, indexed on `{chatId, createdAt}` (or `{groupId, createdAt}`) for cursor-based pagination. This is why chat history is paginated, not loaded in full (see section 23 of the brief). |
| `MessageReaction` | **Embedded array** on `Message` (`reactions: [{userId, emoji}]`). Bounded in practice (reactions per message stay small) and always rendered alongside the message — embedding avoids an extra query per message. |
| `MessageAttachment` | **Embedded** on `Message` (`attachments: [{url, type, width, height, duration, size}]`). A message has at most a handful of attachments; this is Cloudinary metadata, not the file itself. |
| `Status` | One document per status post. `viewerIds` are **not** embedded (see `StatusView`); reaction/reply counts are denormalized ints on the `Status` doc for fast list rendering. |
| `StatusView` | Separate collection (`{statusId, viewerId, viewedAt}`) — a popular status can accumulate many viewers, and "did X view this" / "list all viewers" are independent queries from "render the status." |
| `StatusReaction` / `StatusReply` | Separate collections for the same reason — independently queried (e.g. "show all replies to this status"), and unbounded. |
| `ChannelVideo` | One document per uploaded video: Cloudinary reference, caption, hashtags, mentions, visibility, counts. |
| `VideoLike` | Separate collection `{videoId, userId}` unique — needed to answer "has this user liked this video" without scanning an embedded array. |
| `VideoComment` | Separate collection, supports threaded replies via `parentCommentId`. |
| `VideoView` | Separate, append-mostly collection for view analytics (`docs 4. VIDEO ANALYTICS` in the UI reference) — kept out of `ChannelVideo` so analytics writes never contend with the video document. |
| `Call` | Call history record: participants, type (voice/video), direction, status, duration. Signaling itself is ephemeral (Supabase Realtime channel), not stored — only the resulting call record is persisted. |
| `Notification` | One doc per notification event, indexed `{userId, createdAt}`, with a `read` boolean. |
| `Session` | Refresh-token/device sessions for the "Devices & Sessions" settings screen — separate from `User` so revoking one device never touches the account document. |
| `Report` | User/content reports for moderation. |

## Key indexes

```
User:            { username: 1 } unique, { phoneNumber: 1 } unique (sparse), { email: 1 } unique
ChannelProfile:  { username: 1 } unique, { userId: 1 } unique
Follow:          { followerId: 1, followingId: 1 } unique, { followingId: 1 },
                 { followerId: 1, createdAt: -1, _id: -1 }, { followingId: 1, createdAt: -1, _id: -1 }
                 (the last two support cursor-paginated followers/following lists — see follow-list.service.ts)
Friendship:      { userAId: 1, userBId: 1 } unique (canonically ordered pair)
Block:           { blockerId: 1, blockedId: 1 } unique
Chat:            { participantIds: 1 }, { participantsKey: 1 } unique,
                 { participantIds: 1, updatedAt: -1, _id: -1 }
GroupMember:     { groupId: 1, userId: 1 } unique, { userId: 1 }
Message:         { chatId: 1, createdAt: -1 }, { groupId: 1, createdAt: -1 },
                 { chatId: 1, createdAt: -1, _id: -1 }, { groupId: 1, createdAt: -1, _id: -1 }
Status:          { authorId: 1, createdAt: -1 }, { expiresAt: 1 } (TTL)
ChannelVideo:    { authorId: 1, createdAt: -1 }, { hashtags: 1 }
Notification:    { userId: 1, createdAt: -1 }, { userId: 1, read: 1 }
```

## Protecting phone numbers

`User.phoneNumber` is stored, but the Mongoose schema marks it
`select: false` — it is **never** returned by default queries. The only
paths that read it are:
1. The phone-number-search API (server-side lookup only — the response
   never echoes the raw number back except to confirm a match was found).
2. The authenticated owner viewing their own profile.

No client-side code or public API response ever includes another user's
raw phone number — the direct-chat flow works by resolving phone → userId
server-side and returning the user's public profile fields only.
