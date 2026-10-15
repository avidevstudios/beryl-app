# Beryl with Beryva: design spec and build instructions

For the Claude (or developer) that builds the UI. Read this together with `DESIGN_BRIEF.md`, which lists every screen, state, flow and open question. This file adds the visual system, the layouts per device, and the rules the designs follow. The visual mockups are in the canvas named "Beryl screen designs" (9 artboards: 6 phone, 1 tablet, 2 laptop).

Where this file and `DESIGN_BRIEF.md` disagree about looks, this file wins. About behavior and copy, the brief wins.

---

## 1. How to use this file

1. Build the tokens first (section 3), then the app shell and navigation (section 7), then shared components (section 8), then screens.
2. Nine screens are designed. Every other screen in the brief gets built from the same components and rules. Do not invent a new look for them.
3. Mockup content is sample content: names, counts, amounts, the wallet address, the 12 words. None of it ships. Every number comes from real data. The recovery words come from the real generated phrase.
4. If something is unclear or an open question blocks you (section 12), ask the owner. Do not guess on money screens.
5. Use the existing stack (the brief says Beryl uses lucide icons). Map the tokens below onto it as CSS variables.

---

## 2. Decisions already made by the owner

- One app, one brand. Charcoal and orange replace Beryl's old blue (`#03498F`) and Beryva's old purple (`#7C3AED`) everywhere. The old colors were only test colors.
- "Beryva" stays as the name of the money section and the wallet.
- Dark is the default. A full light mode is required. The theme applies to Beryva screens too. Full-screen overlays (call, status viewer, video player) stay dark in both themes.
- Glass is used only on the bottom tab bar, floating cards, and call and video controls. Never on chat bubbles, forms, feeds, or any wallet, send or payment screen.
- The Beryva home page (new) is built as designed.
- Navigation: 5 main areas (Chats, Status, Calls, Channels, Beryva). Groups are a filter inside Chats. Routes as proposed: `/beryva`, `/beryva/wallet`, `/beryva/payments`, `/beryva/payments/new`.
- Sign-in is Beryl's email code only. Sepolia testnet only. ETH and USDC only.

---

## 3. Design tokens

### 3.1 Color (all pairs below were computed, not eyeballed)

| Token | Dark | Light |
|---|---|---|
| `--bg` | `#1C1C1E` | `#F6F4EF` |
| `--surface` | `#26262A` | `#FFFFFF` |
| `--surface-raised` | `#3A3A40` | `#EDEAE2` |
| `--border` (decorative dividers, card edges) | `#3A3A40` | `#E2DED6` |
| `--border-control` (inputs, outline buttons, chips) | `#75757C` | `#8A8A90` |
| `--text` | `#F2F0EB` | `#1C1C1E` |
| `--text-muted` | `#A1A1A8` | `#6B6B72` |
| `--accent` (fills: buttons, badges, active dots) | `#F26B1D` | `#F26B1D` |
| `--accent-hover` | `#FF8040` | `#FF8040` |
| `--accent-pressed` | `#E4600F` | `#E4600F` |
| `--accent-text` (orange used as text, links, active tab) | `#F26B1D` | `#B8460A` |
| `--on-accent` (text on orange fills) | `#1C1C1E` | `#1C1C1E` |
| `--success` | `#3FB950` | `#1F7A3A` |
| `--warning` | `#F2B01D` | `#8A5A00` |
| `--danger` | `#F25C54` | `#B3261E` |
| `--bubble-sent-meta` (time, ticks on orange bubble) | `#3B1A08` | `#3B1A08` |

Measured contrast (WCAG ratios):

| Pair | Ratio |
|---|---|
| Dark: text on bg / on surface | 14.9 / 13.2 |
| Dark: muted on bg / on surface | 6.6 / 5.9 |
| Dark: orange text on bg / on surface | 5.6 / 4.9 |
| Dark text `#1C1C1E` on orange fill | 5.6 |
| Sent-bubble time and quote text on orange | 5.2 |
| Dark: success / warning / danger on surface | 5.9 / 7.9 / 4.6 |
| Light: text on bg | 15.5 |
| Light: muted on bg / on white | 4.8 / 5.3 |
| Light: `#B8460A` text on white / on bg | 5.4 / 4.9 |
| Light: success / warning / danger on white | 5.4 / 5.9 / 6.5 |
| Control borders vs page (needs 3:1) | dark 3.7 vs bg, 3.3 vs surface; light 3.5 vs white, 3.2 vs bg |

