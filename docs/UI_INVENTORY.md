# Beryl — UI inventory (for the redesign)

What the code shows today (Next.js App Router, `app/` + `components/`). Nothing here is a proposal. Where a screen is reached through a route, the route is given; overlays that have no route are listed with the screen that opens them.

Roles that exist in the code: **signed out**, **signed in**. There is no app-wide admin role or admin screen. Within features there are per-object roles: **group member / group admin / group creator**, **channel owner** (your own videos), and **status author** (your own statuses).

---

## A. GLOBAL ELEMENTS

### A1. Top navigation bar — `components/nav/top-nav.tsx`
- Shown on every signed-in page under `app/(app)/` (not on login, onboarding, join-invite or error pages).
- Sticky, 56 px high (`h-14`), surface background, bottom border.
- Left: "Beryl" wordmark (text, primary colour) → `/chat`.
- Right, icon-only links in this order: Chats (`/chat`), Groups (`/chat?tab=groups`), Status (`/status`, with a small primary dot when there are unseen statuses), Channels (`/channels`), Calls (`/calls`), Search (`/search`), Notification bell (A2), Settings (`/settings`), Theme toggle (A5), your avatar (→ your own profile `/u/{id}`), Log out button.
- No active-tab highlight; no labels (aria-labels only).
- Live: the Status dot follows the unseen-status count (refetched every 60 s); the avatar follows the current user.
- Mobile: the icon row scrolls sideways (`overflow-x-auto`) instead of wrapping. There is no bottom tab bar.
- Log out: no confirmation; full page reload to `/login`.

### A2. Notification bell + dropdown panel — `components/notifications/notification-bell.tsx`
- Bell icon with a red count badge (caps at "99+").
- Click opens a panel: title "Notifications", "Mark all read" (only when unread > 0), an optional desktop-notifications nudge (A4), the latest 8 notifications (`NotificationItem`, compact), and "View all notifications" → `/notifications`.
- States: loading spinner; empty "No notifications yet".
- Closes on outside click or Escape (focus returns to the bell).
- Live: badge and list update on the realtime `notification:new` event; fallback refetch every 2 min.
- Mobile: below the `sm` breakpoint the panel is fixed, full width with 16 px side margins, just under the nav. From `sm` up it is a 320 px dropdown anchored right.

### A3. Incoming / active call overlay — `components/calls/call-manager.tsx` + `call-screen.tsx` + `group-call-grid.tsx`
- Mounted once in the signed-in layout, so a call rings on any signed-in page and in every open tab.
- Full-screen modal (`z-50`), very dark background (`slate-950`), white text, focus-trapped.
- Phases and what each shows:
  - **Outgoing**: label "voice call"/"video call", avatar (xl), name, "Calling…" then "Ringing…". Buttons: Mute, (Camera on/off for video), End.
  - **Incoming**: "Incoming voice call"/"Incoming video call" (group: "{name} started a group {type} call"). Buttons: Decline (red), Accept (green).
  - **Connecting**: "Connecting…" (group: "Joining…").
  - **Active 1:1 voice**: avatar, name, running timer (m:ss / h:mm:ss); "Reconnecting…" when the connection drops.
  - **Active 1:1 video**: remote video fills the screen; your own camera as a picture-in-picture tile top-right (112×160 px, 144×192 from `sm`); title moves to the top-left.
  - **Active group call**: grid of tiles (you + up to 3 others; 1 column when alone, 2 columns otherwise). Each tile: video or avatar, name label ("You" for yourself), muted / camera-off icons, connection status ("Connecting…", "Reconnecting…", "Connection lost"). Status line "Waiting for others… · 0:12" or "3 in call · 4:05". End button reads "Leave".
  - **Ended**: end label ("Call ended", "Call declined", "Call cancelled", "No answer", "Missed call", "Busy: they're on another call", "Call failed") and a Close button. Escape closes only this ended screen; it never ends a live call.
- Inline messages inside the overlay: a grey **notice** pill (e.g. "No camera found. Continuing with audio only.", "Your camera is in use by another app or tab. Continuing with audio only.") and a red **error** pill (e.g. microphone permission denied, "This browser can't make calls…", "Couldn't start the call.", "The connection was lost.").
- Round buttons: 56 px circles with a small label underneath; tones neutral (white/15), active (white), danger (red-600), accept (green-600).
- Also fires a **desktop notification** for an incoming call when the tab is hidden and desktop notifications are on.
- Security-sensitive: yes (camera/microphone access; who may call is checked on the server).

### A4. Desktop (browser) notifications — `lib/notifications.ts`, `components/notifications/desktop-notifications-toggle.tsx`
- Not a UI surface inside the page: native OS/browser notifications for new messages, new notifications and incoming calls, only when the tab is hidden, the user opted in, permission is granted, and the conversation isn't muted. Clicking one focuses the tab and opens the related page.
- **One-time nudge** inside the bell panel: "Get notified about new messages while Beryl is in the background?" with "Turn on" / "Not now". The browser permission prompt is only ever triggered by a click.
- **Toggle switch** on Settings → Notifications (see B-Settings).

### A5. Theme switch
- **Nav toggle** (`components/theme-toggle.tsx`): sun/moon icon button; flips between light and dark.
- **Settings → Appearance**: System / Light / Dark radio list.
- Stored in `localStorage` (`beryl-theme`), this browser only. An inline script in `app/layout.tsx` applies the `dark` class before first paint (no flash).

