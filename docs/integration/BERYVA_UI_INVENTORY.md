# Beryva UI inventory (for the combined redesign)

Read from the code at commit `d88f46d` (2026-10-14). Web app: `apps/web` (Next.js App Router). Mobile app: `apps/mobile` (Expo), which is a single placeholder screen. Everything below describes what exists today, not what is planned. Where the API supports something the UI does not show, that's noted, so the designer knows it's a gap rather than a decision.

General facts that apply to every screen:

- **No responsive breakpoints.** The web app uses no `sm:`/`md:`/`lg:` classes and no media queries. Every page is a single centred column with fixed max widths and `px-6` side padding, so it shrinks to phone width but nothing rearranges. "Mobile-specific behaviour" below is therefore "none" unless stated.
- **No live data over sockets.** The API has a Socket.IO server, but the web app has no client. "Live" updates are polling or in-browser state only, and they're listed per screen.
- **No modal dialogs, sheets or pop-ups anywhere.** Every confirmation is an inline panel that appears in the page, and some destructive actions have no confirmation at all (noted per screen).

---

## A. GLOBAL ELEMENTS

| Element | What exists today |
|---|---|
| Navigation bar, header, footer, side menu | **None.** No page has a header or nav. Navigation is by in-page links and buttons only. The home page holds the main entry points. |
| Home link row | On `/` only: a bordered box with **Manage wallets · Payments · Events** links (and, in development builds only, an "API status: connected / unreachable" line in front of them). |
| Account / user menu | **None.** Signed-in state appears only on `/` ("Welcome back, <name>" with **My Profile** and **Log out**). **Log out exists only on the home page.** |
| Notification bell / inbox | None. |
| Overlays (incoming calls, chat heads, modals) | None. There are no calls or chat in Beryva. |
| Toasts / snackbars | None. Messages appear inline under the form or action that caused them: red text for errors (`role="alert"`), green or grey for success and progress (`role="status"`). |
| Theme switch | None. The app is dark-only (see E). |
| Page loading state | Shared `PageLoading`: centred grey "Loading…" text. Shown while the session is being restored and while a detail page loads. |
| Not-found page | `app/not-found.tsx`: "Page not found", "This page doesn't exist, or you don't have access to it.", **Back to home** link. Used for unknown URLs, unknown profiles (real 404), and unknown or private communities, events and posts (shown after the client gets a 404). |
| Error page | `app/error.tsx`: "Something went wrong", "This page couldn't be loaded. Check your connection and try again.", **Try again** button and **Back to home** link. Shown when a page's data can't load (for example, the API is down). |
| Session handling (invisible but global) | On every page load the app silently restores the session. Pages that need sign-in show "Loading…" during this, then redirect to `/log-in` if signed out. If the session expires mid-use, protected pages redirect to `/log-in` and the in-app wallet locks. |
| Browser tab titles | Every route has its own title "<Page> · Beryva" and a meta description; communities, events, posts and profiles use the item's name when it's public. |

---

## B. SCREENS

### Area: Home

#### Home: `/`
- **Who sees it:** everyone; content changes when signed in.
- **Shows:**
  - The headline "Connect. Build. **Belong.**" ("Belong." in brand purple), with a one-line description of Beryva.
  - Signed in: "Welcome back, <display name>" and the **Your Communities** widget, listing each community the user belongs to with their role (owner, admin, moderator or member) and a **Discover** link.
  - The link row (Manage wallets · Payments · Events).
- **Actions:**
  - Signed out: **Get Started** (→ `/sign-up`), **Log In** (→ `/log-in`).
  - Signed in: **My Profile** (→ `/profile`), **Log out**, open a community, Discover communities.
  - Wallets, Payments and Events links.
- **States:**
  - Session loading: empty space where the buttons go.
  - Communities widget: "Loading…"; empty state "You haven't joined any communities yet. **Find one**."
  - Dev builds only: API connected/unreachable status.
- **Dialogs:** none. **Live:** none.
- **Mobile-specific:** none.
- **Security-sensitive:** no.

### Area: Account access (signed out)

All five screens use the same centred card (title, optional subtitle, content).

#### Sign up: `/sign-up`
- **Who:** signed out (a signed-in user can still open it).
- **Shows:** title "Create your account", subtitle "Join the future of communities."
- **Fields:**
  - Full name
  - Username (3–30 chars: lowercase, digits, underscore)
  - Email address
  - Password (min 8)