Rules that come from those numbers:
- Orange as text on a light background must be `#B8460A`, never `#F26B1D` or `#D9560F` (those are 2.9 and 4.0 on white).
- Text on orange is always dark `#1C1C1E`, never white.
- Do not put muted text on `--surface-raised` (4.4 in dark). Use `--text` there.
- Input borders, outline buttons and chips use `--border-control`. The softer `--border` is only for dividers and card edges, because it is under 3:1.
- Never use opacity to make muted text. Use the tokens.
- Status never relies on color alone: every badge carries a word (Confirmed, Submitted, Failed, Pending, Locked, Unlocked). Missed calls and failed messages also get an icon or word.
- Do not use the old warning orange for text, and do not use purple anywhere.

### 3.2 Focus ring

2 px ring in `--accent-text` with a 2 px offset on every interactive element, both themes. On the dark full-screen overlays use a white ring. It must be visible on keyboard focus for hover-only controls too (chat-row mute button, message menu button). Focus stays trapped inside dialogs and overlays and returns to the trigger on close.

### 3.3 Typography

- Headings: **Bricolage Grotesque**, weight 500 only. Page title 30 to 36 px, section title 20 to 22 px, line-height 1.2.
- Body and UI: **Instrument Sans**, weights 400 and 500 only. Body 16 px, line-height 1.5. Secondary text 14 px. Smallest text 12 px (timestamps, badges, tab labels). Nothing below 12 px.
- Addresses, hashes and recovery words: system monospace (`ui-monospace, Menlo, Consolas, monospace`).
- Sentence case everywhere. No ALL CAPS headings. The one exception: the typed confirmation word `REMOVE`.
- Load both fonts for real (the old brief found Inter named but never loaded). Self-host or use Google Fonts with `font-display: swap`.

### 3.4 Shape, spacing, elevation

- Radius: cards 12 px, glass cards 16 px, buttons and inputs 8 px, chips 22 px (pill), floating tab bar 24 px, bubbles 16 px with a 4 px corner on the tail side, avatars full circle.
- Hairlines are 0.5 px. Use borders for separation. No heavy drop shadows.
- Spacing base 4 px. Screen gutter 20 px on phone, 24 px on laptop lists, 56 px page padding for Beryva on laptop.
- Minimum tap target 44 x 44 px (rows, icon buttons, chips, tab items).
- Avatars: 40 / 44 / 48 / 96 px. Online dot 12 px, `--success`, 2 px ring in page color.

---

## 4. Glass

```css
.glass {
  background: rgba(255, 255, 255, 0.08);            /* dark */
  border: 0.5px solid rgba(255, 255, 255, 0.18);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
}
[data-theme="light"] .glass {
  background: rgba(28, 28, 30, 0.06);
  border-color: rgba(28, 28, 30, 0.14);
}
@media (prefers-reduced-transparency: reduce) {
  .glass { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass { background: var(--surface); }
}
```

Use on: the phone bottom tab bar (floating, 16 px from the edges and bottom, 68 px high, radius 24), floating cards, and the call and video control bars.
Do not use on: chat bubbles, message lists, forms, the feed, the wallet, send, receive, review, recovery phrase and payment screens, dialogs holding money or security content.
Glass only reads when something moves or sits behind it, so the tab bar floats over the scrolling list. If a glass element has nothing behind it, make it solid.
The bar needs a solid fallback on low-end Android (blur on scrolling video can lag). Keep the blur at 14 px, and allow a user setting to turn it off.

---

## 5. Grain

A static noise overlay, 5 to 7 percent in dark, about 5 percent in light, `pointer-events: none`, fixed behind content. The mockups use a live SVG `feTurbulence` (base frequency 0.9, 2 octaves, desaturated). **In production, do not run `feTurbulence` live on every page.** Generate one 200 x 200 px noise PNG once and tile it:

```css
body::before {
  content: ""; position: fixed; inset: 0; pointer-events: none; z-index: 0;
  background-image: url(/noise.png); background-size: 200px 200px; opacity: 0.06;
}
```

Never put grain over text-heavy reading surfaces if it lowers contrast in testing, and never over the recovery phrase grid or the review screen text if it affects legibility. Provide a switch to disable it.

---

## 6. Orange discipline (what makes it pop)

- Orange is about 10 percent of any screen: the one primary button, active tab and active nav item, unread badges, links, key highlights.
- One primary orange button per screen. Everything else is outline or ghost.
- No orange backgrounds for large areas. No glowing orange blobs. No gradients or gradient text.
- Own your logo and icon: a plain orange tile with a letter or your own mark. Do not use a fox, fox-like shape, or anything resembling MetaMask's logo, because MetaMask is also orange. The wallet icon is generic.

---

## 7. Layout and navigation per device

Breakpoints: phone under 640 px, tablet 640 to 1023 px, laptop 1024 px and up. Design checks at 360 px wide with no sideways scroll.

### Phone
- Bottom glass tab bar, 5 items, icon plus text label always: Chats, Status, Calls, Channels, Beryva. Active item in `--accent-text`. Badges: unread count on Chats (needs a new total, brief question 8), a dot on Status when there are unseen updates.
- Top bar on main screens: page title, Search, Notification bell (count badge), avatar button (opens a sheet: Your profile, Settings, Theme, Log out).
- Chat screens: tab bar hidden, back arrow, composer above the keyboard, bubbles up to 85 percent width.
- Hide the tab bar in: chat, group chat, group info, settings sub-pages, wallet create and restore, send review, new payment.
- Dialogs are bottom sheets. The notification panel is a full-width sheet. Video comments are a sheet.

### Tablet (designed at 834 x 1112)
- Left rail 88 px: logo tile, 5 items (icon above label, 64 px tall), notifications and avatar at the bottom.
- Chats: list pane 300 px, conversation fills the rest.

### Laptop (designed at 1440 x 900)
- Left sidebar 240 px: logo and name, 5 items (icon + label, 44 px tall, active row on `--surface` with orange text), Search and Notifications below a divider, account row at the bottom (opens Settings, theme, Log out).
- Chats: list pane 360 px, conversation fills the rest (two-pane). Settings can use the same two-pane pattern.
- Beryva pages: one readable column, max width 640 px (forms 576), left aligned in the content area.

### Beryva section
- Tab row (segmented control): Home, Wallet, Payments. Selected segment is a filled neutral (`--text` background, `--bg` text), not orange.
- Beryva home shows: testnet notice, wallet card (state badge, address with copy, ETH and USDC balances, Refresh balances), Receive and Send (outline), New payment (the one orange button), Linked wallets row, Latest payments (amount, date, status badge), See all payments.

---

## 8. Components (rules)