### A6. Background, invisible pieces (signed-in layout)
- `PresenceHeartbeat`: sends a heartbeat every 45 s (drives "Online" / "Last seen").
- `UserRealtime`: joins the user's private realtime topic; refreshes the chats list, "typing…" in the list, delivery ticks, notifications, and forwards call events to the call overlay.

### A7. Toasts
- **There is no toast/snackbar component.** Feedback is inline instead: red `role="alert"` text under forms, dismissible red banners (chat window, group info), small `role="status"` notices (status viewer, video player, "Saved" text in settings).

### A8. Shared page-level states
- **Route loading** (`app/(app)/loading.tsx`): centred spinner under the nav.
- **Error page** (`app/error.tsx`): "Something went wrong" / "This page couldn't load…" with "Try again" and "Go to Beryl".
- **Global error** (`app/global-error.tsx`): same message when the root layout itself fails, with "Try again".
- **404** (`app/not-found.tsx`): "404 · Page not found" with "Go to Beryl".
- **Root** `/`: no UI; redirects to `/chat` (signed in) or `/login` (signed out).

### A9. Modal / overlay layers in use
- `Dialog` (generic modal, see D) — Forward, Message info.
- Full-screen overlays (all `fixed inset-0 z-50`, dark): Call screen, Status viewer, Video player.
- Popovers: notification panel, message action menu, reaction "who reacted" list.

---

## B. SCREENS

### Area 1 — Sign in & onboarding

#### B1. Sign in / Sign up — `/login`
- **Who**: signed out (a signed-in user can still open it; no redirect). Accepts `?next=` to return to a page after sign-in (used by invite links).
- **Shows**: "Beryl" title, tagline "Connect, share, and stay closer." and a three-step form on one page:
  1. **Email**: email field → "Send code".
  2. **Code**: "Enter the 6-digit code sent to {email}", numeric 6-digit field (wide letter spacing) → "Verify"; link "Use a different email".
  3. **Profile** (new users only): "Almost there. Set up your profile.", "Your name", "Username" (lowercased as you type, live availability check with ✓ / ✗ icon and error text) → "Finish".
- **Actions**: request code, verify code, go back to email, complete profile.
- **States**: button spinners while pending; inline red errors (server message or "Couldn't send the code. Try again." / "Verification failed." / "Couldn't create your account."); username taken error; Verify disabled until 6 digits.
- **Dialogs**: none.
- **Live**: username availability (debounced 350 ms).
- **Mobile**: single narrow centred column (max 384 px); same on all sizes.
- **Security-sensitive**: yes — authentication (email one-time code), session creation, account creation.

#### B2. Onboarding — `/onboarding`
- **Who**: signed in (redirects to `/login` otherwise). No top nav.
- **Shows**: one centred card at a time, auto-skipping steps already done:
  - **Step 1 of 2 · Optional — "Verify your number"**: phone verification form (B-component D: PhoneVerificationForm) → number with country code → "Send code" → "We sent a 6-digit code to {masked number}" → "Verify"; "Change number", "Resend code", "Skip for now".
  - **Step 2 of 2 · Optional — "Set up your channel profile"**: avatar preview, Display name, Channel username, Bio (optional) → "Finish"; "Skip for now".
  - **Done — "You're all set"**: check icon, "Start chatting" (→ `?next` target or `/chat`).
- **States**: full-screen spinner while loading the user; inline errors; button spinners.
- **Mobile**: same single column.
- **Security-sensitive**: yes — phone number verification (SMS code), makes the user discoverable by phone/username.

#### B3. Join group from invite link — `/join/{token}`
- **Who**: signed in; signed-out visitors are sent to `/login?next=/join/{token}` and come back. No top nav.
- **Shows**: card with "Group invite", group avatar (xl), group name, member count. Only what the server's preview returns.
- **Actions / states by viewer status**:
  - Not a member: "Join group" — or, when the group approves members, the note "An admin approves new members." and "Request to join".
  - Pending: "Request sent", "An admin will review it…", "Cancel request".
  - Already a member: "Open group".
- **Other states**: loading spinner; invalid/expired link → "Can't open this invite" + server message + "Go to your chats" link; inline red error on join/cancel failure.
- **Mobile**: narrow centred card.
- **Security-sensitive**: yes — invite tokens grant group access; the link is a bearer secret.

### Area 2 — Chats (home)

#### B4. Chats list (unified inbox, home screen) — `/chat` (also `/chat?tab=unread|groups`; `/groups` redirects to `/chat?tab=groups`)
- **Who**: signed in.
- **Shows**: title "Chats", "New group" icon button (→ `/groups/new`), round search field "Search chats or groups", filter pills **All / Unread / Groups**, then one list mixing private chats and groups. Each row (`InboxRow`):
  - avatar (56 px) with online dot (private chats only),
  - name, an "ongoing call" green pill with call type icon + participant count (groups), muted bell-off icon,
  - time of last message (time today, else "Oct 3"),
  - preview line ("You: …", "📷 Photo"-style media labels, "🚫 This message was deleted", "No messages yet") or "typing…" in primary colour,
  - unread count badge (primary; grey when muted; caps at "99+"),
  - a mute/unmute bell button at the row's right edge.
