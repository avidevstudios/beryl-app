# Beryl and Beryva integration plan

Owner decisions, recorded 2026-10-15. These are decisions, not proposals. Change them only when the owner says so.

Background reading: `docs/integration/BERYVA_HANDOFF.md` (what Beryva is, from its code), `docs/integration/BERYVA_CONTEXT.md` (why it was built that way), `docs/integration/BERYVA_UI_INVENTORY.md`, `docs/UI_INVENTORY.md`, `docs/DESIGN_BRIEF.md`, `docs/design/DESIGN_SPEC.md` and `docs/LEGAL_AND_LAUNCH_CHECKLIST.md`.

## 1. One app

- Beryva's wallet and payment features are rebuilt inside Beryl. They use Beryl's sign-in, sessions, database layer (Mongoose models and services), rate limiter, realtime (Supabase) and uploads (Cloudinary).
- Beryva's tested web3 code (`packages/web3`: chains, assets, vault crypto, transfers, and the payment verification rules) comes across with its tests. Every file is reviewed and adapted to Beryl's structure. Nothing is copied blindly.
- Not brought over: Beryva's Express API, password sign-in (sign-up, log-in, verify-email, forgot and reset password, refresh tokens), Socket.IO, the Expo mobile app and the demo contracts (`Counter.sol`, the empty Solana program).
- The Beryva repository (`C:\Users\USER\Desktop\beryva`) stays untouched. It is a reference only. Nothing in this repo reads from or writes to it.

## 2. Sign-in

Everyone signs in with Beryl's email-code sign-in. There is no password sign-in.

## 3. Beryva access and the Beryva lock

- Users sign in to Beryl normally, then open their Beryva account inside the app as a separate step.
- Beryva has its own lock: a wallet PIN or a passkey. It is separate from the Beryl session.
- The lock is required to enter the money area and to confirm every send.
- Wallet keys are encrypted with a key derived from that lock, never with the session alone.
- A stolen Beryl session must not be able to move money.

## 4. Left out for now

- Beryva events. Communities are decided (section 12): rebuilt on Beryl's stack as a Community tab in Channels in phase C-2.
- Beryva's own posts and comments: Channels posts and comments cover them.
- Solana. EVM only.

## 5. Naming

The money section is called "Beryva" inside Beryl.

Owner decision, 2026-10-15: the money area shows as **"Wallet"** in the navigation (phone tab bar, tablet rail, desktop sidebar) and opens `/wallet`. Beryva stays the product name inside it ("Beryva wallet", Beryva home). The navigation order is Calls, Status, Channels, Chats, Wallet; the app still opens on Chats after sign-in. The route lives in its own group, `app/(app)/(beryva)/`, with its components in `components/beryva/`. Until phase I-3 it is a holding screen with no money code.

## 6. Isolation

- At launch, the money area is served on its own subdomain, isolated from the social app.
- Until then, all money code lives in its own route group and its own folders, so it can be split out cleanly. No money code is mixed into social features' files.

## 7. Networks

Sepolia testnet only, until both of these are done in Phase 16:
1. a mainnet review, and
2. an independent security review of the wallet key handling.

## 8. Payments and swaps (phase I-5)

- Send to any wallet address, inside or outside Beryl.
- Picking a Beryl user or username only fills in their address.
- Coin-to-coin swaps are part of I-5 if a swap service works on Sepolia. If none does, swaps move to a later phase.

## 9. Naira phase (later, licensed providers only)

- A unique naira account number per user, deposits from any Nigerian bank, withdrawals to the user's bank, and conversion between coin, USD and naira.
- Needs an SEC-registered crypto partner, a CBN-licensed payments provider, and legal review.
- Nothing is built for it yet.

## 10. Phase order

| Order | Phase | Scope |
|---|---|---|
| 1 | I-1 | Record this plan; upgrade to Next 15 and React 19 |
| 2 | I-2 | Security headers and CSP |
| 3 | D-1 | Design foundation from the design spec: tokens, fonts, themes, glass, grain, navigation shell, shared components |
| 4 | C-1 | Channels as a full-screen TikTok-style feed, with photo posts (section 12) |
| 5 | C-2 | A Community tab in Channels, built like X Communities (section 12) |
| 6 | I-3 | Web3 core and wallet linking |
| 7 | I-4 | In-app wallet with the separate Beryva lock |
| 8 | I-5 | Payments and swaps |
| 9 | D-2 | Redesign of all remaining screens, plus confirm steps for destructive actions |
| 10 | 16 | Launch prep, also: mainnet review, wallet security review, email for the combined product, legal advice for money features |
| 11 | Naira | Naira accounts through licensed providers |

The order above was changed by the owner on 2026-10-15: C-1 and C-2 come before I-3.

## 11. Rules that apply to every integration phase

- the build tooling makes no git writes. The owner commits and pushes (see `CLAUDE.md`).
- `docs/LEGAL_AND_LAUNCH_CHECKLIST.md` is the owner's checklist. Every phase follows it and reports against it.
- The design spec in `docs/design/` is the source of truth for looks.

## 12. Channels (owner decisions, 2026-10-15)

- **C-1:** Channels becomes a full-screen TikTok-style feed: Following and Explore tabs (Explore opens by default), one post per screen, sound on, and photo posts (1 to 10 photos) next to videos.
- **C-2:** a Community tab inside Channels, built like X Communities. Beryva's communities idea is rebuilt there on Beryl's stack (sign-in, database layer, realtime, uploads), not copied from Beryva. This replaces "communities: decide later". Beryva's events stay out for now.
- New phase order: C-1, C-2, then I-3, I-4, I-5, D-2, Phase 16, Naira (section 10).

### Status (2026-10-15)

- C-1 is done (commit `a232199`).
- C-2 is built: the Community tab in Channels, on Beryl's sign-in, database layer, rate limiter, uploads and notifications. Nothing was copied from Beryva; its notes were read for ideas only (for example, a community you can't see answers "not found" instead of revealing it exists). How it works: `docs/communities.md`.
- Next: **I-3**, the Beryva web3 core and wallet linking.

### I-3: web3 core and wallet linking (2026-10-16)

- Built: Sepolia-only chain config, the test USDC token, address and amount helpers (reviewed from Beryva's `packages/web3`, with their tests), server-side balance reads through a server-only RPC URL, the "Open your Beryva wallet" step, and linking outside wallets with Sign-In with Ethereum (EIP-4361, including smart-contract wallets). How it works: `docs/beryva.md`.
- **The Beryva lock arrives in I-4.** The separate wallet PIN or passkey (section 3) comes with the in-app wallet in phase I-4, because that's the first time Beryl holds anything that can move money (the encrypted in-app wallet key).
- **Linked outside wallets can't be moved by Beryl.** In I-3 Beryl only stores a linked wallet's public address. Every action on it needs the owner's own wallet (MetaMask, a phone wallet) to sign, so a stolen Beryl session can see addresses and test balances but can't move anything. Linking and unlinking send an in-app and email security alert.
- Switch: `BERYVA_ENABLED` (server-only) turns the money area on or off.
