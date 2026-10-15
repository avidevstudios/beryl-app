# Design brief: Beryl with the Beryva section

For the designer of the combined product. Sources: `docs/UI_INVENTORY.md` (Beryl), `docs/integration/BERYVA_UI_INVENTORY.md` (Beryva), `docs/integration/BERYVA_CONTEXT.md`, and Beryl's `docs/prelaunch-audit.md`. Everything below is what the code does today plus the owner's merge decisions. Anything that is a proposal is marked **Proposal for the owner to confirm**. Anything not decided is in section 9.

Owner's decisions applied:
- One app, called Beryl. Beryva's money features become a section called **"Beryva"** inside it.
- Sign-in is Beryl's email-code sign-in only.
- Beryva's sign-up, log-in, forgot-password, reset-password and verify-email screens are left out.
- Beryva's communities, posts, comments, events and Solana wallets are left out for now.
- Beryva's wallet (linking an external wallet, and the in-app wallet with every state) and payments are kept, **Ethereum Sepolia testnet only**.

Tags used on every screen:
- **Beryl**: exists in Beryl today.
- **Beryva**: exists in Beryva today and moves into the Beryva section.
- **NEW**: doesn't exist in either app; needed to join them. Built only from data and actions that already exist.

---

## 1. Product summary

Beryl is a messaging and social app with a small money section.

- **Chats**: one-to-one and group chats with photos, videos, voice notes and files. Messages can be replied to, reacted to (six fixed emoji), edited for 15 minutes, forwarded to up to 5 chats, copied and deleted. Ticks show sent, delivered and read. Typing and online/last-seen indicators.
- **Groups**: admins, member permissions, invite links with expiry and use limits, and join requests that admins approve.
- **Calls**: voice and video calls, one-to-one or in a group of up to 4 people, with a call history.
- **Status**: text, photo or video updates that disappear after 24 hours, with a chosen audience, replies that arrive in chat, and a viewer list for the author.
- **Channels**: a public profile found by username, where people post short videos (up to 3 minutes) that others can like, comment on and follow.
- **People**: follow, follow back (mutual followers are "friends"), find people by phone number or username, block.
- **Notifications**: a bell and a full list, plus optional browser notifications.
- **Settings**: profile, privacy, blocked users, signed-in devices, notification types and theme.
- **Beryva** (the money section): a wallet that lives in the user's own browser and that only they control (a 12-word recovery phrase and a separate wallet password; Beryl never holds or sees the keys). Users can also link an external Ethereum wallet such as MetaMask. They can receive and send test ETH and test USDC, and make payments that Beryl checks on the blockchain. **Everything is on the Sepolia test network. No real money moves.**

Wording to avoid in product copy: Beryl's messages are **not** end-to-end encrypted, so don't call messaging "private" or "secure" in a way that suggests encryption (open question 15).

---

## 2. Navigation

**Proposal for the owner to confirm.** Neither app has a usable navigation pattern today: Beryl has a row of unlabelled icons that scrolls sideways on phones, and Beryva has no navigation at all (Log out exists only on its home page).

### Main areas (both phone and desktop)
1. **Chats** (`/chat`): private chats and groups in one list, with All / Unread / Groups filters. Groups are a filter here, not a separate area.
2. **Status** (`/status`): with a dot when there are unseen updates.
3. **Calls** (`/calls`)
4. **Channels** (`/channels`)
5. **Beryva** (proposed `/beryva`): the money section, with three pages inside it: Beryva home, Wallet, Payments.

Always reachable, outside the main areas:
- **Search** (`/search`)
- **Notifications** (bell with unread count, and `/notifications`)
- **Your profile** (`/u/{yourId}`)
- **Settings** (`/settings`)
- **Theme switch** and **Log out** (inside the profile or settings menu, not as loose icons)

### Phone
- **Bottom tab bar** with the 5 main areas, each with icon **and** text label: Chats, Status, Calls, Channels, Beryva. Badges: unread chats count on Chats (the data exists per row today; a total would need adding, see open question 8), the unseen dot on Status.
- **Top bar** on each main screen: screen title, Search icon, Notification bell, your avatar (opens a menu or sheet with Your profile, Settings, Theme, Log out).
- **Hide the tab bar** inside a chat, group chat, group info, any settings sub-page, the wallet create/restore steps, the send review and the new-payment flow. Those screens get a back arrow in the top bar.
- Full-screen overlays (call, status viewer, video player) cover everything including the tab bar.

### Desktop
- **Left sidebar** with the 5 main areas (icon + label), then Search and Notifications, then Settings, your avatar menu, theme and Log out at the bottom.
- Chats can use a **two-pane layout** (list on the left, open conversation on the right); today it is one centred column. Same pattern possible for Settings (section list + page).
- Beryva pages stay a single readable column (wallet and payment forms are narrow today: max width 576 px).

### Beryva section inside the navigation
- Beryva home (NEW) is the landing page of the section.
- From it: **Wallet** (`/beryva/wallet`, today `/wallet`) and **Payments** (`/beryva/payments`, today `/payments`; new payment `/beryva/payments/new`, today `/payments/new`). The route names are part of this proposal.
- A secondary tab row or segmented control inside the section: Home / Wallet / Payments.

---

## 3. Global elements (merged)