- **Actions:** **Create Account**; link to Log in.
- **States:**
  - Submitting: "Creating account…".
  - Error: an inline API message, for example "An account with that email or username already exists".
  - Success: goes to `/onboarding/profile` (no success message).
  - Too many attempts: a rate-limit error message.
- **Dialogs:** none. **Live:** none. **Mobile-specific:** none.
- **Security-sensitive:** **yes**, it creates a password. The fields use the right autocomplete hints for password managers.

#### Log in: `/log-in`
- **Who:** signed out.
- **Shows:** "Welcome back", "Log in to continue building."
- **Fields:** Email address, Password.
- **Actions:** **Log In**; **Forgot password?** link; **Sign up** link.
- **States:**
  - Submitting: "Logging in…".
  - Error: "Invalid email or password", or the rate-limit message.
  - Success: goes to `/`.
- **Security-sensitive:** **yes** (password).

#### Forgot password: `/forgot-password`
- **Who:** signed out.
- **Shows:** "Forgot your password?", "We'll email you a link to reset it."
- **Field:** Email address.
- **Actions:** **Send reset link**; **Back to log in**.
- **States:**
  - Submitting: "Sending…".
  - Always ends on the same screen, **"Check your email"**: "If an account exists for <email>, we've sent a link…". It never reveals whether the account exists, so there's no error state.
- **Note:** no email provider is connected, so no email is actually sent in production.
- **Security-sensitive:** **yes** (account recovery).

#### Reset password: `/reset-password?token=…`
- **Who:** anyone with a reset link.
- **Shows:** "Set a new password".
- **Field:** New password (min 8).
- **Actions:** **Save new password**; **Back to log in**.
- **States:**
  - Loading: "Loading…".
  - Missing token: "This reset link is missing its token."
  - Expired or invalid token: an API error message.
  - Submitting: "Saving…".
  - Success: goes straight to `/log-in` with **no confirmation message**.
- **Security-sensitive:** **yes** (password and a single-use token in the URL).

#### Verify email: `/verify-email?token=…`
- **Who:** anyone with a verification link.
- **Shows:** "Verify your email". It verifies automatically when opened.
- **States:**
  - "Verifying…".
  - Success: "Your email is verified." with a **Continue** button (→ `/`).
  - Error: a red message (missing, expired or used token) and **Back to home**.
- **Note:** there's **no "resend verification email" button** anywhere in the UI, although the API supports it.
- **Security-sensitive:** yes (single-use token).

### Area: Onboarding (signed in)

