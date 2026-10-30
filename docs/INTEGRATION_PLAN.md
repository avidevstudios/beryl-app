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
- ~~Solana. EVM only.~~ Changed by the owner on 2026-10-16: Solana (devnet) and Bitcoin (test network) join in I-4 (section 13).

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

Updated by the owner on 2026-10-16 (section 13): test networks only (Ethereum Sepolia, Solana devnet, a Bitcoin test network), and moving any of them to a real network is a pause point.

## 8. Payments and swaps (phase I-5)

- Send to any wallet address, inside or outside Beryl.
- Picking a Beryl user or username only fills in their address.
- Coin-to-coin swaps are part of I-5 if a swap service works on Sepolia. If none does, swaps move to a later phase.

## 9. Naira phase (later, licensed providers only)

- A unique naira account number per user, deposits from any Nigerian bank, withdrawals to the user's bank, and conversion between coin, USD and naira.
- Needs an SEC-registered crypto partner, a CBN-licensed payments provider, and legal review.
- Nothing is built for it yet.

## 10. Phase order

**Replaced on 2026-10-16 by the order in section 13.** The table below is kept as history.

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

## 13. Beryva as a real product (owner decisions, 2026-10-16)

These replace the parts of sections 4, 7, 8, 9 and 10 they contradict.

### Built fully, on test networks, with pause points

- Beryva is a real product, built in full on test networks.
- Before anything touches real money, there is a **pause point**. At each pause point the work stops and the owner consults (lawyers, licensed partners, security reviewers) before going further. The pause points are:
  1. real naira (accounts, deposits, withdrawals),
  2. P2P trading with real money,
  3. futures with real money,
  4. any mainnet wallet (Ethereum, Solana or Bitcoin).
- Nothing crosses a pause point without the owner's written go-ahead.

### Phase order

**Replaced on 2026-10-27 by section 14** (I-4 to I-7 and A-1 were built in this order).

| Order | Phase | Scope |
|---|---|---|
| 1 | I-4 | Beryva in-app wallet (non-custodial, one recovery phrase for all four assets) and the Beryva lock (passkey, PIN as fallback). Design: `docs/beryva-key-design.md` |
| 2 | I-5 | Send and receive, transaction history, crypto in chat |
| 3 | I-6 | Prices, portfolio, swap |
| 4 | I-7 | Naira accounts, KYC, buy and sell through partner sandboxes |
| 5 | A-1 | Admin console |
| 6 | I-8 | P2P marketplace with Beryva's own escrow contract on Sepolia |
| 7 | I-9 | Futures and leverage as Beryva's own on-chain protocol in Solidity: Chainlink prices, a liquidity pool, users trade from their own wallets |
| 8 | D-2 | Redesign of all remaining screens, plus confirm steps for destructive actions |
| 9 | Launch prep | Phase 16 hardening, mainnet review, independent wallet security review, legal review |

### Assets

All four arrive in I-4, all on test networks:

| Asset | Network |
|---|---|
| ETH | Ethereum Sepolia |
| USDC | Ethereum Sepolia (Circle's test USDC, as in I-3) |
| SOL | Solana devnet |
| BTC | Bitcoin test network (testnet or signet, see `docs/beryva-key-design.md`) |

This replaces "EVM only, no Solana" (section 4). Linked outside wallets (I-3) stay EVM only for now.

### I-4: the Beryva in-app wallet and lock (built 2026-10-16)

- Built from `docs/beryva-key-design.md` (approved 2026-10-16; the changes made while building are listed at its top). How it works: `docs/beryva.md`.
- Owner decisions: Bitcoin **signet**; "Show recovery phrase" again behind a fresh check with an alert every time; passkey relying party and origin are settings (`BERYVA_RP_ID`, `BERYVA_ORIGIN`), production must use the shared parent domain; Solana derivation written in-house with SLIP-0010's vectors; PIN per device; 5 minutes idle, 30 in total, 10 PIN tries, 72-hour start-over wait.
- **Launch blocker:** whether the server's PIN keys (the OPRF keys) must move into an HSM or a cloud KMS is decided at the mainnet pause point. Until then they are encrypted with `BERYVA_OPRF_KEY_ENCRYPTION_KEY`.
- **Launch blocker:** the money area moves to its own subdomain (section 6) before any mainnet; until then XSS anywhere on Beryl's origin could act on an unlocked wallet in the same browser.

### I-5: send, receive, history and crypto in chat (built 2026-10-17)

- Built: sending ETH, USDC, SOL and BTC from the Beryva wallet (to an address or a Beryl `@username`), the Beryva lock bound to each transaction, ETH and USDC sends from linked outside wallets, one history for all four assets with receipts, arrival notifications, and crypto in 1:1 and group chats with live payment bubbles. The passkey-without-PRF "gate" from I-4 is finished. How it works: `docs/beryva.md`.
- Section 8 still holds: send to any address, and picking a Beryl user only fills in their address. A person can turn off being found by username ("Let people send to me by username", on by default).
- Real test sends confirmed on all four networks (Sepolia ETH and USDC, Solana devnet, Bitcoin signet).
- **Owner decision needed:** ETH sent to a Beryva wallet from outside Beryl isn't in the history (plain RPC can't list incoming ETH; it shows in the balance). Listing it needs an indexer service (for example Alchemy's transfers API or Etherscan's), which is the owner's call.
- Swaps moved to I-6 (section 13), as planned.

