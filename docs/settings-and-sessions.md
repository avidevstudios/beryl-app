# Settings, sessions, blocking and privacy — handoff (Phase 14)

Settings lives at `/settings` (gear in the top nav) with six sections: Profile, Privacy, Blocked
users, Devices, Notifications and Appearance. Every endpoint below acts only on the signed-in user:
it takes the user id from the session and nothing else, so nobody can read or change another
person's settings or sessions. Bodies are validated with zod (`validators/profile.ts`,
`validators/media.ts`; unknown keys are rejected).

**Rate limits:** every settings change (profile, privacy, photos, notification switches, block,
unblock) shares `SETTINGS_RATE_LIMIT` (30 per 10 min, key `settings:{userId}`,
`consumeSettingsRateLimit` in `server/services/settings.service.ts`). Revoking sessions has its own
`SESSION_REVOKE_RATE_LIMIT` (20 per 10 min).

## Sessions and revocation

**Signing in.** `issueSession` (`server/services/auth.service.ts`) creates a `Session` row and
returns a signed JWT (30 days) that carries only `userId` + `sessionId`; it's set as the httpOnly
`beryl_session` cookie. The token itself is never stored. From the user agent, read once by
`parseUserAgent` (`lib/user-agent.ts`, no dependency), the row records `browser`, `os`,
`deviceType` and a `deviceName` label like "Chrome on Windows".

**Every request.** `getCurrentSession` (`server/lib/session.ts`) verifies the JWT, then does one
indexed `_id` lookup of the `Session` row. The request is refused if the row is missing or revoked,
or if it belongs to a different user than the token claims. `getCurrentUserId` wraps it, and every
API route and the page guards (`app/(app)/layout.tsx`, `app/(onboarding)/layout.tsx`,
`app/page.tsx`, `app/join/[token]/page.tsx`) use it, so a revoked session gets a 401 on its next API
call and is redirected to `/login` by the page guards. `lastActiveAt` is written only when it's older
than `LAST_ACTIVE_WRITE_INTERVAL_MS` (5 min), fire-and-forget, so most requests are a single read.

**Realtime.** `POST /api/realtime/token` also goes through `getCurrentUserId`, so a revoked session
can't get or refresh a token. A token issued *before* the revocation keeps working until it expires
(`TOKEN_TTL_SECONDS`, 5 min). Closing that window is on the Phase 16 list.

**Revoked tabs.** `usePresenceHeartbeat` pings every 45 s. On a 401 it sends the tab to `/login`, so
a device that was logged out elsewhere leaves the app within one heartbeat.

**Devices screen.** `server/services/session.service.ts`:

