# Notifications — handoff (Phase 11)

How in-app notifications work, what triggers them, and what to watch out for. Code:
`server/services/notification.service.ts` (all server logic), `models/Misc.ts` (`Notification`),
`lib/notifications.ts` + `components/realtime/user-realtime.tsx` (client).

## Creating a notification

Everything goes through `createNotifications(recipientIds, input)`; `createNotification(input)` is the
single-recipient wrapper. One call:

1. Skips the actor themselves and anyone with a block in either direction (one batched
   `getRelationshipStates` lookup).
2. Phase 14: skips anyone who switched this type off in Settings → Notifications (one batched
   `User` query on `notificationPrefs.<switch>: false`) — no row, no push. See *Preferences*.
3. Checks a per-actor cooldown for each recipient (see *Rules*).
4. Upserts every row in one `bulkWrite`, keyed by `dedupeKey` (one row per source). A duplicate-key
   race between concurrent requests is retried once and lands in the same row.
5. Pushes the rows that are fresh in this cooldown window as `notification:new`, in one batched
   broadcast.

These functions **never throw**: any failure is logged (`[notifications] … failed — the action itself
succeeded.`) and the action that triggered it still succeeds. The same holds for every `remove*`
helper.

**Model** — `Notification` in `models/Misc.ts`: `userId` (recipient), `actorId`, `type`,
`entityId`/`entityType` (the message, for reactions), `groupId`, `chatId`, `emoji`, `dedupeKey`,
`read`, `createdAt`.
**Indexes** — `{userId, createdAt}`, `{userId, read}`, unique partial `{dedupeKey}`,
`{type, entityId}`.
**Types in use** — `follow`, `friendship`, `group_added`, `group_admin`, `message_reaction`, and (Phase 12)
`group_join_request`, `group_join_approved`, (Phase 12b) `missed_call`, (Phase 12c) `missed_group_call`, and (Phase 13b) `video_like`, `video_comment`. Older
enum values (`message`, `call`, …) are unused and filtered out of every read.

**One row per source (`dedupeKey`)**

| Source | Key |
|---|---|
| follow / follow back | `follow:{recipient}:{actor}` (shared, so follow → friendship updates the row) |
| added to a group / made admin | `group_added:{recipient}:{group}`, `group_admin:{recipient}:{group}` |
| reaction | `reaction:{recipient}:{actor}:{message}` (a changed emoji updates the row) |
| join request (to each admin) | `join_request:{admin}:{group}:{requester}` |
| join approved | `join_approved:{requester}:{group}` |
| missed call | `missed_call:{callee}:{caller}` (one row per caller; repeated missed calls update it, quietly inside the cooldown) |
| missed group call | `missed_group_call:{member}:{group}` (one row per group) |
| video like / comment | `video_like:{owner}:{video}:{actor}`, `video_comment:{owner}:{video}:{actor}` (one row per person per video) |

## Triggers