#### Create your profile: `/onboarding/profile`
- **Who:** signed in (step 1 after sign-up).
- **Shows:** "Create your profile", "This will be your identity in the community."
- **Fields:** Avatar URL (optional; a web address, since there's no upload), Bio (max 280).
- **Actions:** **Continue** (saves, → interests); **Skip for now** (→ interests).
- **States:** Loading; Saving…; error message.
- **Security-sensitive:** no.

#### Choose your interests: `/onboarding/interests`
- **Who:** signed in (step 2).
- **Shows:** "Choose your interests", "Select topics you care about.", and 10 toggle chips: Technology, Web3, Design, Business, DeFi, Gaming, Education, Art, Health, Science. Up to 10 can be selected; selected chips are filled purple.
- **Actions:** toggle chips; **Finish** (saves, → `/`).
- **States:** Loading; Saving…; error message.
- **Security-sensitive:** no.

### Area: Profile

#### Edit profile: `/profile`
- **Who:** signed in (own profile only).
- **Shows:**
  - "Edit Profile"
  - "@username · email", with a yellow "(email not verified)" note when relevant
  - "<n> connected wallets · **Manage wallets** · **Payments**"
- **Fields:** Display name, Avatar URL (URL text, no upload), Bio (280), and the same 10 interest chips.
- **Actions:** **Save changes**.
- **States:** Loading; Saving…; success "Profile updated."; error message.
- **Notes:** no way to change email, username or password here; no account deletion.
- **Security-sensitive:** low. It shows the user's own email.

#### Public profile: `/profile/<username>`
- **Who:** everyone (server-rendered).
- **Shows:** avatar (the image, or the first letter of the name in a grey circle), display name, @username, bio, interest chips.
- **Actions:** none. There are no follow, message or wallet details, and no list of the user's posts or communities.
- **States:** a real 404 not-found page for an unknown username; the error page if the API is down.
- **Security-sensitive:** no.

### Area: Communities

#### Discover communities: `/communities`
- **Who:** everyone; the create button only when signed in.
- **Shows:** "Discover Communities", a search box, and community cards with:
  - name
  - member count
  - a 2-line description
  - a category chip
- **Actions:** search (press Enter; there's no search button); open a community; **Create Community** (signed in); **Load more**.
- **States:**
  - Loading: there's **no visible indicator**; the list is just empty until it loads.
  - Empty: "No communities found."
  - Error: "Couldn't load communities. Is the API running?"
  - Loading more: "Loading…" on the button.
- **Security-sensitive:** no.

#### Create a community: `/communities/new`
- **Who:** signed in.
- **Shows:** "Create a community", "Build a space around your vision."
- **Fields:**
  - Community name (min 2)
  - Description (500)
  - Category (optional)
  - Visibility, as three selectable option cards:
    - Public: "Anyone can find and join"
    - Private: "Hidden from discovery; join by invitation"
    - Invite only: "Visible, but joining requires an invitation"
- **Actions:** **Create Community** (→ the new community).
- **States:** Loading; Creating…; error.
- **Note:** there's **no invitation feature in the UI**, so private and invite-only communities can't currently be joined by anyone new.
- **Security-sensitive:** no.

#### Community: `/communities/<slug>`
- **Who:**
  - Public communities: everyone.
  - Private and invite-only: members only. Everyone else sees the not-found page.
- **Shows:**
  - Header: name, a "Private"/"Invite only" badge, and "<n> members · <category>".
  - Four tabs:
    - **Feed:** a post composer (members only), then posts
    - **Events:** the community's events
    - **About:** the description, or "No description yet."
    - **Members (<n>):** each member's avatar, name (links to their profile), @username and role chip
  - Post card: author avatar, name (link), date and time, text, and "<n> comments".
  - Event card: see D.
- **Actions:**
  - Join or Leave: **Join** for non-members, **Leave** for members except the owner.
  - **Manage** (owners and admins, → settings).
  - Members only: write and **Post**; **Create Event** (Events tab, pre-selects this community).
  - Open a post, an event or a member's profile; **Load more** for posts and events.
- **States:**
  - Loading: "Loading…".
  - Not found or no access: the not-found page.
  - Join/leave in progress: "Joining…"/"Leaving…".
  - Action error, for example "Owners cannot leave a community. Delete it instead".
  - Empty: "No posts yet." / "No upcoming events."
  - Posting: "Posting…".
  - Post error.
- **Dialogs:** none.
- **Live:** none. New posts by others appear only on reload.
- **Mobile-specific:** none. The tabs are a plain row of text buttons.
- **Security-sensitive:** no. Private content is gated by the API.

#### Community settings: `/communities/<slug>/settings`
- **Who:** signed in, as the community's **owner or admin**.
- **Shows:** "Community Settings" with the community name, in three sections:
  - **General:** name, description, category, and a visibility dropdown.
  - **Members & Roles:** each member's name and @username, with a role dropdown (member, moderator or admin) and a **Remove** button. The owner shows an "Owner" chip instead.
  - **Danger Zone** (owner only): a red panel with "Deleting a community removes it and all its memberships permanently. This cannot be undone." and **Delete this community**.
- **Actions:** **Save changes**; change a role (saves immediately); **Remove** a member (immediately, **no confirmation**); **Delete this community** (immediately, **no confirmation step**, → `/communities`).
- **States:**
  - Loading.
  - Not a manager: "You don't have permission to manage this community."
  - Not found.
  - Saving…/"Saved."/error.
  - Member errors.
  - Deleting…; delete error.
- **Security-sensitive:** moderately. These are destructive admin actions, and two of them have no confirmation.

### Area: Posts

#### Post: `/posts/<postId>`
- **Who:**
  - Posts in public communities: everyone.
  - Posts in private communities: members only (not-found otherwise).
  - Commenting: signed in.
- **Shows:**
  - The post card: author avatar, name (link), date and time, full text.
  - "<n> Comments", a comment box (signed in), and the comment list (avatar, name link, date and time, text).
- **Actions:**
  - Author only: **Edit** (the text becomes an editable box with **Save**; Edit toggles to Cancel), **Delete** (immediate, **no confirmation**, → `/communities`).
  - **Comment** (disabled while empty); **Load more comments**.
- **States:**
  - Loading; not found.
  - Save error; comment "Posting…"; comment error.
  - A failed delete shows nothing.
- **Gaps:** the UI has no likes (a like count exists in data), no comment editing or deleting (the API supports both), no images (a media list exists in data), and no link back to the community.
- **Live:** none.
- **Security-sensitive:** no.

### Area: Events

#### Discover events: `/events`
- **Who:** everyone; create only when signed in.
- **Shows:** "Discover Events", a search box, event cards (see D), "Loading…", empty "No upcoming events found.", and the error "Couldn't load events. Is the API running?"
- **Actions:** search (Enter); open an event; **Create Event**; **Load more**.
- **Security-sensitive:** no.

#### Create an event: `/events/new` (optionally `?communityId=…`)
- **Who:** signed in.
- **Shows:** "Create an event", "Bring your community together."
- **Fields:**
  - Event title
  - Description (2000)
  - Community (optional dropdown of the user's communities, or "No community — platform-wide event")
  - Location: a type dropdown (Online / In person) plus a text field ("Meeting link" or "Venue address")
  - Starts and Ends (date-time pickers)
  - Capacity (optional number)
  - Status (Published, visible now; or Draft, only you)
- **Actions:** **Create Event** (→ the event).
- **States:**
  - Loading; Creating…
  - Validation errors: "Start and end times are required.", "End time must be after the start time."
  - API errors.
- **Security-sensitive:** no.

#### Event: `/events/<eventId>`
- **Who:**
  - Published events in public or no community: everyone.
  - Private-community events: members only.
  - Drafts: the host only.
- **Shows:**
  - A red "This event has been cancelled." banner when cancelled.
  - Title, date range, "Online / In person · <link or address>", "<n> / <capacity> attending", description.
  - "Attendees (<n>)" list with avatars and profile links.
- **Actions:** **Register** / **Unregister** / disabled **Event full** (not shown to the host or on cancelled events); host: **Edit event**; **Load more attendees**.
- **States:**
  - Loading; not found.
  - "Registering…"/"Updating…"; action error.
  - Empty attendees: "No one has registered yet."
  - Cancelled.
- **Note:** the Register button also shows to signed-out visitors. Pressing it fails with a sign-in error instead of sending them to log in.
- **Security-sensitive:** no.

#### Edit event: `/events/<eventId>/edit`
- **Who:** signed in; meant for the host. Others can open the form but saving is refused by the API.
- **Shows:** "Edit event" with the same fields as create except community and status, plus a red **Cancel this event** panel: "Attendees will see this event marked as cancelled. This cannot be undone."
- **Actions:** **Save changes** (→ event); **Cancel event** (immediate, **no confirmation**).
- **States:** Loading; not found; Saving…; Cancelling…; errors.
- **Security-sensitive:** low (a destructive action without confirmation).

### Area: Wallet (signed in)

#### Wallets: `/wallet`
- **Who:** signed in.
- **Shows:** "Wallets", a testnet notice ("Testnets only — Sepolia (EVM) and Devnet (Solana)"), then two blocks:
  1. **Beryva wallet panel** (the in-app wallet), which has many states, listed below.
  2. **Connected wallets:** one card per linked wallet, showing:
     - chain: "EVM (Sepolia)" or "Solana (Devnet)", plus "· Beryva wallet" for the in-app one
     - full address
     - "Balance: <x> ETH/SOL", or "Loading…" / "couldn't load"
- **Actions:**
  - **Connect EVM Wallet** / **Connect Solana Wallet**. These open the browser extension (MetaMask/Phantom) to connect, then to sign a message.
  - **Disconnect** on a card. This opens an inline confirm panel with **Yes, disconnect** / **Cancel**. The in-app wallet's panel carries a stronger red warning that only the recovery phrase can bring the wallet back if browser data is cleared.
- **States:**
  - Loading.
  - "Connecting…"; "Disconnecting…".
  - Errors such as "No EVM wallet found. Install MetaMask or another browser wallet extension.", or a wallet already linked to another account.
  - Empty: "No wallets connected yet."
- **Security-sensitive:** **yes** (wallet ownership, signatures, funds).

**Beryva wallet panel states** (all inline on `/wallet`):

| State | What shows | Actions |
|---|---|---|
| No wallet, none linked | Explainer: "A wallet that lives in this browser and that only you control…" | **Create wallet**, **Restore from recovery phrase** |
| Linked but not on this device | "Your account has a Beryva wallet (<address>), but it isn't on this device." | **Restore from recovery phrase** |
| Create, step 1: password | Explanation that the wallet password is separate from the login and never leaves the browser; two password fields (min 10 chars) | **Create wallet** (Creating…), **Cancel** |
| Create, step 2: reveal | Yellow warning box: write the 12 words down, keep them offline, never share them. The phrase stays hidden until revealed, then shows as a numbered 3-column grid of 12 words. | **Reveal recovery phrase**, **I've written it down** (disabled until revealed), **Cancel** |
| Create, step 3: confirm backup | "Enter these words from your written copy": three fields for random word numbers ("Word #4" etc.) | **Confirm backup** (Finishing…), **Show the phrase again**; error if the words don't match |
| Restore | Note that the phrase never leaves the browser; recovery phrase box (12 words); new wallet password twice | **Restore wallet** (Restoring…), **Cancel**; errors (invalid phrase, phrase belongs to a different wallet than the one linked) |
| Damaged data | Red panel: the stored wallet data can't be opened | **Remove damaged wallet data** (immediate) |
| Ready: header | "Beryva wallet" with a **Locked** (grey) / **Unlocked** (green) badge; address in monospace; **Copy** (→ "Copied") | Copy |
| Ready: warnings | Yellow: "This device holds a different wallet than the one linked to your account"; "Not linked to your account yet." | **Link to my account** (when unlocked) |
| Ready: balances | ETH and USDC balances; "Loading balances…" or an error | **Refresh balances** |
| Locked | Wallet password field | **Unlock wallet** (Unlocking…); wrong-password error |
| Unlocked | — | **Lock now** |
| Tabs | **Receive** / **Send** (keyboard arrow-key tabs) | switch tab |
| Receive tab | "Send Sepolia test ETH or test USDC to:" with the address in a box, and a yellow "Testnet only. Never send real (mainnet)… funds" warning | — |
| Send tab: form | Asset dropdown (ETH, USDC), recipient address, amount | **Review** (Estimating…); errors (bad address, zero address, sending to a token contract, insufficient balance) |
| Send tab: review | "Review": To, Amount, "Network fee: up to <x> ETH"; "Sepolia testnet. Transactions can't be reversed — check the address." If locked, the unlock form shows instead of the buttons. | **Confirm and send** (Sending…), **Back** |
| Send tab: sent | "Sent <amount> to <address>", **View transaction** link (Etherscan), live status ("Waiting for the transaction to be mined…" / "Confirmed on chain." / red "The transaction failed on chain (reverted).") | **Send another** |
| Remove from device | Red warning: without the phrase the wallet and funds are lost for good; a text field "Type REMOVE to confirm" | **Remove wallet from this device** (enabled only after typing REMOVE), **Cancel** |

- **Live on this screen:**
  - The lock badge and unlock state update across the page when the wallet unlocks, and it **auto-locks after 10 minutes idle** and on log-out.
  - After a send, the transaction status is re-checked every 4 seconds for up to 3 minutes, and balances refresh when it settles.
- **Security-sensitive:** **highly**. Wallet password, the 12-word recovery phrase on screen, signing and sending funds.

### Area: Payments (signed in)

#### Payments: `/payments`
- **Who:** signed in.
- **Shows:** "Payments" and "Sepolia test ETH and USDC only. Statuses are confirmed on-chain by Beryva." Then one card per payment, showing:
  - amount ("0.01 ETH", "12.5 USDC")
  - status badge: **Pending** (grey), **Submitted** (yellow), **Confirmed** (green), **Failed** (red)
  - created date and time · from address
  - the failure reason (red)
  - the transaction hash as an Etherscan link
- **Actions per card:**
  - Submitted: **Re-check**, and **Transaction replaced?**, which opens an inline field "New transaction hash" with **Save**.
  - Pending with a saved hash: **Retry submit**.
  - Pending otherwise: **Continue** (→ `/payments/new?resume=…`), or the text "Expires too soon to send — start a new payment."
  - Header: **New payment**. Bottom: **Load more**.
- **States:**
  - Loading; empty "No payments yet."; list error.
  - Per card: "Checking…", notes such as "Waiting for confirmations (1/3).", "The network hasn't seen this transaction yet.", "Checked moments ago — try again in a few seconds.", and errors.
- **Live:** none on this screen; checks are manual.
- **Security-sensitive:** **yes** (payment records, transaction hashes, addresses).

#### New payment: `/payments/new` (and `?resume=<paymentId>`)
- **Who:** signed in.
- **Shows:** "New payment", "Send Sepolia test ETH or test USDC from one of your verified wallets. Testnet only — no real funds."
- **No verified EVM wallet:** "You need a verified EVM wallet first. **Connect one**".
- **Form:** **Pay from** dropdown of the user's verified EVM wallets (the Beryva wallet is marked "(Beryva wallet)" and pre-selected), **Asset** (ETH, USDC), **Amount**; **Create and send**.
- **After creating**, a payment card shows the amount, status badge, From and To, then one of these phases:

| Phase | What shows | Actions |
|---|---|---|
| Sending (external wallet) | "Confirm the transaction in your wallet…" (the browser extension opens) | — |
| Sending (Beryva wallet) | "Working with your Beryva wallet…" | — |
| Review (Beryva wallet) | "Pay <amount> from your Beryva wallet. Network fee: up to <x> ETH." If locked, the unlock form shows instead. | **Confirm and send** (Sending…), **Cancel** |
| Submitting | "Recording your transaction…" | — |
| Tracking | Status messages: "The network hasn't seen this transaction yet." / "Transaction broadcast — waiting for it to be mined." / "Mined — waiting for confirmations. (n/m)" / "Checked moments ago — checking again shortly." | — |
| Paused (after 10 minutes of tracking) | — | **Check again** |
| Done | Confirmed badge, or Failed with a red reason | — |
| Pending, nothing sent | — | **Send transaction**, or **Retry submit** if a hash was saved, or "This payment expires too soon to send safely. **Start a new payment**" |
| Always | **View transaction <hash>** link once a hash exists | **Payment history** |

- **Errors** (inline red):
  - Invalid amount format; amount out of range; "Choose a wallet to pay from."
  - Expired payment; no browser wallet extension; "You rejected the transaction…".
  - Not enough USDC (shows what the wallet holds versus what's needed).
  - The Beryva wallet isn't on this device; the Beryva wallet locked.
  - Too many open payments; the API's verification failure reasons.
- **Live:** while a payment is Submitted, the page re-checks it about every 10 seconds (longer if the server asks) for up to 10 minutes, then pauses.
- **Security-sensitive:** **highly** (moves funds; signing in an extension or in the Beryva wallet).

### Area: System pages

#### Page not found (any unknown URL; unknown or private items)
- **Shows:** the content described in A. **Who:** everyone. **Security-sensitive:** no. It deliberately doesn't say whether a private item exists.

#### Error page (any route whose data fails to load)
- **Shows:** the content described in A, with **Try again** reloading the section. **Security-sensitive:** no.

### Area: Mobile app (`apps/mobile`)

#### Home (placeholder): Expo app entry
- **Who:** anyone (no sign-in exists in mobile).
- **Shows:** "Beryva", "Connect. Build. Belong.", and the grey text "Phase 1 — foundation shell", centred on a near-black background with a light status bar.
- **Actions, states, dialogs, live updates:** none. No navigation header (the stack header is hidden).
- **Note:** the mobile app has no real screens. Its own code comment says tab navigation (Home / Communities / Wallet / Notifications / Profile) is planned but not built.
- **Security-sensitive:** no.

---

## C. FLOWS

Beryva has **no chat, messaging, calls or notifications**, so none of those flows exist.

1. **Sign up and onboard:**
   1. Home → **Get Started**.
   2. Sign up (name, username, email, password).
   3. Create your profile (avatar URL, bio, or Skip).
   4. Choose your interests → **Finish**.
   5. Home (signed in).
2. **Verify email:** the user opens the emailed link → Verify email (automatic) → **Continue** → Home. No email is actually sent today; there's no "resend" in the UI.
3. **Log in:** Home → **Log In** → Log in → Home.
4. **Forgot password:**
   1. Log in → **Forgot password?**
   2. Forgot password (email) → "Check your email".
   3. The user opens the emailed link → Reset password → Log in (no success message).
5. **Log out:** Home → **Log out** (the only place). The Beryva wallet locks.
6. **Session expiry:** while the user is on any signed-in page, the session ends → redirected to Log in.
7. **Discover and join a community:** Home (Your Communities → Discover) or Communities → search → Community → **Join** → the Feed composer appears.
8. **Create a community:** Communities → **Create Community** → Create a community → Community (as owner).
9. **Post and comment:** Community (Feed) → write → **Post** → the post card → Post page → write a comment → **Comment**.
10. **Edit or delete a post:** Post page (author) → **Edit** → **Save**; or **Delete** → Communities.
11. **Manage a community:**
    1. Community → **Manage** → Community settings.
    2. Edit the details → **Save**; change roles or remove members.
    3. Owner: **Delete this community** → Communities.
12. **Create an event:** Events → **Create Event**, or Community (Events tab) → **Create Event**, which pre-selects the community → Create an event → Event.
13. **Register for an event:** Events or a Community → event card → Event → **Register** (later **Unregister**).
14. **Edit or cancel an event:** Event (host) → **Edit event** → Edit event → **Save changes** → Event; or **Cancel event** → Event, showing the cancelled banner.
15. **Connect an external wallet:** Home → Manage wallets → Wallets → **Connect EVM Wallet** or **Connect Solana Wallet** → the browser extension (connect, then sign the message) → the wallet appears in Connected wallets.
16. **Create the Beryva wallet:**
    1. Wallets → **Create wallet**.
    2. Set the wallet password.
    3. **Reveal recovery phrase** → write it down → **I've written it down**.
    4. Confirm 3 words → the wallet is ready, unlocked, and linked to the account.
17. **Restore the Beryva wallet on a new device:** Wallets → **Restore from recovery phrase** → enter the phrase and a new password → ready and unlocked.
18. **Unlock and lock:** Wallets (Locked) → wallet password → **Unlock wallet**. Then **Lock now**, or it auto-locks after 10 minutes idle or on log-out.
19. **Send from the Beryva wallet:** Wallets → **Send** tab → asset, recipient, amount → **Review** → (unlock if needed) → **Confirm and send** → Sent, with live status → **Send another**.
20. **Receive into the Beryva wallet:** Wallets → **Receive** tab → copy the address (or **Copy** in the header).
21. **Pay with the Beryva wallet:**
    1. Payments → **New payment** (the Beryva wallet is pre-selected).
    2. Asset and amount → **Create and send**.
    3. Review → (unlock if needed) → **Confirm and send**.
    4. Recording → Tracking (live) → Confirmed, or Failed.
22. **Pay with an external wallet:** New payment → choose the external address → **Create and send** → the browser extension approval → Recording → Tracking → Confirmed or Failed.
23. **Resume an unfinished payment:** Payments → **Continue** on a Pending card → New payment (resume) → **Send transaction**.
24. **Recover a stuck payment:**
    - Payments → **Retry submit**, when a sent transaction wasn't recorded.
    - Or **Re-check** on a Submitted card.
    - Or **Transaction replaced?** → paste the new hash → **Save**.
25. **Disconnect a wallet:** Wallets → **Disconnect** → inline warning → **Yes, disconnect**.
26. **Remove the Beryva wallet from this device:** Wallets → **Remove wallet from this device…** → type REMOVE → **Remove wallet from this device**.

---

## D. REUSABLE COMPONENTS

| Component | Where defined | Used on | Description |
|---|---|---|---|
| **Button** | `packages/ui/src/button.tsx` | everywhere | Rounded (`md`), medium-weight small text, padding 16×8px. Variants: **primary** (purple fill, white text), **secondary** (dark grey fill), **ghost** (transparent, grey hover), **destructive** (red fill). Disabled = 50% opacity. `buttonClassName()` gives a link the same look (used for Get Started, Create Community, Continue, …). |
| **Text link** | inline classes | everywhere | Purple text, underline on hover. Secondary links are grey and turn purple on hover. |
| **TextField** | `apps/web/src/components/text-field.tsx` | most forms | Small grey label above a dark input with a thin dark border; the border turns purple on focus. Textareas and selects are hand-written with the same look. |
| **Toggle chip** | inline (onboarding, profile) | interests | Pill: unselected = grey outline, selected = solid purple. Announced as a pressed toggle to screen readers. |
| **Option card (radio)** | inline (create community) | visibility choice | A bordered card with a radio, label and description; the selected card gets a purple border and tint. |
| **AuthCard** | `components/auth-card.tsx` | sign-up, log-in, forgot, reset, verify, onboarding | Centred, max-width ~384px, dark translucent card with a border, title and subtitle. |
| **Content card / panel** | inline | communities list, posts, payments, wallet | Rounded `lg`, dark border, near-black translucent fill, padding 16px. |
| **Danger panel** | inline | settings, edit event | Red-tinted border and background, red heading. |
| **Warning box** | inline | recovery phrase | Yellow border, dark yellow tint, light yellow text. |
| **PostCard** | `components/post-card.tsx` | community feed | Avatar (or initial), author link, time, text (links to the post), "<n> comments". |
| **EventCard** | `components/event-card.tsx` | events list, community events | Title, date range (smart same-day format), location or "Online" · community, "<n>/<cap> going", "Hosted by <name>". |
| **Avatar** | inline, repeated | posts, comments, members, attendees, profile | A round image, or the first letter on a grey circle. Sizes 28, 32, 36 and 64px. No shared component. |
| **Badge / chip** | inline | visibility, roles, categories, interests | Small rounded-full outline pill with grey text. |
| **PaymentStatusBadge** | `components/payment-status-badge.tsx` | payments | Pill: Pending (grey), Submitted (yellow), Confirmed (green), Failed (red). |
| **Lock badge** | inline (wallet) | wallet | Unlocked (green outline) or Locked (grey outline). |
| **Tabs** | inline | community (4 tabs), wallet (Receive/Send) | Text tabs on a bottom border; the active tab has a purple underline. Only the wallet tabs are accessible as tabs (keyboard arrows). |
| **Search field** | inline | communities, events | Full-width input; submits on Enter (no button). |
| **Member / attendee row** | inline | community members, event attendees, settings | Avatar, name link, @username, and a role chip or role dropdown. |
| **Recovery-phrase grid** | inline (create wallet) | wallet | A 3-column grid of 12 numbered word tiles. |
| **Definition list (review)** | inline (send form) | wallet send | Two-column label/value list (To, Amount, Network fee). |
| **Inline message** | pattern | everywhere | Red text for errors, green for success, grey for progress. No icons. |
| **PageLoading** | `components/page-loading.tsx` | protected and detail pages | Centred grey "Loading…". |
| **Load more** | pattern | lists | A secondary button below a list. |
| **HomeCta**, **MyCommunities** | `components/home-cta.tsx`, `components/my-communities.tsx` | home | The auth-aware button row and the "Your Communities" list widget. |
| **In-app wallet pieces** | `components/in-app-wallet/*` | wallet, new payment | `InAppWalletPanel`, `CreateWallet`, `RestoreWallet`, `UnlockForm` (also reused inside New payment and Send), `SendForm`. |

The UI has no icons, illustrations, images (other than user avatars), skeleton loaders, spinners, tooltips or menus.

---

## E. CURRENT LOOK

- **Styling setup:** Tailwind CSS **3.4** with PostCSS and Autoprefixer. A shared preset lives at `packages/config/tailwind.preset.ts`, with `darkMode: "class"`. There are no CSS modules and no component library. The global stylesheet `apps/web/src/app/globals.css` contains only the Tailwind layers plus the body colours.
- **Theme:** **dark only**. `<html class="dark">`, `color-scheme: dark`, and there's no light theme, no theme switch, and no `dark:` variants in use.
- **Colours in use:**

| Role | Value |
|---|---|
| Page background | `#0a0a0f` (near-black) |
| Default text | `#f5f5f7` |
| Brand (buttons, links, focus, accents, selected chips) | `#7C3AED` purple, text on it `#FFFFFF` |
| Surfaces | Tailwind `neutral-900` (often 50% opacity), `neutral-950` |
| Borders | `neutral-800` (default), `neutral-700`, `neutral-600` on hover |
| Secondary text | `neutral-300`, `neutral-400`, `neutral-500` |
| Error / destructive | `red-400` text, `red-600` buttons, `red-800`/`red-900` borders, `red-950` tint |
| Success | `green-400` text, `green-700` borders |
| Warning | `yellow-400`/`yellow-500` text, `yellow-700` border, `yellow-950` tint, `yellow-200` text in the warning box |

- **Radius tokens:** `lg` 0.75rem (cards), `md` 0.5rem (buttons, inputs), `sm` 0.375rem; `rounded-full` for pills and avatars.
- **Typography:** **no custom font** (the browser default sans-serif); monospace for wallet addresses.
  - Sizes: `text-5xl` bold (the home headline), `text-3xl` bold (page titles), `text-2xl` (card titles), `text-lg` (section headings), `text-sm` (body and forms), `text-xs` (meta).
- **Layout widths:** single centred column: `max-w-xl` (forms, wallet, payments), `max-w-2xl` (profile, post, event, settings), `max-w-3xl` (lists, community), `max-w-sm` (auth card), `max-w-md` (home widgets). Vertical page padding is `py-16`.
- **Focus styling:** inputs change border to purple on focus; buttons and links use the browser's default focus outline.
- **Mobile app look:** inline React Native styles: background `#0a0a0f`, white title, brand purple `#7C3AED` subtitle, grey `#8a8a8f` small text, and a light status bar.
- **Planned:** a full visual redesign after the merge. UI copy (including em-dashes in some messages) was intentionally left as is for it.