**Buttons.** Primary: orange fill, dark text, 48 px high, 8 px radius. Secondary: transparent, 0.5 px `--border-control`, `--text`. Ghost: text only in `--accent-text`. Destructive: `--danger` text or outline, with a confirm step. Loading shows a spinner and a verb ("Sending…"). Avoid disabled buttons that give no reason; show a message instead (disabled "I've written it down" until the phrase is revealed is the allowed exception).
**Inputs.** 44 px high, 8 px radius, `--surface` fill, 0.5 px `--border-control`. Placeholder uses `--text-muted`. Password, code (6 digit), phone, amount-with-asset and address (monospace) variants.
**Chips and filters.** 44 px high pills. Selected chip is a filled neutral (`--text` on `--bg`), unselected is outlined with `--border-control`.
**Search field.** 44 px, search icon left.
**List row.** One base row: avatar 48, name 16/500, preview 14 muted, time 12, unread badge. 72 px high, 0.5 px bottom divider. Selected row on `--surface`. Used for chats, notifications, people, members, devices, calls, status people, wallets.
**Badges.** Count badge: orange fill, dark text, min 20 px. Muted chat badge: `--surface-raised` with `--text`. Status badge: outlined pill with colored text and a word: Pending (muted), Submitted (warning), Confirmed (success), Failed (danger). Lock badge: Locked / Unlocked with a lock icon and a word.
**Notice and warning boxes.** `--surface` fill, 0.5 px border (`--border`, or `--warning` for risk warnings), a triangle-alert icon in `--warning`, text in `--text`. No left-edge colored stripes.
**Bubbles.** Received: `--surface` with `--text`. Sent: orange with dark text, time and ticks in `--bubble-sent-meta`. Ticks: one check = sent, two checks = delivered, two bolder checks = read, so state is not carried by color. Failed shows an icon and "Failed. Tap to retry". Reaction emoji are user content and are allowed. Replies show a quote block inside the bubble. Typing shows three dots in a received bubble.
**Composer.** Attach button, 44 px pill input, orange circular send button. Strips above it for replying, editing and uploading.
**Review list (definition list).** Surface card with rows: From, To (monospace, wraps), Amount (large), Network fee. Followed by the irreversible warning, then "Confirm and send" (orange) and "Back" (outline).
**Recovery phrase grid.** 3 columns x 4 rows, each cell 44 px with a small muted index and a 16/500 word. Shown only after "Reveal recovery phrase". Never shown on a screen with a tab bar or any glass.
**Dialogs.** Bottom sheet on phone, centered on desktop. Every destructive action gets a confirm step (brief section 7.3), with the action named in the button ("Delete group", not "OK").
**Empty, loading, error.** One pattern each, with an icon, a title, one line of text, and a verb button. Skeletons for lists. Always design loading, empty, offline and error states.
**Icons.** Outline style, 1.75 px stroke, 20 to 22 px, muted by default and orange when active. One set (lucide). Never emoji as icons.

---

## 9. Money-screen rules (from the brief, with how the designs apply them)

1. Testnet notice on every money screen: Sepolia testnet only, test ETH and test USDC, never send real funds. No "Devnet" and no Solana.
2. Locked or Unlocked badge visible on every wallet screen. Locked must never look like an error. If an action needs the wallet while locked, the unlock form replaces the action buttons in place.
3. Review step before every send or payment: From, To, Amount, maximum network fee, "Transactions can't be reversed. Check the address.", then "Confirm and send".
4. Recovery phrase: hidden until revealed; 12 numbered words; warning that Beryl never sees or stores it and cannot recover it; "I've written it down" disabled until revealed; backup confirmed by entering 3 requested words ("Word #4"); "Show the phrase again" available. Wallet password is separate from sign-in, at least 10 characters, entered twice.
5. Device-bound wallet: show clearly when the wallet is not on this device, when the device holds a different wallet than the linked one, and that clearing browser data without the phrase loses it.
6. Removing the wallet needs the typed word REMOVE. Disconnect and remove-damaged-data also need confirm steps.
7. Addresses and hashes: monospace, full address available, copy action with "Copied" state, external "View transaction" link labelled as Etherscan.
8. Show limits before the user hits them if the owner approves (brief question 14): max 1 ETH and 1000 USDC per payment, max 5 open payments, 60-minute expiry, 3 confirmations.
9. Never show wallet addresses on public profiles, channels, chats or search results.
10. Auto-lock after 10 minutes idle and on sign-out. Session expiry also locks.
11. Incoming call overlays can appear over money screens. Proposed default: a compact banner instead of full-screen while the recovery phrase or a review is on screen (brief question 10, unconfirmed).
12. No glass, grain-heavy decoration or animation on these screens. Maximum contrast, solid surfaces.

---

## 10. Copy rules

- Sentence case. Plain, short, specific. Contractions are fine ("You're all set").
- No em dashes anywhere (use a period or a comma). Ellipsis only for in-progress states ("Sending…", "typing…").
- No emoji as icons (the brief lists the Beryl strings to replace: photo, deleted message, status quotes, "Say hello").
- Avoid: seamless, elevate, unleash, supercharge, empower, game-changer, cutting-edge, "please", "successfully".
- Do not call messaging "private" or "secure" in a way that implies encryption (messages are not end-to-end encrypted, brief question 15).
- Buttons are verbs, 1 to 3 words. Errors say what happened and what to do, in one sentence, with no raw exception text.
- One name each: "Beryl" (app), "Beryva" (money section), "Beryva wallet", "Payments".
- No fake content in anything that ships: no sample users, counts, testimonials or balances.