| Event | Creates | Where |
|---|---|---|
| Someone follows you | `follow` | follow route `POST` (`app/api/users/[targetUserId]/follow/route.ts`) |
| Someone follows you back | `friendship` | same route, when the follow makes it mutual |
| You're added to a group | `group_added` | `createGroup`, `addGroupMembers` (`group.service.ts`) |
| You're made admin | `group_admin` | `promoteToAdmin` |
| Someone reacts to your message | `message_reaction` | `toggleReaction` (`message-actions.service.ts`) |
| Someone asks to join a group you admin (link, or a non-admin's add, with approvals on) | `group_join_request` (actor = the requester) | `joinGroupByLink`, `requestApprovalForMembers` (`group-invite.service.ts`) |
| You missed a call (no answer within 40 s, the caller hung up while ringing, or you were on another call) | `missed_call` (actor = the caller; links to `/calls`) | `call.service.ts` when a call ends as missed / cancelled / busy |
| You were rung for a group call (groups of 8 or fewer) and never joined or declined it | `missed_group_call` (actor = who started it; links to `/calls`) | `group-call.service.ts` when the call ends |
| Someone liked / commented on your channel video | `video_like` / `video_comment` (links to `/channels/v/{video}`) | `setVideoLike`, `addVideoComment` (`channel-video.service.ts`) |
| Your request to join was approved | `group_join_approved` (actor = the admin); a non-admin's add that was approved sends `group_added` from that member instead | `approveJoinRequest` |

Ordinary messages **never** create a notification — they reach the user as `inbox:update` on the same
topic (unified list + optional browser notification).

**Cleanup when the source goes away**

| Event | Removes | Where |
|---|---|---|
| Reaction removed | that reaction's row | `toggleReaction` → `removeReactionNotification` |
| Message deleted for everyone | its reaction rows | `deleteMessageForEveryone` → `removeNotificationsForMessage` |
| Unfollow | the unfollower's follow/friendship row to that person | follow route `DELETE` → `removeFollowNotifications` |
| Removed from / leaving a group | that member's `group_added` + `group_admin` | `removeGroupMember`, `leaveGroup` → `removeGroupNotifications` |
| Demoted | that member's `group_admin` | `demoteAdmin` → `removeGroupNotifications` |
| Like removed / someone's last comment on a video deleted / video deleted | that `video_like` / `video_comment` row / all of the video's rows | `removeVideoNotification`, `removeNotificationsForVideo` |
| Group deleted (or last member leaves) | every row for the group, reactions included | `deleteGroup`, `leaveGroup` → `removeNotificationsForGroup` |
| Join request approved, declined (silently), cancelled, or the person added directly | every admin's `group_join_request` for that requester | `approveJoinRequest`, `declineJoinRequest`, `cancelJoinRequest`, `clearJoinRequests` → `removeJoinRequestNotifications` |
| Removed from / leaving a group, or demoted | also that user's join-request rows (and `group_join_approved` on removal/leave) | `removeGroupNotifications` |

## Delivery

- Topic: the private per-user channel `user:{userId}` (`server/services/realtime/user-topic.service.ts`,
  `userTopic`). `canJoinTopic` in `realtime-token.service.ts` grants it only to that user; the token's
  `beryl_topics` claim plus the RLS policy in `supabase/realtime-policies.sql` enforce it.
- Events on it: `notification:new` (the notification view plus `muted`), `inbox:update`,
  `inbox:typing`. The client joins it once for the app in `UserRealtime` (mounted in
  `app/(app)/layout.tsx`) and invalidates the notification queries on `notification:new`.
- Publishing is best-effort (`realtimeProvider`): a failure is logged and swallowed, MongoDB is the
  record. The client also refetches every 2 minutes (`hooks/use-notifications.ts`).
- With Supabase unconfigured outside production, events go to the dev console provider (and are
  captured in memory for tests). In production, missing keys mean every publish fails and is logged —
  live updates silently stop.

## Read state

| Endpoint | Service | Limit |
|---|---|---|
| `GET /api/notifications?cursor&limit` | `listNotifications` (cursor-paginated, max 50, includes `unreadCount`) | — |
| `GET /api/notifications/unread-count` | `getUnreadNotificationCount` | — |
| `POST /api/notifications/{id}/read` | `markNotificationRead` (someone else's id → 404) | 120 / min |
| `POST /api/notifications/read-all` | `markAllNotificationsRead` | 20 / min |

## Rules

- **Self** — never notified about your own action.
- **Blocks** — nothing is created across a block in either direction. Rows from someone blocked later
  are hidden from the list, the count and mark-read (`visibleFilter`) but not deleted, so they return
  after an unblock.
- **Mute** — muting never stops a notification. It only sets `muted: true` on reaction pushes from a
  muted chat (`Chat.mutedBy`) or group (`GroupMember.mutedUntil`), which suppresses the browser popup.
- **Cooldown (anti-spam)** — `NOTIFICATION_COOLDOWN_SECONDS` (10 min) per actor + `dedupeKey`, via
  the shared rate limiter (`notify:{actor}:{dedupeKey}`, limit 1). Only the first notification in the
  window is unread and pushed live. Repeats inside it (reaction off/on, unfollow/follow, remove/re-add)
  still update or re-create the row so the list stays accurate, but quietly: it keeps its read state
  (a re-created row comes back read), no push, no popup. Different actors and different messages
  notify independently. The limiter uses fixed windows, so a toggle straddling a window boundary can
  push twice.

## Preferences (Phase 14)

Per-type switches in Settings → Notifications, stored on `User.notificationPrefs`; the map from type
to switch is `NOTIFICATION_PREF_FOR_TYPE` in `lib/notification-prefs.ts`:

| Switch | Types |
|---|---|
| `follows` | `follow`, `friendship` |
| `groups` | `group_added`, `group_admin`, `group_join_request`, `group_join_approved` |
| `reactions` | `message_reaction` |
| `calls` | `missed_call`, `missed_group_call` (incoming calls still ring) |
| `channel` | `video_like`, `video_comment` |

A missing switch means on, so every existing user keeps every notification. A switched-off type is
filtered in `createNotifications` before anything is written — no row, no push, no popup. Rows created
before it was switched off stay. `GET/PATCH /api/settings/notifications` (`getNotificationPrefs`,
`updateNotificationPrefs`, rate-limited with the other settings changes).

## Browser notifications (client only)

`lib/notifications.ts`. Off until the user opts in per browser (localStorage); permission is only
requested from a click (the toggle in Settings → Notifications — moved there from `/notifications`
in Phase 14 — or the one-time prompt). A popup shows only
when the tab is hidden, the user opted in, permission is granted, and it isn't muted or their own
(`shouldShowDesktopNotification`). Clicking focuses the tab and opens the target.
**There is no Web Push and no service worker** — nothing arrives with no Beryl tab open, and Android
Chrome shows nothing (Phase 16).

## Watch out for

- **No retention** — no TTL index or cleanup job; the collection grows forever (Phase 16).
- **`removeNotificationsForGroup`** deletes by `{groupId}`, which no index covers (Phase 16).
- **Not cleaned up yet:** a member's reaction notifications in a group they left; the reverse
  "you're now friends" row after an unfollow; rows from deleted accounts (actor shows as "Someone").
  An admin auto-promoted by `leaveGroup` gets no `group_admin` notification.
- **Rows without `dedupeKey`** (written before it existed) are never matched by upserts. The dev DB was
  cleared; any other database with older Phase 11 rows should be cleared too.
- **Realtime tokens** live 5 minutes and refresh 60 s before expiry (token requests: 60 / 10 min). A
  failed refresh drops the socket; events are missed until the 2-minute refetch.
- **Setup:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  and `SUPABASE_REALTIME_JWT_PRIVATE_KEY` (preferred) or `SUPABASE_JWT_SECRET`; the RLS SQL must be run.
  See `docs/realtime-setup.md`.

## Tests

- `tests/notification.service.test.ts` — every type, blocks, mark read / all read, rate limits.
- `tests/notification-fixes.test.ts` — failures never break the action (every trigger), publish
  failure, cooldown, concurrent duplicates, indexes, every cleanup path, batched fan-out, `muted` flag.
- `tests/realtime-token.service.test.ts` — `user:{id}` granted only to its owner.
- `tests/components/notifications.test.tsx` — wording, the popup rule, the bell, the opt-in toggle.
- `tests/notification-prefs.service.test.ts` — every type on and off (row and push), fan-out, the route.

Gaps: no tests for `UserRealtime` (`components/realtime/user-realtime.tsx`) or pagination cursors.