- **Actions**: open a chat/group, search by name (debounced 250 ms), switch filter, mute/unmute, start a new group.
- **States**: loading spinner; error "Couldn't load your chats" + Retry; empty per tab — All: "No chats yet / Search for someone by phone number or username…", Unread: "You're all caught up", Groups: "No groups yet / Create a group…"; search empty "No matches / Nothing called "{q}" in your chats."; infinite scroll with spinner.
- **Dialogs**: none.
- **Live**: new messages re-sort/refresh the list, unread counts, "typing…" (expires after 6 s), ongoing group-call indicator, delivery acknowledgement. Fallback refetch every 2 min.
- **Mobile**: the mute button is always visible on small screens and only appears on hover from `md` up. List max width 512 px, centred, on all sizes (no split view).
- **Security-sensitive**: no (shows only the viewer's own conversations; server-scoped).

#### B5. Start a chat (redirect screen) — `/chat/new?userId={id}`
- **Who**: signed in.
- **Shows**: centred spinner only, while it creates/finds the chat and redirects to `/chat/{chatId}`.
- **States**: error "Couldn't start chat" + server message (e.g. not allowed to message); "Missing user to message." without `userId`.
- **Security-sensitive**: yes — the server checks whether the viewer may message this person.

#### B6. Private chat — `/chat/{chatId}`
- **Who**: signed in, participant of the chat only.
- **Shows**:
  - **Header**: back arrow (mobile only), avatar (32 px) with online dot, name, subtitle ("typing…" / "Online" / "last seen …" / "@username"); voice-call and video-call buttons. Tapping the name opens the person's profile.
  - **Message list**: bubbles (D: MessageBubble) — mine on the right in primary blue, theirs on the left in grey; per bubble: "Forwarded" label, reply quote (tap to jump; jumped-to bubble gets a highlight ring), status-reply quote ("Status" / "Status no longer available"), attachments (image, video player, audio player, file chip with name + size), text, "(edited)", time, delivery ticks for mine (clock = sending, ! = failed, ✓ sent, ✓✓ delivered, blue ✓✓ read); reaction chips under the bubble (tap to see who reacted); deleted messages as an outlined italic "You deleted this message" / "This message was deleted". Typing indicator (three pulsing dots).
  - **Composer** (D: MessageComposer): attach (paperclip), text field, send. Strips above it for "Replying to {name}" + snippet, "Editing message", and attachment preview (thumbnail or type icon, file name, "Uploading… 42%" / "Ready to send", remove).
- **Actions**: send text, attach one file (image/video/audio/document) with caption, voice call, video call, open profile; per message via menu: react (❤️ 😂 😮 😢 🙏 👍), Reply, Edit (own text, within 15 min), Forward, Copy, Delete (for me / for everyone — own message within 1 h), Info (own messages); cancel reply/edit with ✕ or Escape.
- **States**: loading spinner; "Chat not found" (404) / "Couldn't load this chat"; empty thread "No messages yet / Say hello 👋"; older messages load when scrolling to the top; pending and failed (faded) bubbles; composer **disabled** state "You're no longer able to message this person."; red dismissible error bar above the composer (e.g. "Couldn't copy the text.", "The original message isn't loaded. Scroll up to find it."); upload error in the attachment strip.
- **Dialogs/pop-ups**: Message actions menu (popover under the bubble, with an in-place "Delete message?" choice: Delete for everyone / Delete for me / Cancel); "who reacted" mini list; **Forward to…** dialog (D); **Message info** dialog (Read / Delivered / Sent times); call overlay (A3).
- **Live**: new messages, edits, deletes, reactions, delivered/read ticks, typing; marks as read while visible; presence of the other person refetched every 30 s. Auto-scrolls to the newest message.
- **Mobile**: back arrow shows below `md`; message menu opens by **long-press (500 ms)** on touch, by a hover chevron on desktop, or by right-click; bubbles max 85 % width; images sized to 75 vw on small screens. Fills the viewport under the nav (`100vh − 56px`).
- **Security-sensitive**: yes — private messages and files; who can message/call is enforced on the server; delete-for-everyone and edit are time-limited.

### Area 3 — Groups

#### B7. New group — `/groups/new`
- **Who**: signed in.
- **Shows**: title "New group", "Group name" field, "Add members ({n} selected)" with the friend picker (D: MemberPicker — friends only, tap to toggle, ✓ when selected), "Create group".
- **States**: spinner while loading the user; picker spinner; picker empty "No friends to add / Friends are people who follow each other back. Add some from Search first."; error "Couldn't create the group. Try again."; button spinner.
- **Mobile**: single column.
- **Security-sensitive**: no (server checks who may be added).

#### B8. Group chat — `/groups/{groupId}`
- **Who**: signed in, group member.
- Same structure and message features as B6, with these differences:
  - **Header**: back arrow (mobile; → `/groups`), group avatar, name, subtitle "{n} members" or "{names} typing…"; voice / video call buttons (start a group call, or join the ongoing one); info icon → group info. Tapping the name also opens group info.
  - **Ongoing call banner** under the header (members not in the call): "Ongoing video call · 2 of 4 in call · Ann, Bo" + "Join" (or "Full").
  - Other people's bubbles show the **sender name** above them; deleted senders show "Former member".
  - Ticks count against every other member. Group admins may delete anyone's message.
  - Composer disabled text: "Only admins can send messages in this group."
- **States**: loading; "Couldn't load this group"; others as B6.
- **Dialogs**: as B6; group call overlay (A3, group grid).
- **Live**: as B6 plus the ongoing-call banner and typing names.
- **Mobile**: as B6.
- **Security-sensitive**: yes — group messages; send/call rights depend on group settings and role.

#### B9. Group info — `/groups/{groupId}/info`
- **Who**: signed in, group member; some sections only for admins or the creator.
- **Shows**:
  - Group avatar (xl) with "Change photo" (if allowed to change info; shows "Uploading… n%" / "Saving…").
  - Name (+ pencil to edit when allowed) and description; inline edit form (name, optional description, Save/Cancel).
  - "{n} members".
  - **Invite via link** section (anyone who may add members; reset/revoke admin-only): state line ("Active link · 2 of 10 used · expires …" / "The last link expired." / "The last link was used up."), the link in a read-only field with **Copy/Copied** — shown only right after creating or resetting ("For security the link is only shown when it's created."), "Expires after" (1 day / 7 days / Never), "Max uses" (No limit / 1 / 5 / 10 / 25 / 50 / 100), "Create link" / "Reset link", "Revoke".
  - **Join requests ({n})** (admins, only when there are any): avatar, name, "@username · via invite link" or "added by {name}", Approve / Decline.
  - **Members ({n})**: avatar, name ("(You)"), @username, "Admin" shield badge; admins see per-member "Make admin" / "Remove admin" and red "Remove". "Add members" opens an inline friend picker with "Add {n}" / Cancel.
  - **Group settings** (admins; collapsible Show/Hide): segmented "All members / Admins only" for *Who can send messages*, *Who can change group info*, *Who can add members*; checkbox "Approve new members" with explanation; "Save settings".
  - **Leave group** (secondary) and **Delete group** (red, creator only).
- **States**: loading spinner; "Couldn't load this group"; one dismissible red banner at the top for any failed action (e.g. "Only admins can do that.", "This group is full.", "Only the group creator can remove another admin.", "2 people were sent to the admins for approval."); button spinners.
- **Dialogs**: none — **leave, delete and remove act immediately without a confirmation step.**
- **Live**: none on this page beyond normal refetching.
- **Mobile**: single column, max 512 px.
- **Security-sensitive**: yes — membership, admin roles, invite links (bearer secrets), group permissions, deletion.

### Area 4 — Status (24-hour stories)

#### B10. Status list — `/status`
- **Who**: signed in.
- **Shows**: title "Status"; "My status" row (your avatar — ring when you have statuses — "{n} updates · 3h ago" or "Tap to add a status update") with a "+" button; **Recent updates** (people with something unseen; primary ring) and **Viewed updates** (grey ring), each row: avatar, name, "2h ago · 3 updates".
- **Actions**: open someone's statuses, open your own, add a status (toggles the inline composer).
- **Inline composer** (`StatusComposer`): pills **Text / Photo / Video**; Text = large centred white text on a coloured background with 6 colour swatches (#03498F, #0F766E, #7C3AED, #B91C1C, #C2410C, #1F2937), max 700 chars; Photo/Video = native file input ("Video (up to 60 seconds)"), upload progress, preview, optional caption; "Who can see it" select (Friends / Followers / Selected friends → friend picker); "Post status" / Cancel.
- **States**: loading; "Couldn't load status updates" + Retry; empty "No updates yet / Status updates from people you follow show up here for 24 hours."; upload/post errors inline.
- **Dialogs**: Status viewer (B11).
- **Live**: refetched every 60 s, on open, and after the viewer closes (no push).
- **Mobile**: single column.
- **Security-sensitive**: yes (moderate) — audience control decides who sees personal media.

#### B11. Status viewer (full-screen overlay, opened from B10)
- **Shows**: black full screen; one progress bar per status (auto-advance: 5 s for text/photo, videos play to the end); header with avatar, name or "My status", relative time; text status on its colour, photo, or video; caption at the bottom; previous/next arrows on the sides.
- **Actions**: previous/next (also ←/→ keys), hold to pause (pointer down), close (✕ / Escape), mute/unmute video; **someone else's**: reply field "Reply to {name}…" + send (only when replying is allowed) — the reply arrives in your private chat; **your own**: "Seen by {n}" eye button opens a bottom sheet "Viewed by {n}" (avatar, name, time; "No views yet."), delete (trash, no confirmation).
- **States**: "Reply sent" / error notice line; viewers sheet spinner.
- **Special states**: paused while held, while typing a reply, or while the viewers sheet is open; a status that expired or was deleted shows as "Status no longer available" inside chat reply quotes.
- **Live**: records a view on open (once per status).
- **Mobile**: works full screen; tap/hold on the stage; viewers list is a bottom sheet up to 60 % height.
- **Security-sensitive**: yes (moderate) — viewer list is author-only; views are recorded.

### Area 5 — Channels (short videos)

#### B12. Channels feed — `/channels`
- **Who**: signed in.
- **Shows**: title "Channels", "Post a video" button; tabs **Following / Explore**; video grid (D: VideoGrid) — portrait 9:16 poster tiles, 2 columns (3 from `sm`), overlay with like and comment counts (+ views on your own), channel name and caption under each.
- **Actions**: switch tab, open a video (B14), post a video: if you have a channel → `VideoComposer` (file input "Video (up to 3 minutes)", upload progress, preview, caption up to 500 chars, "Post video"/Cancel); if not → "Create your channel first. It's where your videos live." + channel setup form.
- **States**: loading; "Couldn't load videos" + Retry; empty "No videos yet" (Following: "Videos from channels you follow show up here. Try Explore."; Explore: "Nobody has posted a video yet."); "Load more" button with spinner.
- **Live**: none (normal query refresh).
- **Mobile**: 2-column grid.
- **Security-sensitive**: no.

#### B13. Channel profile — `/channel/{username}`
- **Who**: signed in.
- **Shows**: optional cover image band, avatar (xl, ringed), display name, @username, bio, counts (Following → `/u/{id}/following`, Followers → `/u/{id}/followers`, Videos), Follow button (+ Message when allowed), then the channel's video grid with "Load more".
- **Actions**: follow / unfollow / follow back, message (→ `/chat/new`), open counts, open a video.
- **States**: loading; "Channel not found" (404) / "Couldn't load this channel"; videos: "Couldn't load videos. Retry", "No videos yet."; follow button states (see D: FollowButton).
- **Mobile**: single column, grid 2 columns.
- **Security-sensitive**: no (server hides blocked/unreachable accounts).

#### B14. Video player (full-screen overlay; also its own route `/channels/v/{videoId}`)
- **Who**: signed in. Opened from B12/B13 grids, or by a shared link.
- **Shows**: black full screen; header: channel avatar + name (link to channel), Follow/Following (not on your own), close; the video (autoplay, muted by default, loops) with previous/next arrows; caption; action row: sound toggle, like (heart, red when liked) + count, comments + count, copy link; **owner only**: view count, edit caption (pencil → inline field + Save/Cancel), delete (trash, no confirmation).
- **Comments side panel** (toggle): "Add a comment…" + send, list (avatar, name · time, text, delete for comment author or video owner), "Load more", "No comments yet.".
- **Keyboard**: ←/→/↑/↓ change video, Escape closes (or cancels caption edit).
- **States**: route version: spinner, "Video not available / It may have been deleted, or you can't see it."; notices "Link copied" (or the URL itself if copying fails), errors for delete/caption; comment post error.
- **Live**: a view is recorded after 3 s of playback (not for the owner); like/follow update optimistically.
- **Mobile**: the comments panel sits beside the video as a side column (`w-full max-w-sm`, 320 px from `sm`) — there is no separate mobile bottom sheet.
- **Security-sensitive**: no (owner-only actions are enforced on the server).

### Area 6 — Calls

#### B15. Calls history — `/calls`
- **Who**: signed in.
- **Shows**: title "Calls", pills **All / Missed / Incoming / Outgoing**; rows: avatar, name (or group name with a group icon), direction arrow, "Today, 3:04 PM" / "Yesterday, …" / "Oct 3, …", Voice/Video, for group calls "{caller}, {n} people"; outcome on the right (duration, "Missed", "Declined", "Cancelled", "No answer", "Busy"); missed calls in red; call-back button (phone or video icon).
- **Actions**: filter; call back / call the group again (disabled while already in a call).
- **States**: loading; empty "No calls yet / Calls you make and receive show up here."; "Load more".
- **Dialogs**: call overlay (A3).
- **Live**: list refreshes when a call finishes.
- **Mobile**: single column.
- **Security-sensitive**: no.

### Area 7 — People, search & notifications

#### B16. Search — `/search`
- **Who**: signed in.
- **Shows**: title "Search", one field "Search by username or phone number" with a small icon on the right showing what it detected (@ or phone).
- **Results**: phone search → one person row (avatar, name, @username, Follow / Follow back / Message); username search → one channel row (avatar, name, "@user · 1.2K followers", Follow + Message).
- **States**: idle "Find people on Beryl / Search by phone number to message someone directly, or by username to find their channel."; "Keep typing… / Enter a username (3+ characters) or a phone number starting with +."; spinner; "No account found / …or they've limited who can find them this way."; "No channel found / …People only appear in username search once they set up a channel.".
- **Live**: debounced as you type (350 ms).
- **Mobile**: single column.
- **Security-sensitive**: yes — phone-number lookup (respects "who can find me by phone"; exact match only).

#### B17. Personal profile — `/u/{userId}` (your own or someone else's)
- **Who**: signed in.
- **Shows**: centred avatar (xl) with online dot, name, @username, bio, "Online now" / "Last seen {date}" (when allowed); relationship caption ("Friends (mutual follow)", "Following", "Follows you", "Not following", "You have blocked this user"); Follow button + Message (when allowed).
- **Own profile extra — "Your account" card**: Phone number ("Verified · +1 ••• ••67" / "Not added") with Add/Change → inline phone verification; Channel profile ("@user · findable by username" + View, or "Not set up…" + Set up → inline channel setup form).
- **Someone else's extra**: "Block" button → inline confirm box "Block {name}? They won't be able to message or call you, see your profile, status or channel, and you won't see theirs." with Block (red) / Cancel; on success goes to Settings → Blocked users.
- **States**: loading; "Profile not found" (404) / "Couldn't load this profile"; "Blocking…".
- **Mobile**: single centred column.
- **Security-sensitive**: yes — blocking, phone verification, presence visibility.

#### B18. Followers / Following lists — `/u/{userId}/followers`, `/u/{userId}/following`
- **Who**: signed in.
- **Shows**: title, pills **All / Friends**, rows: avatar, display name (channel identity if they have a channel), @username, Follow button. Row links to the channel page or the personal profile.
- **States**: loading; "Couldn't load this list" + Retry; empty "No followers yet" / "Not following anyone yet" / "No friends here yet"; infinite scroll.
- **Security-sensitive**: no.

#### B19. Notifications — `/notifications`
- **Who**: signed in.
- **Shows**: title "Notifications", "Mark all read"; hint "Choose what you're notified about and turn on desktop notifications in Settings."; list of `NotificationItem` rows: actor avatar, **actor name** + action text, relative time ("just now", "5m ago", "3d ago", "Oct 3"), unread dot and light blue background when unread.
- **Notification types (wording)**: started following you · followed you back. You're now friends · added you to {group} · made you an admin of {group} · requested to join {group} · approved your request to join {group} · called you (missed voice/video call) · started a voice/video call in {group} (missed) · reacted {emoji} to your message [in {group}] · liked your video · commented on your video.
- **Actions**: open (marks read and navigates to the related page), mark all read.
- **States**: loading; "Couldn't load notifications" + Retry; empty "No notifications yet / New followers, group invites and reactions to your messages show up here."; infinite scroll.
- **Live**: new notifications arrive via realtime; fallback refetch every 2 min.
- **Security-sensitive**: no.

### Area 8 — Settings

All settings sub-pages share `SettingsHeader` ("‹ Settings" back link, title, description), max width 512 px.

#### B20. Settings home — `/settings`
- **Who**: signed in.
- **Shows**: a single bordered list of links, each with icon, title, one-line description and chevron: Profile, Privacy, Blocked users, Devices, Notifications, Appearance.
- **Security-sensitive**: no.

#### B21. Profile settings — `/settings/profile`
- **Shows**: **Personal** card — photo (xl avatar, "Change photo", "Remove photo", "JPG, PNG, GIF or WebP, up to 5 MB."), Display name, Bio (textarea with "n/160" counter), Save + "Saved". **Channel** card (if you have one) — same fields for the channel; otherwise "You don't have a channel yet. Set one up from your profile."
- **States**: spinner; "Uploading… n%" / "Saving…" on photo; inline errors; Save disabled until something changed.
- **Security-sensitive**: no (server validates and verifies uploads).

#### B22. Privacy settings — `/settings/privacy`
- **Shows**: four radio groups, each saved immediately on change:
  - *Who can message and call me*: Friends only / Friends and people you already chat with / Everyone.
  - *Who can see when I'm online and last seen*: Friends and people you chat with / Nobody.
  - *Default audience for my status*: Friends / Followers.
  - *Who can find me by my phone number*: Everyone / Friends and people you chat with / Nobody.
- Note "Blocking someone always overrides these."; status line "Saved" (green) or error (red).
- **Security-sensitive**: yes — privacy controls.

#### B23. Blocked users — `/settings/blocked`
- **Shows**: explanation text; list (avatar, name, @username, "Unblock" / "Unblocking…"); empty "You haven't blocked anyone."
- **States**: loading; "Couldn't load blocked users."; unblock error.
- **Security-sensitive**: yes — blocking.

#### B24. Devices — `/settings/devices`
- **Shows**: "Where you're signed in to Beryl."; list of sessions: device icon (phone / tablet / desktop), label, "This device" tag, "Signed in {date} · Last active {date}", "Log out" (other devices); "Log out all other devices" (red) or "You're not signed in anywhere else."
- **States**: loading; "Couldn't load your devices."; "Logging out…"; error line. No confirmation before logging out.
- **Security-sensitive**: yes — session management.

#### B25. Notification settings — `/settings/notifications`
- **Shows**: card of switches (saved immediately): Followers, Group activity, Reactions, Missed calls ("Incoming calls still ring."), Channel likes and comments — each with a description. Section "This browser": **Desktop notifications** switch with text; disabled with "Blocked in your browser settings…" when denied; "This browser doesn't support desktop notifications." when unsupported.
- **States**: spinner; error line.
- **Security-sensitive**: no.

#### B26. Appearance — `/settings/appearance`
- **Shows**: "Theme" radio list: System ("Follow your device's light or dark setting."), Light, Dark; hint "Saved in this browser only."
- **Security-sensitive**: no.

### Not mounted anywhere (exist in code but no screen uses them)
- `components/chat/chat-list.tsx` + `chat-list-item.tsx` and `components/group/group-list.tsx` + `group-list-item.tsx` — the older separate chat and group lists, replaced by the unified inbox (B4).

---

## C. FLOWS

1. **Sign up (new user)**
   `/login` email → "Send code" → code step → "Verify" → profile step (name + username with live check) → "Finish" → `/onboarding` Step 1 "Verify your number" (send code → enter code, or Skip) → Step 2 "Set up your channel profile" (or Skip) → "You're all set" → "Start chatting" → `/chat` (B4).

2. **Sign in (returning user)**
   `/login` email → code → "Verify" → `/chat` (or the `?next` page).

3. **Sign in from an invite link**
   `/join/{token}` while signed out → `/login?next=/join/{token}` → sign in (new users go through onboarding with `next` kept) → back to `/join/{token}` (B3) → "Join group" → `/groups/{id}` (B8), or "Request to join" → "Request sent" (an admin approves in B9 → the user gets a "approved your request" notification).

4. **Find someone and start a private chat**
   Nav Search → `/search` (B16) → type a phone number (+…) or username → result row → "Message" (shown only when allowed) → `/chat/new?userId=…` (B5, spinner) → `/chat/{chatId}` (B6). Alternative: from a profile (B17) or channel page (B13) → "Message".

5. **Follow / become friends**
   Search or channel page → "Follow" → the other person gets "started following you" (B19) → they tap "Follow back" → both get friends ("followed you back. You're now friends"); the button shows "Friends".

6. **Send a message with an attachment, reply, react, edit, forward, delete**
   B6/B8 → paperclip → pick file → upload strip ("Uploading… n%" → "Ready to send") → optional caption → send (pending bubble with clock → ticks). Long-press / hover chevron / right-click a bubble → action menu → react, Reply (strip above composer), Edit (composer switches to edit mode; ✓ to save), Forward (Forward dialog → pick up to 5 chats/groups → "Forward"), Copy, Delete (Delete for everyone / for me), Info (Message info dialog).

7. **Create a group**
   B4 "New group" icon → `/groups/new` (B7) → name + pick friends → "Create group" → `/groups/{id}` (B8).

8. **Manage a group (admin)**
   B8 header name or info icon → `/groups/{id}/info` (B9) → change photo / edit name & description → create or reset invite link → copy → approve/decline join requests → add members → make/remove admin, remove member → open Group settings → save → Leave or Delete group → back to the list.

9. **Make a 1:1 call**
   B6 header phone or video icon → call overlay "Calling…" → "Ringing…" → callee answers → "Connecting…" → active (timer; video full-screen + self preview) → Mute / Camera / End → "Call ended" screen → Close. Errors (no mic permission, busy, no answer, declined) show in the overlay's ended/error state. Call appears in `/calls` (B15).

10. **Receive a call**
    Any signed-in page (or a desktop notification when the tab is hidden) → incoming overlay → Accept (→ connecting → active) or Decline. Unanswered → "Missed call"; a "called you (missed …)" notification appears (B19) and a red row in `/calls`.

11. **Group call**
    B8 header call icon → group overlay "Joining…" → grid ("Waiting for others…" → "{n} in call") → Leave. Other members get an incoming group-call overlay, and see the "Ongoing call · Join" banner in B8 and a green call pill on the group row in B4. Call back later from B15.

12. **Post and view a status**
    `/status` (B10) → "+" → composer (Text with colour, or Photo/Video upload) → choose audience → "Post status" → "My status" row shows the ring. Viewing: tap a person in Recent updates → viewer (B11) → auto-advance / hold / arrows → reply ("Reply sent", lands in the private chat with a status quote) → close → the person moves to Viewed updates. Own status: open → "Seen by n" sheet → delete.

13. **Post and watch channel videos**
    `/channels` (B12) → "Post a video" → (no channel → create channel form first) → pick video → upload → caption → "Post video". Watching: tap a tile → player (B14) → like, follow, comments panel, copy link → shared link opens `/channels/v/{id}`.

14. **Notifications**
    Bell badge (A2) → panel → tap a row (marks read, navigates) or "View all notifications" → `/notifications` (B19) → "Mark all read". Turn on desktop notifications via the panel nudge or Settings → Notifications (B25).

15. **Block / unblock**
    Someone's profile (B17) → "Block" → confirm box → "Block" → `/settings/blocked` (B23) → "Unblock".

16. **Sign out other devices**
    Settings (B20) → Devices (B24) → "Log out" on one device, or "Log out all other devices".

17. **Change privacy / theme / profile**
    Settings (B20) → Privacy (B22, saves on each change) / Appearance (B26) / Profile (B21, photo upload + Save). Theme can also be flipped from the nav toggle.

18. **Log out**
    Nav log-out icon → `/login` (no confirmation).

---

## D. REUSABLE COMPONENTS

### Primitives — `components/ui/`
- **Button** (`button.tsx`): variants `primary` (blue fill), `secondary` (elevated surface + border), `ghost` (transparent, hover tint), `destructive` (red fill), `outline` (blue border/text); sizes `sm` (32 px), `md` (40 px), `lg` (48 px), `icon` (40×40). Radius 10 px. Disabled = 50 % opacity. `buttonVariants` is also used to style links as buttons.
- **Input** (`input.tsx`): 40 px high, 10 px radius, surface background, border, muted placeholder, primary border on focus.
- **Avatar** (`avatar.tsx`): sizes sm 32 / md 40 / lg 56 / xl 96 px; photo or initials on a light-blue circle; optional online/offline dot (green / grey) with a ring.
- **Dialog** (`dialog.tsx`): modal with dark backdrop, title bar + ✕, scrollable body, optional footer; max width 384 px, max height 80 vh; **bottom-aligned on mobile, centred from `sm`**; Escape / backdrop close; focus trap.
- **EmptyState** (`empty-state.tsx`): optional icon, title, description, optional action button; centred.
- **Spinner** (`spinner.tsx`): rotating loader icon, muted colour.

### Shared app components
- **Pill tabs** (not a component — the same markup is repeated in Inbox, Calls, Channels, Status composer, Follow list): rounded-full chips, active = primary fill, inactive = elevated surface + muted text, `role="tab"`.
- **Switch** (`settings/switch-row.tsx`, and the identical one in `desktop-notifications-toggle.tsx`): 44×24 px track (primary when on, border colour when off), white knob; row with label + description.
- **ChoiceList** (`settings/choice-list.tsx`): bordered fieldset of radio rows with label + optional description.
- **SettingsHeader** (`settings/settings-header.tsx`): back link + title + description.
- **Segmented control** (inside `group/group-settings-form.tsx`): two-option "All members / Admins only".
- **Native `<select>`** styled with border + surface (invite link expiry/max uses, status audience).
- **Native file inputs**: hidden + button trigger (chat attachments, group/profile photos) or visible native input (status, channel video).
- **List rows**: `InboxRow`, `NotificationItem`, `FollowListItem`, `GroupMemberListItem`, `ChannelProfileCard` (compact), `PersonalProfileResult`, `BlockedUsersList` row, `SessionsList` row, join-request row, call-history row, status `PersonRow` — all variations of avatar + two text lines + right-side meta/action, hover = elevated surface, 8–12 px padding, 14 px radius.
- **Count badge**: rounded-full, primary (or grey when muted, red for the bell), "99+" cap.
- **FollowButton** (`follow/follow-button.tsx`): states Blocked (disabled), Friends (disabled ✓), Following (secondary, tap to unfollow), Follow / Follow back (primary); optional Message button beside it.
- **PersonalProfileActions**: FollowButton + Message link + relationship caption.
- **ChannelProfileCard**: compact (search row) and full (profile header with cover, counts) variants.
- **MessageBubble** (`chat/message-bubble.tsx`): bubble with forwarded label, reply quote, status quote, attachments, text, edited/time/ticks, reaction chips, deleted variant, pending/failed variants, highlight ring. 16 px radius.
- **MessageRow**: bubble + hover chevron + long-press/right-click opening **MessageActionsMenu** (reaction bar + Reply/Edit/Forward/Copy/Delete/Info, in-place delete choice).
- **MessageComposer**: reply/edit strip, attachment strip, attach button, text input, send/save button, disabled-reason bar.
- **TypingIndicator**: three pulsing dots.
- **ForwardDialog**, **MessageInfoDialog** (built on Dialog).
- **MemberPicker** (`group/member-picker.tsx`): scrollable friend list (max 256 px) with ✓ selection — used for new group, add members, and status "Selected friends".
- **PhoneVerificationForm**, **ChannelSetupForm** (onboarding, own profile, channels page).
- **PhotoSetting** / **GroupAvatarUploader**: avatar + change/remove + upload progress overlay.
- **ProfileSettingsForm**: name + bio + counter + Save/"Saved".
- **SearchBar**: search icon, input, detected-type icon.
- **VideoGrid**, **VideoPlayer**, **VideoComments**, **VideoComposer**.
- **StatusComposer**, **StatusViewer**.
- **CallScreen** (with `RoundButton`), **GroupCallGrid** (tiles), **GroupCallBanner**.
- **Inline banners/alerts**: red text with `role="alert"`; dismissible red bar with ✕ (chat windows, group info); green "Saved".

### Icons
- `lucide-react` everywhere (MessageCircle, Users, CircleDashed, Clapperboard, Phone, Video, Search, Bell, Settings, Sun/Moon, LogOut, Check/CheckCheck, Clock, AlertCircle, Paperclip, Send, Reply, Pencil, Forward, Copy, Trash2, Info, Mic/MicOff, PhoneOff, VideoOff, Heart, Eye, Link2, Shield, Ban, etc.).

---

## E. CURRENT LOOK

### Styling setup
- **Tailwind CSS 3** with `darkMode: "class"`; tokens are CSS variables (HSL triples) in `app/globals.css`, mapped to Tailwind colour names in `tailwind.config.ts`. `class-variance-authority` for button variants, `cn()` (clsx + tailwind-merge) helper.
- No component library (no shadcn/Radix); everything is hand-built.
- Global CSS: border colour default from the token, a 2 px primary **focus-visible outline** with 2 px offset, thin rounded scrollbars.

### Colour tokens

| Token | Light | Dark |
|---|---|---|
| `background` | hsl(210 20% 98%) — near-white grey-blue | hsl(222 28% 8%) — deep navy |
| `surface` | white | hsl(222 24% 11%) |
| `surface-elevated` | hsl(210 20% 100%) (effectively white) | hsl(222 22% 14%) |
| `border` | hsl(214 15% 89%) | hsl(222 15% 20%) |
| `primary` | hsl(207 93% 29%) = **#03498F** (brand) | hsl(207 90% 45%) — brighter blue |
| `primary-hover` | hsl(207 93% 24%) | hsl(207 90% 52%) |
| `primary-foreground` | white | white |
| `text` | hsl(217 19% 15%) | hsl(210 20% 96%) |
| `text-muted` | hsl(215 14% 45%) | hsl(215 12% 62%) |
| `success` | hsl(142 71% 35%) | hsl(142 60% 45%) |
| `warning` | hsl(38 92% 45%) | hsl(38 92% 55%) (defined, not used in components) |
| `error` | hsl(0 72% 51%) | hsl(0 72% 60%) |

Note: in light mode `surface` and `surface-elevated` are both white, so "elevated" hover states are barely visible against cards.

### Hard-coded colours outside the tokens
- Call screen: `slate-950` background, `red-600` / `green-600` round buttons, white/translucent white controls.
- Status viewer and video player: black background, white text, `white/10–30` controls.
- Read ticks `sky-300` (in bubbles), `sky-500` (message info); quote highlight ring `sky-300`; liked heart `red-500`; notification badge text white on `error`.
- Status text backgrounds: #03498F, #0F766E, #7C3AED, #B91C1C, #C2410C, #1F2937.

### Typography
- Font stack: **Inter**, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif. Inter is **not loaded** (no font import or `next/font`), so it only appears if installed on the device; otherwise the system font is used.
- Sizes in use: page titles `text-lg`/`text-xl` semibold, auth/error titles `text-2xl`, body `text-sm`, meta `text-xs`, bubble meta `11px`, badges `10px`.

### Shape, spacing, motion
- Radii: sm 6 px, default 10 px, lg 14 px, xl 20 px, bubble 16 px; pills and avatars fully round.
- Shadows: mostly flat; `shadow-xl` on popovers/dialogs, `shadow-sm` on onboarding cards and reaction chips.
- Layout: content is a centred single column, max 512 px (`max-w-lg`; Channels 672 px; auth/onboarding 384 px). No sidebar or split view at any width.
- Animations: `pulse-dot` (typing dots), `slide-up` (defined), spinner rotation, colour transitions.

### Light / dark support
- Full light and dark palettes via the `.dark` class; "System" follows the OS and reacts live to OS changes.
- Theme is per browser (localStorage), applied before paint by an inline script.
- The full-screen overlays (call, status, video) are dark in both themes.

### Design references in the repo
- Component comments still refer to `docs/design/mockup-1.png`, `mockup-2.png` and `mockup-3.png` (chats list, notifications, call screens, message options, group admin settings, onboarding, profile states). Those files are still in git but have been deleted from the working folder.
