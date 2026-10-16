# Beryl

Private/group messaging, phone- and username-based discovery,
status updates, TikTok-style channels, and voice/video calls — a
professional, free-tier-first foundation.

> **Calling:** 1:1 voice/video calls (Phase 12b) and group calls of up to 4 people (Phase 12c) are
> built (WebRTC, see `docs/calling.md`). See `docs/ROADMAP.md` for current status — the phase notes below are a
> historical record from Phase 6.

## Status: Phase 6 (Group chat + group permissions) built on the approved foundation

Phases 0–5 (foundation, auth, profiles, search/follow UI, followers/
following lists, private chat + realtime messaging) were verified and
approved.

## What's implemented (real code, not stubs)

**Phases 0–5 (approved):** database layer, `relationship.service.ts`,
auth/OTP/onboarding, personal + channel profiles, search UI,
follow/followers/following, private chat + realtime messaging.

**Phase 6 — group chat + group permissions (new):**
- `models/Group.ts` — `Group`/`GroupMember` split out of `Chat.ts` (zero-risk refactor: nothing imported them yet). Added `GroupMember.unreadCount`/`lastReadAt` as **plain fields**, not a `Map` — a lesson directly applied from Phase 5's two `Chat.unreadCounts` Map-vs-`.lean()` bugs. Added `MAX_GROUP_MEMBERS = 250`, enforced in the service layer (`GroupMember` is a separate collection, not an array — there's no schema path to attach a length validator to).
- `types/group.ts` — a **separate** `GroupDenialReason`/`GroupPermissionResult` type, not a reuse of `relationship.service.ts`'s `DenialReason`. **I caught myself mid-build reusing `"not_friends"` to mean "insufficient group role"** — semantically wrong, exactly the cross-domain conflation the plan said to avoid — and fixed it before writing anything on top of it.
- `server/services/group-permission.service.ts` — the single source of truth for group authorization: `getGroupMembership`/`getGroupMembershipsForUsers` (batch, same N+1-avoidance rationale as `relationship.service.ts`'s `getRelationshipStates`), `canSendGroupMessage`, `canChangeGroupInfo`, `canAddGroupMembers`, `canRemoveGroupMember` (admin removes member; only the creator removes another admin), `canPromoteOrDemoteMember`, `canDeleteGroup` (creator only).
- `server/services/group.service.ts` — `createGroup` (block-checks initial members via `getRelationshipStates`, same rule as adding members later), `getGroupIfMember`, `getGroupInfo` (includes a computed `canSendMessages`), `updateGroupInfo`, `addGroupMembers`, `removeGroupMember`, `leaveGroup` (self-removal, always allowed — deletes an orphaned last-member group, auto-promotes the longest-standing member if the sole admin leaves), `promoteToAdmin`/`demoteAdmin`, `deleteGroup` (hard cascade: Group + GroupMember + Messages), `getGroupMembersList` (full, not paginated), `getUserGroupList` (cursor-paginated by `updatedAt`).
- `server/services/group-message.service.ts` — `sendGroupMessage`/`getGroupMessages`/`markGroupMessagesRead`/`publishGroupTyping`, sharing the pure DTO-conversion logic with `message.service.ts` via a new `server/lib/message-view.ts` extraction (Phase 5's `message.service.ts` was refactored to use it too — its external behavior and all 11 existing tests are unchanged).
- 10 routes under `/api/groups/...` (create/list, get/update/delete, leave, members list/add, remove/promote/demote member, messages send/fetch, read, typing).
- Hooks: `use-groups`, `use-group-mutations`, `use-group-messages`, `use-group-realtime`.
- Components: `GroupList`/`GroupListItem`, `GroupChatWindow`, `CreateGroupForm`, `MemberPicker` (sources candidates from Phase 4's friends list — exactly the dependency flagged in the Phase 4 plan), `GroupInfoPanel`, `GroupMemberListItem`.
- Pages: `/groups`, `/groups/new`, `/groups/[groupId]`, `/groups/[groupId]/info`. Nav gets a Groups link (additive only — Chats/Search unchanged).
- `MessageBubble` gained an optional `senderName` prop (group chat only, never rendered on your own bubble or when omitted) — Phase 5's 6 existing tests never pass it, so their rendering is provably unaffected; 3 new tests cover the new behavior directly.

## Two real bugs caught and fixed before they shipped, not after

1. **Dead-code permission check.** `demoteAdmin` originally tried to refuse "demoting the last admin" — but `canPromoteOrDemoteMember` already requires the *actor* to be an admin and denies self-action, so with only one admin, the only person who could ever reach that check is the admin acting on themselves, which is already blocked first. The check was unreachable — worse than useless, since it looked like protection that wasn't real. Removed, with the actual guarantee (an admin leaving auto-promotes someone) staying in `leaveGroup`, where it's genuinely reachable.
2. **Wrong typing-endpoint reuse.** `MessageComposer`/`useTypingIndicator` hardcoded `/api/chats/{id}/typing` internally. Passing a `groupId` into that unchanged would have silently broadcast group typing to the *chat* typing route. Fixed by generalizing `useTypingIndicator` to take a full endpoint URL, with `MessageComposer` defaulting to the exact original chat URL (Phase 5's existing test is unaffected) and a new `typingEndpoint` override for group chat — with a dedicated test proving the override actually routes correctly, not just that it doesn't crash.

## What's intentionally deferred (per the approved plan)

- **Message actions** (edit/delete/react/reply/reply-privately) for group messages — Phase 5.5, extended to groups at that time rather than duplicated now.
- **Media in group messages** — Phase 7 (Cloudinary), same dependency as private-chat media.
- **Voice/video calls** — 1:1 calls built in Phase 12b, group calls in Phase 12c (`docs/calling.md`).
- **Join requests/approval flow** — `approveNewMembers` is stored on the schema but there's no invite-link/discovery mechanism yet for a "pending request" state to attach to.
- **Group avatar upload** — same Cloudinary dependency as everything else image-related.
- **The unified Chats+Groups list proposal** from the Phase 6 plan — I didn't wire this up. The plan flagged it explicitly for sign-off and "continue" didn't confirm each flagged item individually, so I kept Chats (Phase 5, approved) and Groups (this phase) as fully parallel, separate lists rather than risk silently changing already-approved `/chat` behavior. `useGroups`/`useChats` both exist and are shaped the same way — merging them client-side into one list is a small, low-risk follow-up whenever you want it.

## A repeated, deliberate test-strategy note (same as Phase 5)

No dedicated HTTP-level route tests this phase either, for the same
reason as Phase 5: every group route is a thin wrapper around a service
function that's already tested for the same ownership/permission
boundary, and building a real route-handler test harness (`next/headers`
cookie mocking) remains outside this project's existing test
infrastructure. Flag if you want that harness built now — it would
benefit both Phase 5 and Phase 6's routes at once.

## Verify this before Phase 6.5, Phase 7, or wherever you want to go next

```bash
npm install
npm run typecheck
npm run test
```

**Expected:** typecheck clean, test run now reports **186 tests
passing** (115 from Phases 0–5 + 19 group-permission + 28 group.service
+ 11 group-message.service + 3 GroupList + 6 GroupMemberListItem + 3
new MessageBubble senderName + 1 new MessageComposer typingEndpoint).

**If something fails:** paste the exact terminal output and I'll fix it
before continuing.

## Testing on your phone

Camera, microphone and calls need HTTPS, so a phone can't use `http://<your-pc>:3000`. Run:

```bash
npm run dev:phone
```

It starts the dev server and a temporary HTTPS link (a Cloudflare quick tunnel, no account needed), then prints the link to open on your phone. Stop `npm run dev` first: both use port 3000.

- The link is different every time you run the command.
- It only works while the command is running. Ctrl+C closes it.
- Don't share it. Anyone with the link reaches your dev server and your dev database.
- Sign in on the phone with the usual email code. Without Resend configured, the code is printed in this terminal.
- This is for development only. Production settings don't change.

## Project structure so far

```
/app
  /(app)             chat(+[chatId],new), groups(+[groupId],new,[groupId]/info), search, channel/[username], u/[userId](+followers/following)
  /(auth)            login (OTP + onboarding)
  /api               auth, channel, chats(+messages,read,typing), groups(+members,leave,messages,read,typing), profile, search, users
  layout.tsx, page.tsx, providers.tsx
/components
  /chat              chat-list, chat-list-item, chat-window, message-bubble, message-composer, typing-indicator (shared with groups)
  /group             group-list, group-list-item, group-chat-window, create-group-form, member-picker, group-info-panel, group-member-list-item
  /follow, /nav, /profile, /search, /ui
  theme-provider.tsx, theme-toggle.tsx
/docs              architecture.md, database.md, authentication.md
/hooks             typed TanStack Query hooks around the API, realtime
/lib               mongodb.ts, api-client.ts, search-query.ts, supabase-client.ts, utils.ts
/models            Mongoose schemas — 20 collections + OtpCode, RateLimit; Group/GroupMember now in their own file
/server/lib        session, rate-limit, api-response, cursor-pagination, message-view
/server/services   relationship, follow-list, chat, message, group, group-permission, group-message services; auth/otp/profile/email/realtime providers
/tests             service tests (node) + component tests (jsdom)
/types             shared TS types (relationship.ts, group.ts, api.ts)
/validators        Zod schemas
```