### I-6: prices, portfolio and Beryva Swap (built 2026-10-22)

- Built:
  - the Alchemy indexer (owner decision) so ETH and USDC from outside Beryl show in history with arrival notifications, which settles the I-5 "owner decision needed"
  - a second provider for Bitcoin signet (mempool.space and Blockstream) and Solana devnet
  - CoinGecko prices (owner decision) in USD and NGN, cached and capped to the free plan
  - the portfolio on the wallet home and an asset page with a price chart
  - **Beryva Swap**, Beryva's own constant-product AMM (factory, pool, router) on Sepolia, with Foundry unit, fuzz and invariant tests and Slither
  - the Swap screen for ETH and USDC with the Beryva lock bound to each transaction (the USDC approval is its own step)
  - linked wallets swapping in their own wallet
- How it works: `docs/beryva.md`. Contracts, test results, static analysis and the audit list: `docs/contracts.md`.
- **Deployed on Sepolia (2026-10-22):** factory, router and the ETH/USDC pool, seeded and verified on Sourcify, with a real swap both ways. Addresses and hashes: `docs/contracts.md`. Verified on Sepolia Etherscan, and the live Alchemy and CoinGecko checks passed with the real keys (2026-10-22).
- **SOL and BTC swaps: coming later.** They live on other networks and need a cross-chain bridge, which is its own security question. They're shown as "Coming later".
- **Pause point:** Beryva Swap on any real network needs an independent professional audit first (`docs/contracts.md`, "What the professional audit must check").

### I-7: naira accounts, KYC, buying and selling with naira (built 2026-10-26)

