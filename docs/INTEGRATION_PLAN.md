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

- Beryva communities, posts, comments and events (decide later).
- Solana. EVM only.

## 5. Naming

The money section is called "Beryva" inside Beryl.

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
| 4 | I-3 | Web3 core and wallet linking |
| 5 | I-4 | In-app wallet with the separate Beryva lock |
| 6 | I-5 | Payments and swaps |
| 7 | D-2 | Redesign of all remaining screens, plus confirm steps for destructive actions |
| 8 | 16 | Launch prep, also: mainnet review, wallet security review, email for the combined product, legal advice for money features |
| 9 | Naira | Naira accounts through licensed providers |

## 11. Rules that apply to every integration phase

- the build tooling makes no git writes. The owner commits and pushes (see `CLAUDE.md`).
- `docs/LEGAL_AND_LAUNCH_CHECKLIST.md` is the owner's checklist. Every phase follows it and reports against it.
- The design spec in `docs/design/` is the source of truth for looks.