---

## 11. Accessibility checklist

- Text at least 4.5:1, icons and control borders at least 3:1, in both themes (tokens above already pass).
- Visible keyboard focus on everything, focus trapped and restored in dialogs and overlays.
- Real `<button>`, `<a>`, `<input>` with `<label>`. Icon-only buttons have `aria-label`. Decorative icons are `aria-hidden`.
- Tap targets at least 44 px. Honor reduced motion and reduced transparency.
- Status words, not color alone. Live regions for errors (`role="alert"`) and for tracking status updates.
- Test at 360 px, with 200 percent text zoom, on a slow connection, offline, and on at least one older Android phone (see Part 3 of the building guide).

---

## 12. Open questions (default used in the designs, still owner to confirm)

| # | Question | Default used |
|---|---|---|
| 1 | One brand color | Decided: orange everywhere. Name "Beryva" kept. |
| 2 | Theme on money screens | Decided: follow the user's theme. |
| 3, 4 | Interests and Beryva profile data | Not designed. Ask the owner before adding anything. |
| 5, 12 | Navigation and routes | Decided as proposed. |
| 6 | What payments are for | Not designed. The New payment screen needs a description or recipient name from the owner. |
| 7 | External wallets on phones | Not designed. Suggest hiding "Connect EVM wallet" on phones where no extension exists, or explaining why. |
| 8 | Notification and badge for payments | Not designed. Suggest confirmed or failed payments appear in the bell. |
| 9 | Wallet entry in Settings | Suggested: a "Beryva wallet" row, "n connected wallets". |
| 10 | Calls over money screens | Suggested compact banner (section 9, item 11). |
| 11 | Beryva home | Decided: built. |
| 13 | Legal pages and consent | Not designed. Treat as a launch blocker (see Part 1 of the building guide). |
| 14 | Limits up front | Suggested: show them. |
| 15 | Tagline | Not decided. Avoid "private" and "secure". |
| 16 | No SMS provider, no TURN server | Label phone verification and calls as limited until fixed, or hide them. |
| 17, 18 | Help page, favicon, app icon, share image | Not designed. Owner to supply or request. |

---

## 13. Not yet designed (build from the rules above)

Sign-in and onboarding, group chat, group info, invite join page, Status list and viewer, Channels feed, channel profile and video player, Calls history and the call overlay, Search, profiles, Followers and Following, Notifications, all Settings pages, the Wallet page and every in-app wallet state (no wallet, not on this device, password, confirm backup, restore, damaged data, locked, send form, sent, remove), Payments list, New payment and every phase, error and 404 pages, empty and loading states.

For each, follow the brief's screen entry for data, actions and states, and this file for how it looks. For full-screen overlays (call, status viewer, video player) use a dark overlay palette in both themes, 56 px round controls, and glass control bars.

---

## 14. Build order and checks

1. Tokens, fonts, theme switch (light, dark, system), grain, glass utility.
2. App shell: phone tab bar, tablet rail, laptop sidebar, top bars, avatar menu.
3. Shared components: buttons, inputs, chips, rows, badges, notice boxes, dialogs, empty and error states.
4. Chats list, chat, group chat (live data).
5. Beryva: home, wallet states, send, payments.
6. Remaining areas: Status, Calls, Channels, People, Notifications, Settings.
7. Passes: contrast test in both themes (automated plus a manual look), keyboard-only walk-through, 360 px check, destructive-action confirm steps (brief 7.3), copy scan for em dashes and banned words, real device test.
8. Before launch: run Parts 1 and 3 of the building guide (legal documents, store requirements, payment edge cases, analytics).

When in doubt: quieter, flatter, more contrast. If a screen looks like a generic dark dashboard with purple gradients, something went wrong.