- Owner decisions (2026-10-23): **Monnify** (real sandbox) for naira account numbers, deposits, the bank list, account name lookups and payouts; KYC **simulated** for now (Dojah later); crypto to and from naira **simulated** for now (Busha later, after company registration); each behind its own adapter interface so the real providers plug in later. Bought crypto is delivered, and sold crypto received, by a Beryva test-network treasury wallet (server-only key). USDT shows as "Coming later". `pdf-lib` approved for PDF statements. Reconciliation runs from an admin-protected route and `npm run naira:reconcile`.
- Built: KYC tiers 1 to 3 with limits in one config file; a naira account number per person with Copy and Share; deposits by signed webhook; Beryva's own append-only, double-entry naira ledger in kobo with idempotency keys and no negative balances under concurrency; transfers to Beryva users and payouts to Nigerian banks (name lookup before the review, fee shown), confirmed with the Beryva lock bound to the exact transfer; buying and selling USDC and BTC with a 60-second quote; naira on the wallet home and in the one history; CSV and PDF statements; velocity limits, a new-device cooling period and name matching; every naira movement in the audit log; "Sandbox" or "Simulated" on every naira screen. How it works: `docs/beryva.md`.
- The Beryva treasury is custodial by design (Beryva's own float) and test networks only. It needs test USDC, Sepolia ETH and signet BTC before buys can be delivered.
- **Pause point (real naira):** licensed partners (a CBN-licensed payments provider, an SEC-registered crypto partner), real KYC (Dojah), a legal review (including NDPA for identity data) and the owner's written go-ahead. Monnify's base URL is fixed to its sandbox in code, and a test fails if a live naira endpoint appears.

### A-1: the admin console (built 2026-10-27)

- Built: the console in its own route group (`/admin`, `/api/admin`) so it moves to its own subdomain at launch, with a strict CSP and noindex; admins only from the command line; roles owner, compliance, support and moderator, checked on the server; a fresh step-up (passkey or authenticator code) on top of the Beryl sign-in, 15 idle minutes; an append-only admin audit log with a reason for every change; four-eyes for ledger adjustments, unfreezing, raising limits and turning a kill switch back on; people, KYC review, moderation and takedowns, money operations, reconciliation and webhook replay, the disputes framework for I-8, kill switches, songs. How it works: `docs/admin.md`.
- Owner decision (2026-10-27): TOTP is written on Node's own crypto (no library), tested against the RFC 6238 and RFC 4226 vectors.
- Changed: Tier 3 KYC now waits for an admin; suspended and banned accounts can't sign in; community moderators can send a report to Beryl.
- Before real money: the console moves to its own subdomain with the money area, `ADMIN_SECRET_KEY` is set, and the first owner is granted from a trusted machine.

## 14. Beryva as a public Web3 showcase (owner decisions, 2026-10-27)

This replaces the phase order in section 13. The pause points in section 13 still hold.

### The goal

Beryva must show real Web3 engineering across Solidity and the EVM, Rust and Solana, and be **launched publicly on test networks** so Web3 engineers and recruiters can use it, read its contracts and programs, and see how it's built. Everything stays on test networks (Ethereum Sepolia, Solana devnet, Bitcoin signet) until the real-money pause points.

### New phase order

| Order | Phase | Scope |
|---|---|---|
| 1 | W-1 | Wallet login (Sign-In with Ethereum and Sign-In with Solana, no email needed) and on-chain usernames (name.beryl), a Rust/Anchor program on Solana devnet |
| 2 | W-2 | Creator tips and paid posts, as a Rust/Anchor program on Solana devnet and a Solidity contract on Sepolia, with posts stored on decentralised storage (IPFS) |
| 3 | I-8 | P2P marketplace with escrow written twice: Rust/Anchor on Solana devnet and Solidity on Sepolia |
| 4 | S-1 | Beryva split into its own app with a new name and launched publicly on test networks: a live link, open-source contracts and programs, public docs |
| 5 | DEMO | Demo mode with seeded demo accounts, and an automated walkthrough video of the whole product |
| 6 | D-2 | Redesign of all remaining screens, plus confirm steps for destructive actions |
| 7 | I-9 | Futures and leverage as Beryva's own on-chain protocol |
| 8 | Launch prep | Phase 16 hardening, mainnet review, independent security reviews, legal review |
| 9 | Pause points | Real money (naira, P2P, futures, any mainnet wallet), each only with the owner's written go-ahead |

### What changes

- **Solana programs in Rust (Anchor)** join the Solidity contracts. They live in their own workspace (`solana/`), with their own tests, and are deployed to Solana devnet. Their addresses go in `docs/contracts.md` next to Beryva Swap's.
- **Wallet login (W-1):** Beryl's email code stops being the only way in. A person can sign in with an Ethereum or Solana wallet alone. This changes the "sign-in is Beryl's email code for everyone" rule (section 13 and `CLAUDE.md`): email stays available, and can be added to a wallet-only account for recovery and notifications.
- **S-1 splits Beryva out** into its own app with a new name. Until then the "one app" rule holds, and money code stays in its own route groups and folders so the split is a move, not a rewrite. The admin console (A-1) moves with it.
- **DEMO** gives visitors seeded demo accounts so they can try everything without signing up, and an automated walkthrough video.

### W-2: creator tips, paid posts and IPFS (built 2026-10-29)

- Owner decisions (2026-10-29): **Pinata** for IPFS pinning (server-side, plain fetch); Rust crates `anchor-spl` and `litesvm-token` in `solana/` only.
- Built: Beryl Tips (Rust/Anchor, Solana devnet) and BerylTips / BerylPaidPosts (Solidity, Sepolia), the same non-custodial design with an optional fee (0 by default, capped at 5%); every post on IPFS; paid posts encrypted on IPFS and server-gated with on-chain proof; Tip, "Make this a paid post", "Unlock for X", the creator dashboard, notifications, history, the kill switch and a read-only admin page. How it works: `docs/beryva.md`. Contracts, tests, deployments: `docs/contracts.md`.
- **Paid posts are server-gated, not trustless**: only Beryl's server holds the key that opens the encrypted media, and it checks the chain for an access record. Said plainly in `docs/beryva.md`.
- Deployed with live runs: BerylTips and BerylPaidPosts on Sepolia (verified, 2026-10-29) and Beryl Tips on Solana devnet (2026-10-30); the first posts are pinned on IPFS. Addresses and transactions: `docs/contracts.md`.

### I-8: the P2P marketplace (built 2026-10-30)

- Owner decisions (2026-10-30): **dedicated throwaway arbiter keys** on both chains (`P2P_ARBITER_SOLANA_KEYPAIR`, `P2P_ARBITER_EVM_PRIVATE_KEY`), separate from the deployers, which stay the owners and set the arbiter at `init`; the running app never reads a deployer key. No new dependencies (`anchor-spl` and `litesvm-token` were approved in W-2).
- Built: Beryl Escrow (Rust/Anchor, Solana devnet) and BerylEscrow (Solidity, Sepolia), the same design: the seller locks the coins for one order, releases at any time; the buyer marks paid before the deadline; a refund after the deadline only if never paid; disputes after paid resolved only by the arbiter; money only ever to the seller, the buyer or the treasury; a fee of 0 by default, capped at 2% and fixed at funding. The marketplace in the app: ads, the market, orders with every step signed from the person's own wallet and moved on only by the escrow's own events, naira by bank transfer or the I-7 ledger, the order chat, private proof, ratings, disputes as A-1 cases signed by the arbiter key (four-eyes above ₦200,000), limits, the P2P kill switch and the audit log. How it works: `docs/beryva.md`.
- Deployed and verified on both chains and done live (happy path, timeout and refund, disputes either way). Addresses and transactions: `docs/contracts.md`.
- **The P2P real-money pause point** (section 13) holds: mainnet needs a multisig arbiter and owner, a written dispute policy, an audit of both escrows and the owner's written go-ahead.

### S-1: BitKorra (built 2026-10-30)

- Owner decisions (2026-10-30): the new name is **BitKorra** ("a bank app for crypto that you fully control"). **One codebase, two deployments** (`NEXT_PUBLIC_APP_BRAND`), both on Vercel's free plan, starting at `bitkorra.vercel.app` and Beryl's own `.vercel.app` address. **Beryl's Wallet hands off to BitKorra**: no keys, lock or money-moving API on Beryl's origin. **Names:** one registry, `.korra` on BitKorra and `.beryl` on Beryl, and the program authority holds `bitkorra` and `korra`. **Email:** no domain yet, Resend kept as it is; the landing page pushes wallet sign-in (and demo mode once DEMO is built); the steps to switch Resend to a domain are in `docs/DEPLOY.md`. **Error tracking:** Sentry with `@sentry/nextjs`. **The admin console** is served only by BitKorra. **Contracts:** a separate public repo, `bitkorra-contracts`, made by `scripts/export-contracts.sh` and pushed by the owner.
- This replaces section 1's "one app" and section 5's naming: Beryva is BitKorra's internal code name. Sign-in, sessions, the database layer, the rate limiter, realtime and uploads are still shared code, and the two apps share one database.
- **Section 6 (isolation) is met at the origin level:** the money area is a separate site. Its own custom subdomain comes with a domain (`docs/DEPLOY.md` section 11). Decide BitKorra's final address before many people use it: passkeys and device keys belong to one site.
- How it works: `docs/beryva.md`, "Phase S-1". Deploying: `docs/DEPLOY.md`.
- Public repo: https://github.com/avidevstudios/bitkorra-contracts, MIT license (owner decision 2026-10-30).
- Still open: the verifiable builds (Docker for WSL and the pushed repo first), buying a domain for email.