| Element | Today | In the combined app |
|---|---|---|
| **Navigation** | Beryl: sticky top bar (56 px) with wordmark and 10 icon-only items, no active state, scrolls sideways on phones. Beryva: none. | Section 2. Needs an active state and text labels. |
| **Notification bell** (Beryl) | Red count badge (caps at "99+"); panel with "Notifications", "Mark all read", a one-time browser-notification nudge ("Turn on" / "Not now"), the latest 8 items, "View all notifications". Loading spinner; empty "No notifications yet". Closes on outside click or Escape. Live via realtime; refetch every 2 min. On phones the panel is fixed full width under the top bar; on desktop a 320 px dropdown. | Keep. Beryva produces no notifications today (open question 8). |
| **Call overlay** (Beryl) | Full-screen, dark, focus-trapped, shows on **any signed-in page** (including Beryva pages). Phases: outgoing ("Calling…", "Ringing…"), incoming (Decline / Accept), connecting, active voice (timer, "Reconnecting…"), active video (remote full screen + own picture-in-picture), group grid (up to 4 tiles with names, mute and camera-off icons, connection labels), ended (end label + Close). Grey notice pill (e.g. camera missing, audio only) and red error pill (e.g. microphone blocked, browser can't call, connection lost). 56 px round buttons with labels. | Keep. Decide how it behaves over money screens (open question 10). |
| **Browser (desktop) notifications** (Beryl) | Only when the tab is hidden, the user opted in and gave permission, and the chat isn't muted. Permission is only asked after a click. | Keep. |
| **Inline feedback** (both) | Neither app has toasts. Red `role="alert"` text, dismissible red bars, green "Saved", grey progress text. | Design one consistent pattern for inline errors, success and progress. A toast is not required by either app. |
| **Page loading** | Beryl: centred spinner. Beryva: centred grey "Loading…" text. | One pattern (spinner or skeleton) for both. |
| **Error page** | Beryl: "Something went wrong" / "This page couldn't load. Try again, or go back to your chats." with "Try again" and "Go to Beryl". Beryl also has a last-resort version when the whole app fails ("Beryl couldn't load. Try again in a moment."). Beryva: "Something went wrong" / "This page couldn't be loaded. Check your connection and try again." with "Try again" and "Back to home". | One error page and the last-resort variant. |
| **404 page** | Beryl: "404", "Page not found", "This page doesn't exist or the link is wrong.", "Go to Beryl". Beryva: "Page not found", "This page doesn't exist, or you don't have access to it.", "Back to home". | One 404. The Beryva wording ("or you don't have access to it") deliberately doesn't reveal whether something private exists. |
| **In-page "not found" states** (Beryl) | Chat, group, channel, profile, video and invite each have their own "not found / couldn't load" empty state inside the layout. | Keep, using one empty-state component. |
| **Theme** | Beryl: light and dark, "System" follows the device; nav sun/moon toggle and Settings → Appearance; stored per browser, applied before first paint. Beryva: dark only. | Light and dark for the whole app, **including Beryva screens** (open question 2). Full-screen overlays stay dark in both themes. |
| **Page titles** | Both: one title per page ("Calls \| Beryl", "Wallets · Beryva"). | One format: "<Page> \| Beryl". |
| **Session and wallet lock** (Beryva behaviour, invisible) | If the session ends, protected pages go to sign-in and the in-app wallet locks; it also locks after 10 minutes idle and on log-out. | Keep: Beryl's sign-out and session expiry must lock the wallet. |

---

## 4. Screens

Beryl's full copy for every screen is in `docs/UI_INVENTORY.md` section B; Beryva's in `BERYVA_UI_INVENTORY.md` section B. Below, each screen has what the designer needs. "Live" means it changes without a reload.

### 4.1 Sign-in and onboarding

#### Sign in / sign up · `/login` · Beryl
- **Purpose**: the only way into the app. Email one-time code; new users then pick a name and username.
- **Data**: email; 6-digit code; name; username with a live availability check (✓ / ✗).
- **Actions**: Send code; Verify; Use a different email; Finish.
- **States**: idle per step; sending / verifying / creating (button spinner); errors ("Couldn't send the code. Try again.", "Verification failed.", "Couldn't create your account.", server messages); username taken (with reason); Verify disabled until 6 digits; returns to `?next=` after sign-in (used by invite links).
- **Dialogs**: none. **Live**: username check (debounced). **Security-sensitive**: yes (authentication, account creation).

#### Onboarding · `/onboarding` · Beryl
- **Purpose**: two optional steps after sign-up; steps already done are skipped.
- **Data and actions**:
  - "Step 1 of 2 · Optional": "Verify your number". Phone with country code, "Send code", then the 6-digit code with "Verify", "Change number", "Resend code", "Skip for now".
  - "Step 2 of 2 · Optional": "Set up your channel profile". Avatar preview, display name, channel username, optional bio, "Finish", "Skip for now".
  - Done: "You're all set", "Start chatting".
- **States**: loading (full screen); each step's sending / verifying; inline errors.
- **Security-sensitive**: yes (phone verification). Note: there is no SMS provider yet (open question 16).
- Beryva's onboarding (avatar URL, bio, interests) is not part of this; see open question 3.

#### Join a group from an invite link · `/join/{token}` · Beryl
- **Purpose**: open an invite link. Signed-out visitors sign in first and come back.
- **Data**: group photo, name, member count (nothing else).
- **Actions**: Join group; or Request to join (when admins approve members); Cancel request; Open group (already a member).
- **States**: loading; invalid or expired link ("Can't open this invite" + reason + "Go to your chats"); not a member; approval required; request sent ("An admin will review it…"); member; joining / cancelling; inline error.
- **Security-sensitive**: yes (the link grants access to a group).

### 4.2 Chats

#### Chats list (home) · `/chat`, `/chat?tab=unread|groups` · Beryl
- **Purpose**: the home screen; private chats and groups in one list.
- **Data per row**: photo (online dot for private chats), name, ongoing group call pill (call type + number in call), muted icon, time of last message, preview ("You: …", media label, deleted message, "No messages yet") or "typing…", unread badge (grey when muted, caps at "99+").
- **Actions**: open; search by name; filter All / Unread / Groups; mute or unmute a row; New group.
- **States**: loading; error + Retry; empty per filter ("No chats yet", "You're all caught up", "No groups yet"); no search matches; loading more (infinite scroll).
- **Live**: new messages, unread counts, typing, ongoing calls, delivery. Fallback refetch every 2 min.
- **Security-sensitive**: no.

#### Start a chat · `/chat/new?userId=` · Beryl
- **Purpose**: finds or creates the chat, then opens it. Spinner only.
- **States**: working; "Couldn't start chat" + reason (for example not allowed to message); missing user.
- **Security-sensitive**: yes (the server checks who may message whom).

#### Private chat · `/chat/{chatId}` · Beryl
- **Purpose**: one conversation.
- **Data**: header (back, photo, name, "typing…" / "Online" / last seen / @username, voice and video call buttons); messages (own on the right, theirs on the left) with forwarded label, reply quote, status-reply quote, attachments (photo, video, audio, file with name and size), text, "(edited)", time, ticks (sending, failed, sent, delivered, read), reaction chips, deleted placeholder; typing dots; composer with attach, text, send, and strips for replying, editing and the attachment being uploaded.
- **Actions**: send; attach one file + caption; call (voice, video); open their profile; per message: react, reply, edit, forward, copy, delete for me / for everyone, info; cancel reply or edit (✕ or Escape).
- **States**: loading; not found / couldn't load; no messages ("No messages yet"); loading older messages; pending and failed messages; uploading (percentage), ready, upload error; composer disabled ("You're no longer able to message this person."); dismissible error bar (copy failed, original message not loaded); reply-quote target highlighted.
- **Dialogs**: message menu (reaction row + actions, with an in-place "Delete message?" choice); who-reacted list; Forward to… (up to 5, "n/5 selected", "Can't message" rows, per-target failure reasons); Message info (read / delivered / sent times); call overlay.
- **Live**: new messages, edits, deletes, reactions, ticks, typing; marks read while visible; presence every 30 s.
- **Security-sensitive**: yes (private messages and files).

### 4.3 Groups

#### New group · `/groups/new` · Beryl
- **Data / actions**: group name; pick friends (friends only, check marks, "n selected"); Create group.
- **States**: loading; no friends to add ("Friends are people who follow each other back…"); creating; error.
- **Security-sensitive**: no.

#### Group chat · `/groups/{groupId}` · Beryl
- Same as the private chat, plus: header shows member count or "{names} typing…" and an info button; call buttons start or join a group call; **ongoing call banner** ("Ongoing video call · 2 of 4 in call · names", Join or Full); sender names above other people's messages ("Former member" for people who left); admins may delete anyone's message; composer disabled text "Only admins can send messages in this group."
- **States**: as private chat; "Couldn't load this group".
- **Live**: as private chat, plus the ongoing call banner.
- **Security-sensitive**: yes.

#### Group info · `/groups/{groupId}/info` · Beryl
- **Data**: photo (change if allowed, with upload progress), name and description (edit if allowed), member count; **Invite via link** (state line with uses and expiry, the link with Copy shown only right after it's created or reset, expiry 1 day / 7 days / Never, max uses No limit / 1 / 5 / 10 / 25 / 50 / 100, Create link, Reset link, Revoke); **Join requests** (admins: name, @username, via link or added by someone, Approve / Decline); **Members** (Admin badge; admins can Make admin, Remove admin, Remove; Add members with the friend picker); **Group settings** (admins: who can send messages / change info / add members, each "All members" or "Admins only"; Approve new members; Save settings); Leave group; Delete group (creator only).
- **States**: loading; couldn't load; link active / expired / used up / never created; link hidden after creation; saving; one dismissible error banner for every action (for example "Only admins can do that.", "This group is full.", "2 people were sent to the admins for approval.").
- **Dialogs**: none today. Leave, delete, remove, reset and revoke need confirm steps (section 7.3).
- **Security-sensitive**: yes (membership, roles, invite links, deletion).

### 4.4 Status

#### Status list · `/status` · Beryl
- **Data**: "My status" (ring when you have updates; count and time, or "Tap to add a status update"); Recent updates (unseen, blue ring) and Viewed updates (grey ring), each with name, time and number of updates.
- **Actions**: open someone's statuses; open yours; Add status (inline composer).
- **Composer**: Text (large text on one of 6 fixed background colours, max 700 characters) / Photo / Video (up to 60 seconds) with upload progress, preview and optional caption; "Who can see it": Friends / Followers / Selected friends (friend picker); Post status / Cancel.
- **States**: loading; error + Retry; empty ("No updates yet"); uploading; upload error; posting; post error; Post disabled until there's content (and people, for Selected friends).
- **Live**: refetch every 60 s and after the viewer closes.
- **Security-sensitive**: yes (who sees personal media).

#### Status viewer · overlay from `/status` · Beryl
- **Data**: one progress bar per update; author, time; text on colour, photo or video; caption.
- **Actions**: previous / next (arrows, ← →), hold to pause, close (✕, Escape), mute video; others' statuses: reply (when allowed); your own: "Seen by n" (sheet with viewers and times) and delete.
- **States**: playing; paused (held, typing a reply, viewers sheet open); "Reply sent"; reply / delete error; viewers loading / "No views yet."; last update closes the viewer.
- **Live**: records a view once per status.
- **Security-sensitive**: yes (viewer list is author-only).

### 4.5 Channels

#### Channels feed · `/channels` · Beryl
- **Data**: Following / Explore tabs; grid of portrait video tiles with likes and comments (plus views on your own), channel name, caption.
- **Actions**: switch tab; open a video; Post a video (or create your channel first: "Create your channel first. It's where your videos live.").
- **Video composer**: video up to 3 minutes, upload progress, preview, caption (max 500), Post video / Cancel.
- **States**: loading; error + Retry; empty per tab; uploading; upload / post error; loading more.
- **Security-sensitive**: no.

#### Channel profile · `/channel/{username}` · Beryl
- **Data**: optional cover, photo, name, @username, bio, Following / Followers / Videos counts; the channel's videos.
- **Actions**: follow / unfollow / follow back; Message (only when allowed); open counts; open a video.
- **States**: loading; "Channel not found" / couldn't load; videos loading / error + Retry / "No videos yet."; follow button states (section 6).
- **Security-sensitive**: no. Rule carried over from Beryva: **profiles never show wallet addresses.**

#### Video player · overlay, and `/channels/v/{videoId}` · Beryl
- **Data**: channel (link), Follow; video (autoplay muted, loops); caption; likes, comments; owner: views.
- **Actions**: previous / next (arrows and keys), sound, like, comments panel (add, delete own or on own video, load more), copy link; owner: edit caption, delete video; close.
- **States**: loading / "Video not available" (link route); liked / not; following / not; "Link copied" (or the link itself if copying fails); caption editing; errors; comments empty / loading / post error.
- **Live**: a view counts after 3 s of playback.
- **Security-sensitive**: no.

### 4.6 Calls

#### Call history · `/calls` · Beryl
- **Data**: All / Missed / Incoming / Outgoing; rows with photo, name (or group with group icon), direction, date and time, voice or video, group participants, outcome (duration, Missed, Declined, Cancelled, No answer, Busy); missed in red.
- **Actions**: filter; call back / call the group again (disabled during a call).
- **States**: loading; empty ("No calls yet"); load more.
- **Live**: refreshes when a call ends.
- **Security-sensitive**: no.

### 4.7 People, search and notifications

#### Search · `/search` · Beryl
- **Data / actions**: one field for username or phone number (with a detected-type icon); one result: a person (phone) or a channel (username), with Follow and Message (when allowed).
- **States**: idle explainer; "Keep typing…"; searching; no account found (phone); no channel found (username).
- **Security-sensitive**: yes (phone lookup respects the person's privacy setting).

#### Personal profile · `/u/{userId}` · Beryl
- **Data**: photo with online dot, name, @username, bio, online / last seen (when allowed), relationship caption, Follow and Message.
- **Own profile**: "Your account" card with phone number (Verified + masked number, or Not added; Add / Change with inline verification) and channel (View, or Set up with inline form).
- **Someone else's**: Block with inline confirm text.
- **States**: loading; not found / couldn't load; blocking.
- **Security-sensitive**: yes (blocking, phone, presence). Never show wallet addresses here.

#### Followers / Following · `/u/{userId}/followers`, `/following` · Beryl
- **Data / actions**: All / Friends; rows with photo, name, @username, Follow button; open profile or channel.
- **States**: loading; error + Retry; empty ("No followers yet", "Not following anyone yet", "No friends here yet"); loading more.
- **Security-sensitive**: no.

#### Notifications · `/notifications` · Beryl
- **Data**: rows with actor photo, **name** + action, relative time, unread dot and tint. Types: new follower, now friends, added to group, made admin, join request, join approved, missed call, missed group call, reaction, video liked, video comment.
- **Actions**: open (marks read); Mark all read; link to notification settings.
- **States**: loading; error + Retry; empty; loading more.
- **Live**: realtime; fallback every 2 min.
- **Security-sensitive**: no.

### 4.8 Beryva (money section)

Every Beryva screen: signed in only; **Ethereum Sepolia testnet only; assets ETH and USDC only**.

#### Beryva home · proposed `/beryva` · NEW
- **Purpose**: the landing page of the section; Beryva has no equivalent today (its home was a community landing page, which is left out).
- **Data (existing only)**: the in-app wallet's state (none / not on this device / locked / unlocked), its address with Copy, ETH and USDC balances (with Refresh); the number of linked wallets; the latest payments with amount and status badge; the testnet notice.
- **Actions**: Open wallet; Create wallet / Restore (when there's none); Unlock (when locked); Receive; Send; New payment; See all payments.
- **States**: each wallet state above; balances loading / error; no payments yet; loading.
- **Live**: lock state (auto-lock after 10 minutes idle).
- **Security-sensitive**: yes (shows wallet address and balances).
- This screen is a proposal (open question 11).

#### Wallet · today `/wallet`, proposed `/beryva/wallet` · Beryva
- **Purpose**: the in-app wallet and linked external wallets.
- **Data**: testnet notice (today "Testnets only — Sepolia (EVM) and Devnet (Solana)"; becomes Sepolia only, without the em-dash); the in-app wallet panel; **Connected wallets**: one card each with chain ("EVM (Sepolia)", "· Beryva wallet" for the in-app one), full address, balance.
- **Actions**: Connect EVM wallet (opens MetaMask or another browser wallet: connect, then sign a message); Disconnect (inline confirm "Yes, disconnect" / Cancel; stronger red warning for the in-app wallet that only the recovery phrase can bring it back if browser data is cleared).
- **Connected-wallets states**: loading; "Connecting…"; "Disconnecting…"; empty ("No wallets connected yet."); balance loading / "couldn't load"; errors: no browser wallet installed ("No EVM wallet found. Install MetaMask or another browser wallet extension."), wallet already linked to another account, user rejected the signature.
- **In-app wallet states** (all of them must be designed):

| State | Shows | Actions |
|---|---|---|
| No wallet, none linked | Explainer: a wallet that lives in this browser and only you control | Create wallet; Restore from recovery phrase |
| Linked, but not on this device | "Your account has a Beryva wallet (address), but it isn't on this device." | Restore from recovery phrase |
| Create 1: password | The wallet password is separate from sign-in and never leaves the browser; password twice, min 10 characters | Create wallet (Creating…); Cancel; mismatch / too short errors |
| Create 2: reveal phrase | Warning: write the 12 words down, keep them offline, never share them. Phrase hidden until revealed, then a numbered grid of 12 words | Reveal recovery phrase; I've written it down (disabled until revealed); Cancel |
| Create 3: confirm backup | "Enter these words from your written copy": 3 fields for random word numbers ("Word #4") | Confirm backup (Finishing…); Show the phrase again; error if words don't match |
| Restore | The phrase never leaves the browser; 12-word box; new wallet password twice | Restore wallet (Restoring…); Cancel; errors: invalid phrase, phrase belongs to a different wallet than the linked one |
| Damaged data | Red panel: the stored wallet data can't be opened | Remove damaged wallet data (immediate today) |
| Ready: header | "Beryva wallet", Locked / Unlocked badge, address (monospace), Copy → "Copied" | Copy |
| Ready: warnings | "This device holds a different wallet than the one linked to your account"; "Not linked to your account yet." | Link to my account (when unlocked) |
| Ready: balances | ETH and USDC; "Loading balances…"; error | Refresh balances |
| Locked | Wallet password field | Unlock wallet (Unlocking…); wrong-password error |
| Unlocked | | Lock now |
| Receive tab | "Send Sepolia test ETH or test USDC to:" + address; warning: testnet only, never send real (mainnet) funds | Copy |
| Send: form | Asset (ETH, USDC), recipient address, amount | Review (Estimating…); errors: bad address, zero address, sending to a token contract, insufficient balance |
| Send: review | To, Amount, "Network fee: up to x ETH"; "Sepolia testnet. Transactions can't be reversed. Check the address." If locked, the unlock form replaces the buttons | Confirm and send (Sending…); Back |
| Send: sent | "Sent amount to address", View transaction (Etherscan); status: waiting to be mined / confirmed on chain / failed on chain (reverted) | Send another |
| Remove from device | Red warning: without the phrase the wallet and its funds are lost for good; "Type REMOVE to confirm" | Remove wallet from this device (enabled after typing REMOVE); Cancel |

- **Live**: lock badge everywhere on the page; auto-lock after 10 minutes idle and on sign-out; after a send, status re-checked every 4 s for up to 3 minutes, balances refresh when it settles.
- **Security-sensitive**: **highly** (wallet password, recovery phrase on screen, signing, sending).

#### Payments · today `/payments`, proposed `/beryva/payments` · Beryva
- **Purpose**: the user's payment history.
- **Data**: "Sepolia test ETH and USDC only. Statuses are confirmed on-chain by Beryva." (the name in this line needs updating, open question 1); per payment: amount ("0.01 ETH", "12.5 USDC"), status badge (Pending grey, Submitted yellow, Confirmed green, Failed red), created date and time, from address, failure reason, transaction link (Etherscan).
- **Actions**: New payment; per card: Re-check (Submitted); Transaction replaced? → "New transaction hash" + Save (Submitted); Retry submit (Pending with a saved hash); Continue (Pending, resumes the payment) or the note that it expires too soon to send; Load more.
- **States**: loading; empty ("No payments yet."); list error; per card: "Checking…", "Waiting for confirmations (1/3).", "The network hasn't seen this transaction yet.", "Checked moments ago" (wait a few seconds), errors.
- **Live**: none; checks are manual on this screen.
- **Security-sensitive**: yes.

#### New payment · today `/payments/new` (and `?resume=`), proposed `/beryva/payments/new` · Beryva
- **Purpose**: pay from one of the user's verified Ethereum wallets. Every payment goes to one recipient address set on the server (open question 6).
- **Data**: testnet line; Pay from (verified EVM wallets; the in-app wallet marked "(Beryva wallet)" and pre-selected); Asset (ETH, USDC); Amount; then a payment card with amount, status badge, From and To.
- **States before creating**: no verified EVM wallet ("You need a verified EVM wallet first." + Connect one); form; creating.
- **Phases after creating**:

| Phase | Shows | Actions |
|---|---|---|
| Sending, external wallet | "Confirm the transaction in your wallet…" (MetaMask opens) | |
| Sending, Beryva wallet | "Working with your Beryva wallet…" | |
| Review, Beryva wallet | "Pay amount from your Beryva wallet. Network fee: up to x ETH." Unlock form instead if locked | Confirm and send (Sending…); Cancel |
| Submitting | "Recording your transaction…" | |
| Tracking | "The network hasn't seen this transaction yet." / broadcast, waiting to be mined / mined, waiting for confirmations (n/m) / checked moments ago | |
| Paused (after 10 minutes) | | Check again |
| Done | Confirmed badge, or Failed + red reason | |
| Pending, nothing sent | | Send transaction; Retry submit (hash saved); or "This payment expires too soon to send safely." + Start a new payment |
| Always | View transaction (once a hash exists) | Payment history |

- **Errors**: invalid amount; amount out of range (max 1 ETH, max 1000 USDC per the context doc); "Choose a wallet to pay from."; payment expired (a pending payment expires after 60 minutes); no browser wallet; "You rejected the transaction…"; not enough USDC (held vs needed); Beryva wallet not on this device; Beryva wallet locked; too many open payments (max 5); on-chain verification failure reasons.
- **Live**: while Submitted, re-checked about every 10 s for up to 10 minutes, then paused.
- **Security-sensitive**: **highly** (moves funds).

### 4.9 Settings

All sub-pages have "‹ Settings", a title and a description.

#### Settings home · `/settings` · Beryl + NEW row
- **Data / actions**: links with icon, title, one-line description: Profile, Privacy, Blocked users, Devices, Notifications, Appearance, and **NEW: Beryva wallet** ("n connected wallets", links to Wallet and Payments; this mirrors the line Beryva shows today on its profile editor).
- **Security-sensitive**: no.

#### Profile settings · `/settings/profile` · Beryl
- **Data / actions**: personal photo (Change, Remove, "JPG, PNG, GIF or WebP, up to 5 MB."), display name, bio (n/160), Save; channel card with the same fields, or "You don't have a channel yet" + link.
- **States**: loading; uploading (percentage) / saving; error; Save disabled until changed; "Saved".
- Beryva's own profile editor (display name, avatar URL, bio, interests) is replaced by this page; interests are open question 3.
- **Security-sensitive**: no.

#### Privacy · `/settings/privacy` · Beryl
- **Data / actions** (each saves immediately): who can message and call me (Friends only / Friends and people you already chat with / Everyone); who can see online and last seen (Friends and people you chat with / Nobody); default status audience (Friends / Followers); who can find me by phone (Everyone / Friends and people you chat with / Nobody). "Blocking someone always overrides these."
- **States**: loading; saving; "Saved"; error.
- **Security-sensitive**: yes.

#### Blocked users · `/settings/blocked` · Beryl
- **Data / actions**: list with Unblock ("Unblocking…").
- **States**: loading; error; empty ("You haven't blocked anyone."); unblock error.
- **Security-sensitive**: yes.

#### Devices · `/settings/devices` · Beryl
- **Data / actions**: sessions with device icon, label, "This device", signed-in and last-active dates; Log out (per device); Log out all other devices.
- **States**: loading; error; "Logging out…"; "You're not signed in anywhere else."
- **Security-sensitive**: yes.

#### Notification settings · `/settings/notifications` · Beryl
- **Data / actions**: switches (save immediately): Followers, Group activity, Reactions, Missed calls ("Incoming calls still ring."), Channel likes and comments; "This browser": Desktop notifications switch.
- **States**: loading; saving; error; browser permission denied (switch disabled + explanation); browser unsupported.
- **Security-sensitive**: no.

#### Appearance · `/settings/appearance` · Beryl
- **Data / actions**: System / Light / Dark; "Saved in this browser only."
- **Security-sensitive**: no.

---

## 5. Flows

Beryl journeys:
1. **Sign up**: Sign in (email) → code → name + username → Onboarding step 1 phone (or skip) → step 2 channel (or skip) → "You're all set" → Chats.
2. **Sign in**: Sign in (email) → code → Chats (or the page in `?next`).
3. **Sign in from an invite link**: Join page while signed out → Sign in (`?next` kept, new users via onboarding) → Join page → Join group → Group chat; or Request to join → Request sent → an admin approves in Group info → "approved your request" notification.
4. **Find someone and start a chat**: Search → phone or username → result → Message → Start a chat → Private chat. Also from a profile or channel page.
5. **Follow and become friends**: Search or channel → Follow → they get a notification → Follow back → both are friends.
6. **Message actions**: Private or group chat → attach, upload, caption, send (pending → ticks) → open a message's menu (long-press, hover button or right-click) → react / reply / edit / forward (Forward dialog) / copy / delete (for me or everyone) / info (Message info dialog).
7. **Create a group**: Chats → New group → name + friends → Create → Group chat.
8. **Run a group (admin)**: Group chat → Group info → photo, name, description → create or reset invite link → copy → approve or decline requests → add members → make or remove admins, remove members → group settings → leave or delete.
9. **One-to-one call**: Private chat → call button → overlay "Calling…" → "Ringing…" → connecting → active → mute / camera / end → "Call ended" → Close. Errors and refusals show in the overlay. Appears in Call history.
10. **Receive a call**: any page, including Beryva pages (or a browser notification when the tab is hidden) → incoming overlay → Accept or Decline. Unanswered → missed-call notification and a red row in Call history.
11. **Group call**: Group chat → call button → "Joining…" → grid → Leave. Others get an incoming overlay, the ongoing-call banner in the group chat and a call pill in the Chats list. Call again from Call history.
12. **Post and view status**: Status → Add → text / photo / video + audience → Post. Viewing: tap a person → viewer → auto-advance, hold, arrows → reply (arrives in the private chat) → close → the person moves to Viewed. Own: open → Seen by → delete.
13. **Channel videos**: Channels → Post a video (or create a channel first) → upload → caption → Post. Watch: tap a tile → player → like, follow, comments, copy link; a shared link opens the player on its own route.
14. **Notifications**: bell → panel → open a row (marks read) or View all → Notifications → Mark all read. Turn on browser notifications from the panel nudge or Notification settings.
15. **Block and unblock**: someone's profile → Block → confirm text → Block → Blocked users → Unblock.
16. **Sign out other devices**: Settings → Devices → Log out one, or Log out all other devices.
17. **Change privacy, theme, profile**: Settings → Privacy (saves per change) / Appearance (or the theme switch) / Profile (photo, name, bio, Save).
18. **Sign out**: menu → Log out → Sign in page. **The in-app wallet locks.**

Beryva journeys (Sepolia only):
19. **Open Beryva**: main navigation → Beryva home (NEW) → Wallet or Payments.
20. **Create the in-app wallet**: Beryva home or Wallet → Create wallet → wallet password ×2 → Reveal recovery phrase → write it down → I've written it down → enter 3 requested words → Confirm backup → wallet ready, unlocked and linked to the account.
21. **Restore on a new device**: Wallet ("Linked, but not on this device" or no wallet) → Restore from recovery phrase → 12 words + new wallet password ×2 → ready and unlocked.
22. **Unlock and lock**: Wallet (Locked) → wallet password → Unlock. Then Lock now, or automatic lock after 10 minutes idle or on sign-out.
23. **Link the wallet to the account**: Wallet (Ready, "Not linked to your account yet") → unlock if needed → Link to my account.
24. **Receive**: Wallet → Receive tab → copy the address (testnet warning shown).
25. **Send from the in-app wallet**: Wallet → Send tab → asset, recipient, amount → Review (fee, irreversible warning) → unlock if locked → Confirm and send → Sent with live status → Send another.
26. **Connect an external wallet**: Wallet → Connect EVM wallet → MetaMask: connect, then sign the message → the card appears in Connected wallets.
27. **Pay with the in-app wallet**: Payments → New payment (in-app wallet pre-selected) → asset, amount → Create and send → Review → unlock if locked → Confirm and send → Recording → Tracking (live) → Confirmed or Failed.
28. **Pay with an external wallet**: New payment → choose the external wallet → Create and send → approve in MetaMask → Recording → Tracking → Confirmed or Failed.
29. **Resume an unfinished payment**: Payments → Continue on a Pending card → New payment (resumed) → Send transaction.
30. **Recover a stuck payment**: Payments → Retry submit (sent but not recorded), or Re-check (Submitted), or Transaction replaced? → paste the new hash → Save.
31. **Disconnect a wallet**: Wallet → Disconnect → warning → Yes, disconnect.
32. **Remove the in-app wallet from this device**: Wallet → Remove wallet from this device → warning → type REMOVE → Remove.
33. **Damaged wallet data**: Wallet shows the damaged-data panel → Remove damaged wallet data (needs a confirm step, section 7.3) → no wallet → Restore from recovery phrase.
34. **Session ends while in Beryva**: any Beryva page → session expires → Sign in page; the wallet is locked.

---

## 6. Components (one deduplicated list)

Foundations
- **Colour tokens** for light and dark (one brand colour: open question 1), including success, warning and error, and an overlay palette for the dark full-screen views.
- **Type scale** (one font, actually loaded; see 7.1) plus **monospace** for addresses and transaction hashes.
- **Radii, spacing, shadows**, and a visible **focus ring** that works on every surface, including dark overlays.
- **Icons**: one icon set (Beryl uses lucide). Beryva has no icons today; money screens will need some (copy, lock, receive, send, external link, warning).

Navigation
- Bottom tab bar (phone), sidebar (desktop), top bar with title / back / actions, avatar menu, section tabs (Beryva Home / Wallet / Payments).

Actions and inputs
- **Button**: primary, secondary, ghost (quiet), destructive, outline; sizes small, medium, large, icon-only; loading and disabled states. Link styled as a button.
- **Text field**, **textarea** with character counter, **select**, **password field** (wallet password), **code field** (6 digits), **phone field**, **amount field** with asset, **address field** (long, monospace).
- **Checkbox**, **radio list** (ChoiceList), **switch**, **segmented control** (two or three options), **pill tabs / filter chips**, **accessible tabs** (arrow keys; used by the wallet Receive / Send).
- **File picker** with upload progress, preview and remove.
- **Copy button** with "Copied" state (invite link, wallet address).
- **Typed-confirmation field** ("Type REMOVE to confirm").
- **Search field**.

Display
- **Avatar**: 4 sizes (32 / 40 / 56 / 96 px today), photo or initials, online dot; **status ring** variant (unseen / seen).
- **Badges**: count badge ("99+"), status badge (Pending / Submitted / Confirmed / Failed), lock badge (Locked / Unlocked), role badge (Admin), "This device", ongoing-call pill, unread dot.
- **List row** (one base: avatar + two lines + meta + action) for chats, notifications, people, members, join requests, blocked users, devices, calls, status people, connected wallets.
- **Cards**: content card / panel, onboarding card, invite card, payment card, wallet card.
- **Empty state** (icon, title, text, optional action), **error state** with Retry, **loading** (spinner or skeleton), **load more** and infinite-scroll footer.
- **Inline messages**: error, success, progress, notice; dismissible error bar.
- **Panels**: **warning box** (recovery phrase, testnet, irreversible send), **danger panel** (remove wallet, delete group), **testnet notice**.
- **Definition list** (review: To / Amount / Network fee; message info: Read / Delivered / Sent).
- **Recovery-phrase grid** (12 numbered words) and **word-check fields** ("Word #4").
- **Address / hash display**: monospace, shortened form plus full form, with copy and an external "View transaction" link.
- **Progress tracker** for payment and send status (waiting, mined, n/m confirmations, confirmed, failed, paused).
- **Video tile** (portrait poster with counts), **progress bars** (status viewer).

Chat
- Message bubble (own / theirs / pending / failed / deleted / forwarded / edited / highlighted), reply quote, status-reply quote, attachment views (photo, video, audio, file), delivery ticks, reaction chips + who-reacted list, typing indicator, message action menu with reaction row and delete choice, composer with reply / edit / attachment strips and disabled state, ongoing-call banner.

Overlays
- **Dialog** (bottom sheet on phones, centred on desktop): Forward, Message info, and the confirm dialog for destructive actions (7.3).
- **Popover / dropdown**: notification panel, message menu, avatar menu.
- **Full-screen views**: call screen (round call buttons, picture-in-picture, group tile grid, notice and error pills), status viewer (with viewers sheet), video player (with comments panel or sheet).

Composite forms (keep as units)
- Phone verification, channel setup, profile settings (photo + name + bio), group settings, invite link, status composer, video composer, wallet create / restore / unlock / send, new payment.

Not mounted today, don't design: Beryl's old separate chat and group lists (replaced by the Chats list).

---

## 7. Design requirements from the audits

### 7.1 Colour contrast
- **Targets**: at least **4.5:1** for text (including placeholder text and timestamps), at least **3:1** for icons, input borders, focus rings and other meaningful non-text marks. In **both** themes.
- **Failures measured in Beryl's audit** (calculated from tokens, not in a browser), all must pass in the new design:
  - Dark theme: white text on primary buttons and own bubbles 4.23; primary-coloured text on page background 4.42, on surface 4.14, on raised surface 3.83; bubble timestamp (white at 80 %) on primary 3.26; blue "read" tick on primary 2.54.
  - Light theme: green "Saved" text 3.70.
  - Status composer placeholder (white at 60 %) on 5 of the 6 background colours 2.79 to 3.12 (4.26 on the brand blue); status reply placeholder 4.40.
  - The orange warning colour is 2.63 (not used for text today; don't use it for text).
- **Beryva has no contrast audit.** Its colours (grey text on near-black, yellow warning text on dark yellow, status badges, lock badge) are unmeasured and must be checked once placed in the new palette.
- Status must not depend on colour alone: payment and lock badges already carry words; keep that, and give missed calls and failed messages a text or icon cue besides red.
- The Inter font is named in Beryl but never loaded, and Beryva uses no font; choose one and load it.

### 7.2 Visible keyboard focus
- Beryl has a 2 px primary focus outline (white ring on dark overlays); Beryva buttons and links use the browser default, and inputs only change border colour.
- Requirement: a clearly visible focus indicator on every interactive element in both themes and on dark overlays, meeting 3:1 against its background. Focus must stay inside dialogs and full-screen views while open and return to the trigger when they close (Beryl does this today; keep it). Hover-only controls (the chat-list mute button and the message menu button on desktop) must also appear on keyboard focus.

### 7.3 A confirm step for every destructive action
Destructive actions that **lack** a confirm step today:

Beryl (kept in the combined app):
- Leave group
- Delete group (creator)
- Remove a member from a group
- Remove someone's admin role
- Revoke invite link
- Reset invite link (the old link stops working)
- Decline a join request
- Cancel your own join request
- Delete a status (viewer)
- Delete a channel video
- Delete a video comment
- Remove profile or channel photo
- Log out a device; Log out all other devices
- Log out (nav)

Beryva (kept):
- **Remove damaged wallet data** (immediate today)
- Log out (locks the wallet; also listed for Beryl)

Already have a confirm step (keep, restyle consistently):
- Beryl: delete a message ("Delete message?" with for everyone / for me / Cancel), block a person (inline confirm).
- Beryva: disconnect a wallet ("Yes, disconnect"), remove the in-app wallet from this device (typed REMOVE), send and pay (Review step before "Confirm and send").

For reference only (left out of this design, but they also lack confirmation today): Beryva's remove community member, delete community, delete post, cancel event.

### 7.4 Real phone layouts
Neither app has them: Beryl shrinks a desktop column (nav icons scroll sideways); Beryva has no breakpoints at all. Each screen needs a designed phone layout at 360 px width or narrower without sideways scrolling, including:
- Navigation (section 2), back arrows in nested screens.
- Chat: full-screen conversation, composer above the keyboard, long-press menu, attachment strip, bubbles up to 85 % width.
- Dialogs as bottom sheets; notification panel as a full-width sheet; video comments as a sheet (today a side column that squeezes the video on phones).
- Call screen: picture-in-picture size and placement; group grid of 4 on a narrow screen.
- Wallet: recovery-phrase grid (3 columns today), password fields, Receive / Send tabs, review lists, long addresses and hashes (wrap or shorten with copy), payment cards with several actions.
- Settings lists and forms; touch targets large enough for fingers (today many icon buttons are 32 to 40 px).

### 7.5 Money-screen rules
Carried over from Beryva's code and the context doc. Keep all of them:
- **Recovery phrase**: hidden until the user taps Reveal; shown as 12 numbered words; a warning next to it (write it down, keep it offline, never share it, the wallet can't be recovered without it); "I've written it down" disabled until revealed; backup confirmed by typing 3 requested words; "Show the phrase again" available. The phrase and wallet password never leave the browser; Beryl never holds, sees or can recover them. Say so plainly.
- **Wallet password**: separate from sign-in, at least 10 characters, entered twice.
- **Locked and unlocked**: a Locked / Unlocked badge always visible on wallet screens; unlock form shown in place whenever an action needs the wallet; Lock now; automatic lock after 10 minutes idle and on sign-out; the locked state must never look like an error.
- **Testnet warnings**: on every money screen (wallet, receive, send, payments, new payment, Beryva home): Sepolia testnet only, test ETH and test USDC only, never send real (mainnet) funds. Do not show "Devnet" or Solana.
- **Irreversible send**: a Review step before every send or payment showing recipient, amount and the maximum network fee, with "Transactions can't be reversed. Check the address." (today written with an em-dash), then "Confirm and send".
- **Device-bound wallet**: the wallet lives in one browser. Show clearly when it isn't on this device, when this device holds a different wallet than the linked one, and that clearing browser data without the phrase loses it.
- **Removal**: typed confirmation (REMOVE) with the loss warning.
- **Addresses and hashes**: monospace, full address available, copy action, external Etherscan link labelled as such.
- **Limits** shown honestly where they apply (max 1 ETH, max 1000 USDC per payment, max 5 open payments, pending payments expire after 60 minutes, 3 confirmations); today they surface only as errors (open question 14).
- **Privacy**: never show wallet addresses on public profiles, channels, chats or search results.

### 7.6 Honest copy
- **No em-dashes.** Beryva copy that has them today: "Testnets only — Sepolia (EVM) and Devnet (Solana)", "Sepolia testnet. Transactions can't be reversed — check the address.", "Testnet only — no real funds.", "Checked moments ago — try again in a few seconds.", "Transaction broadcast — waiting for it to be mined.", "Mined — waiting for confirmations."
- **No emoji used as icons.** Beryl today: "📷 Photo"-style media labels in chat previews and pending bubbles, "🚫 This message was deleted" in previews, "📷 Photo status" / "🎬 Video status" in status quotes, "Say hello 👋" in empty chats. Replace with real icons or plain words. (The six reaction emoji are user content, not icons; they stay.)
- **No fake content**: no sample users, counts, testimonials or balances in designs that could ship; every number comes from real data. Don't show Beryva's development-only "API status" line. Don't call messaging encrypted or "private" in a way that implies encryption (open question 15).
- Plain, short, specific wording, consistent naming (one word for the wallet, one for payments, one product name).

---

## 8. Left out for now (don't design these)

Beryva:
- Sign-up (`/sign-up`), log-in (`/log-in`), forgot password (`/forgot-password`), reset password (`/reset-password`), verify email (`/verify-email`), and the shared auth card used by them. Sign-in is Beryl's email code only.
- Beryva's home page as it is today: the "Connect. Build. Belong." headline, Get Started / Log In buttons, the "Your Communities" widget, the link row with Events, the development-only API status line. (Replaced by the NEW Beryva home.)
- Communities: discover, create (with visibility cards), community page (Feed / Events / About / Members tabs, Join / Leave, Manage), community settings (roles, remove member, Danger Zone delete).
- Posts and comments: post composer, post card, post page, edit / delete post, comments.
- Events: discover, create, event page (register, attendees, cancelled banner), edit / cancel event, event card.
- Solana: Connect Solana wallet, Phantom, "Solana (Devnet)" labels and balances, the Devnet part of the testnet notice.
- Beryva's onboarding (avatar URL, bio, interests) and profile editor (`/profile`), and the public profile page (`/profile/{username}`): Beryl's profile and settings cover name, bio and photo; interests are open question 3.
- The Beryva mobile app (Expo placeholder) and its planned tabs.
- Anything Beryva deferred: mainnet, tokens other than USDC, bank payouts and identity checks (KYC), NFT memberships, treasury, governance, reputation, smart contracts, legal pages and cookie notice (see open question 13), email sending (and a "resend verification" button).

Beryl:
- The old separate chat and group list components (not used anywhere).

---

## 9. Open questions for the owner

1. **Brand colour and name inside Beryva.** Beryl's brand is blue `#03498F`; Beryva's is purple `#7C3AED`. One brand colour for the whole app, or a distinct accent for the Beryva section? Existing copy says "confirmed on-chain by Beryva" and "Beryva wallet": keep "Beryva" as the name of the wallet and section, or rename?
2. **Theme for money screens.** Beryva is dark only; Beryl has light, dark and System. Should Beryva screens follow the user's theme like the rest of the app?
3. **Interests.** Keep Beryva's profile interests (10 fixed topics: Technology, Web3, Design, Business, DeFi, Gaming, Education, Art, Health, Science)? If yes: in onboarding, in Settings → Profile, on profiles? Nothing in Beryl uses them today.
4. **Beryva profile data.** Beryva profiles have display name, bio, avatar (as a URL) and interests. Beryl already has name, bio and uploaded photos. Is anything from Beryva's profile kept beyond interests?
5. **Navigation.** Confirm section 2: five main areas (Chats, Status, Calls, Channels, Beryva), Groups as a filter inside Chats, Search and Notifications in the top bar on phones.
6. **What payments are for.** Every payment goes to one recipient address set on the server, and nothing in the code says what is being paid for. What should the New payment screen tell the user (a description, a reason, a recipient name)?
7. **External wallets.** Keep both the in-app wallet and linking MetaMask (or other browser wallets)? On phones, browser wallet extensions are usually unavailable; should Connect EVM wallet be hidden or explained there?
8. **Badges and notifications for Beryva.** Beryva has no notifications. Should confirmed or failed payments appear in the bell, or the Beryva tab carry a badge? Also: should the Chats tab show a total unread count (needs a new total; today counts are per row)?
9. **Where the wallet entry lives.** Confirm the NEW "Beryva wallet" row in Settings, and whether your own profile also shows "n connected wallets · Manage wallets · Payments" as Beryva's profile editor did.
10. **Calls over money screens.** The incoming-call overlay can appear on any page, including while the recovery phrase is shown or a send is being reviewed. Should incoming calls show differently there (for example a smaller banner), and should the wallet lock when a call takes over the screen?
11. **Beryva home.** Confirm the NEW Beryva home and its contents (wallet state, balances, linked wallets count, latest payments, shortcuts), or should the Beryva tab open the Wallet directly?
12. **Routes.** Confirm `/beryva`, `/beryva/wallet`, `/beryva/payments`, `/beryva/payments/new` (today `/wallet`, `/payments`, `/payments/new`).
13. **Legal and consent.** Beryl's audit lists missing privacy policy, terms and sign-up consent as a launch blocker; Beryva deferred legal pages and a cookie notice. Are these part of this redesign?
14. **Limits up front.** Show payment limits (1 ETH, 1000 USDC, 5 open payments, 60-minute expiry) before the user hits them, or only as errors as today?
15. **Tagline and product description.** Beryl's description says "Private and group messaging" (messages aren't end-to-end encrypted, audit question 6). What should the one-line description of the combined app be?
16. **Features that may not work at launch.** No SMS provider (phone verification fails in production) and no TURN server (many calls won't connect across networks). Should the design hide these or label them as limited?
17. **Help page.** Beryl's audit suggested a short help / FAQ page (codes not arriving, phone numbers, channels, calls). Add one, now covering the wallet and recovery phrase too? The owner would write it.
18. **Favicon, app icon and share image.** Neither app has them. Will the owner supply them, or are they part of this design?