- `listSessions(userId, currentSessionId)` lists live sessions only (not revoked, younger than
  `SESSION_LIFETIME_MS`, which matches the JWT's 30 days). The current one comes first and is marked
  `current`; the rest are sorted by last activity.
- `revokeSession(userId, currentSessionId, sessionId)` logs out one *other* device. Revoking the
  current session returns `current_session` (use Log out for that). Someone else's session id
  returns `not_found`, because the update filters on `userId`.
- `revokeOtherSessions(userId, currentSessionId)` is "Log out all other devices".
- `revokeCurrentSession(userId, sessionId)` is used by `POST /api/auth/logout`, which also clears
  the cookie. A replayed old cookie is then refused.

Routes: `GET /api/settings/sessions`, `DELETE /api/settings/sessions/{sessionId}`,
`POST /api/settings/sessions/revoke-others`.

**Sessions from before Phase 14** have no `browser`/`os`/`deviceType`. They keep working unchanged
(the request check never needed those fields), and the list reads them from the stored `userAgent`,
or failing that from the old `deviceName`, which held the first 80 characters of the user agent.
Nobody was signed out by the upgrade.

## Blocking

`server/services/block.service.ts`: `blockUser`, `unblockUser`, `listBlockedUsers`.
Routes: `POST/DELETE /api/users/{targetUserId}/block`, `GET /api/settings/blocked`.

A block is only the `Block` row (`blockerId`, `blockedId`, unique). Nothing else is deleted: follows,
friendships, chats and notifications stay. Every read path already checks blocks in both directions,
so the row alone takes effect everywhere:

- **Messages, calls, status replies:** `resolveCanMessage` / `canMessage` / `canCall`.
- **Status:** `resolveCanViewStatus` / `canViewStatus`, and the status feed.
- **Profiles and channels:** `canViewProfile`, behind `getPersonalProfileView` and
  `getChannelProfileView`. Channel video lists check blocks too.
- **Presence:** `resolveCanSeePresence`.
- **Notifications:** `createNotifications` creates nothing across a block; `visibleFilter` hides
  older rows from someone blocked later.

Unblocking deletes only *your* row (`{ blockerId: you }`); a block the other person placed on you
stays. You can't block yourself or an unknown id. Blocking twice is one row. In the UI, Block is on
someone's personal profile (with a confirm step). Since blocking hides their profile from you as
well, you then land on Settings → Blocked users, which is where Unblock lives.

## Privacy settings

Stored on `User.privacy`. Only settings the server enforces are offered (`PrivacySettingsForm`) and
accepted by `PATCH /api/profile` (`updatePersonalProfileSchema`). Defaults are unchanged from before
Phase 14.

| Setting | Values (default first) | Enforced in |
|---|---|---|
| Who can message and call me (`whoCanMessage`) | `friends`, `contacts` (friends + people you already have a chat with), `everyone` | `resolveCanMessage` / `canMessage` / `canCall` — message send, chat creation, uploads into a chat, calls, status replies, the profile's Message button |
| Who can see when I'm online and last seen (`whoCanSeeLastSeen`) | `everyone`, `nobody` (`contacts` is still accepted) | `resolveCanSeePresence` — profile, chat list, chat header. Presence is never shown to strangers, so `everyone` and `contacts` both mean friends and chat partners; `nobody` hides it from everyone |
| Default audience for my status (`whoCanSeeStatus`) | `friends`, `everyone` (= followers) | `defaultAudienceFor` in `createStatus`, when no audience is picked. Older stored values `contacts` / `custom` mean friends |
| Who can find me by phone (`findByPhone`) | `everyone`, `contacts`, `nobody` | `canDiscoverByPhone` in `POST /api/search/phone`, which answers "not found" either way so the setting can't confirm an account |

**Left out:** `findByUsername` is still in the schema but was never enforced. Username search is an
exact lookup of a channel profile, which is public by design and reachable from the channel page
anyway, so a "nobody" setting couldn't hide anyone. It's neither shown nor accepted any more.

Blocks override every one of these.

## Profile and photos

`PATCH /api/profile` (name, bio, privacy) and `PATCH /api/channel` (display name, bio). Photos can't
be set by URL any more. They only go through the signed direct-upload flow, like a group photo:

1. `POST /api/uploads/sign` with purpose `profile_photo` or `channel_photo` and `targetId` set to
   your own id (`authorizeUploadContext`; `channel_photo` needs a channel). Images only, at most
   `PROFILE_PHOTO_MAX_BYTES` (5 MB).
2. The browser uploads straight to Cloudinary, into `beryl/users/{id}/photo` or
   `beryl/channels/{id}/photo` (`uploadFolderFor`).
3. `PUT /api/profile/photo` or `PUT /api/channel/photo` with the asset reference.
   `setProfilePhoto` / `setChannelPhoto` (`server/services/profile-photo.service.ts`) call
   `verifyUploadedAsset`. An asset from any other folder (another user, another purpose, a group)
   is rejected as `invalid_context` before any lookup; size, type and dimensions are checked against
   what Cloudinary reports.

`DELETE` on the same routes removes the photo. Replacing or removing deletes the old file, but only
when `ownPhotoPublicId` finds it inside your own photo folder for that purpose.

## Notification preferences

Per-type switches (`follows`, `groups`, `reactions`, `calls`, `channel`) on `User.notificationPrefs`,
filtered in `createNotifications`. A missing switch means on. Details, including the type-to-switch
table, are in `docs/notifications.md` → *Preferences*. The desktop-notification opt-in (per browser)
is in the same Settings section.

## Appearance

System / Light / Dark, stored per browser in localStorage (`beryl-theme`) by `ThemeProvider`
(`components/theme-provider.tsx`). The inline script in `app/layout.tsx` applies it before first
paint. The nav's light/dark toggle still works and writes the same key.

## Tests

- `tests/session.service.test.ts` — recording sessions (no token stored), the request check,
  throttled `lastActiveAt`, pre-Phase-14 sessions, list/revoke/revoke-others, revoked sessions
  refused on API routes and the realtime token route, logout, and that you can't touch another
  user's session.
- `tests/block.service.test.ts` — block effects in both directions and unblock restoring them.
- `tests/settings-privacy.service.test.ts` — each privacy setting enforced, defaults unchanged, what
  the PATCH accepts.
- `tests/settings-profile.service.test.ts` — photo signing and verification, including wrong folders.
- `tests/notification-prefs.service.test.ts` — every notification type on and off.
- `tests/components/settings.test.tsx` — the settings forms, the Block button, and a revoked tab
  being sent to `/login`.
