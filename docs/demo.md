# Demo mode (phase DEMO)

"Try the demo" on BitKorra's landing page and on both sign-in pages opens a ready-made account in a few seconds, with no wallet, email or PIN. Test networks only.

## What a visitor gets

- **A fresh account of their own**, named like "Ife (demo)", with a "Demo account" banner on every page: when it's deleted, that the coins are test coins, a link to open the other app as the same account, and "Leave and make your own account".
- **Beryl:** four demo people (the cast: Tolu, Kemi, Dayo, Ada) as friends, a chat with Kemi and one with Dayo, the "Saturday football" group, the cast's statuses, and a community of their own ("Lagos makers (demo)") with posts, including Tolu's paid post.
- **BitKorra:** a wallet from the demo pool with test coins on Sepolia (ETH, USDC) and Solana devnet (SOL), its own `.korra` name (verified badge on the profile), and that wallet's real history on the networks. Within a few seconds of opening the demo on BitKorra, one of the cast sends a **real** 0.001 SOL tip on devnet ("welcome tip"), so notifications, history and the creator page show a real one. The visitor can send, swap, tip and unlock Tolu's paid post for real, in tiny amounts.
- Deleted 24 hours after it was made, by the daily job.

Nothing here is made up and passed off as real: the cast's profiles say "Demo account", every transaction a visitor sees is real (on a test network), and the seeded chats and posts live only inside that visitor's demo.

## How it works

| Piece | Where |
|---|---|
| Making and filling a demo account | `server/demo/account.service.ts`, `server/demo/seed.service.ts`, `POST /api/demo/start` |
| Demo and real accounts never seeing each other | `server/demo/realm.ts` (used by `relationship.service.ts`, the block lists behind feeds, communities, notifications, the P2P market, tips and sends by `@username`) |
| The wallet pool and its keys | `models/demo/DemoSlot.ts`, `server/demo/pool.service.ts`, `server/demo/keys.ts` |
| Signing for a demo wallet | `server/demo/signer.service.ts`, `POST /api/beryva/demo/sends/[id]/confirm`, the page `/wallet/demo/confirm/[id]` |
| What a demo account can't do | `server/demo/guard.ts` and the routes listed below |
| Moving between Beryl and BitKorra | `GET /api/handoff`, `GET /api/demo/enter`, `server/demo/handoff.service.ts` |
| Deleting after 24 hours | `server/demo/cleanup.service.ts`, job `demo-cleanup` in `/api/cron/daily` (both apps) |
| The owner's setup | `npm run demo:pool`, `server/demo/pool-setup.service.ts` |

### Isolation

A demo account and a real account are treated like a block that neither side can lift: no messages, calls, follows, profiles, statuses, search results (username or phone), community listings or posts, channel posts, notifications, P2P ads, tips or sends by `@username`, both ways. Two demo visitors are kept apart the same way; a visitor and the demo cast see each other normally. A demo community is owned by its visitor, so no other visitor can find it. A transfer between a demo wallet and a real one can still happen on chain (an address is an address), but neither history names the other person. @mentions across the line stay plain text. Demo posts aren't pinned to IPFS.

For a real viewer, the hidden list is every demo account (the cast and the visitors of the last 24 hours, a few dozen). For a demo visitor it's every other account except the cast, which grows with the number of real accounts: fine at today's size; past tens of thousands of accounts, switch the feed queries to an allowlist (see the comment in `realm.ts`).

### The wallet pool

`DEMO_WALLET_SEED` (BitKorra only) derives a standard 12-word wallet per slot with HKDF: slot 0 is the **bank** that tops the others up, slots 1 to 999 are lent to **visitors** (one visitor per slot at a time, taken atomically), and slots 1000 to 1003 belong to the **cast**. The database holds only public addresses and who holds a slot. When every slot is lent out, the slot of a visitor inactive for an hour is taken back (their account is deleted early); if none is, the demo opens without a wallet and says why.

The pool is never the treasury and never a real person's wallet. Real wallets keep their keys in the person's browser (`docs/beryva-key-design.md`); none of that code runs for demo accounts.

### Signing for a demo wallet

A demo account has no lock, so it never gets a key page: `/wallet/keys/send/[id]` sends it to `/wallet/demo/confirm/[id]`, and every other key page back to the wallet. Pressing Confirm there:

1. checks the action is allowed in the demo and small enough: per action at most 0.0001 ETH, 0.1 USDC or 0.002 SOL (no BTC: the pool holds none); sends, swaps, tips and unlocking a paid post are allowed; claiming, sending or releasing names, making paid posts, naira and P2P aren't;
2. counts it against 10 money actions a day per demo account and 300 a day across all of them;
3. builds the fresh transaction (`prepareSend`), signs it with the same read-back checks the key worker runs (`lib/beryva/keys/sign.ts`: exact recipient, amount and intent, from this wallet), records a one-time approval of method `demo` for that exact hash, and hands it to the normal `submitSend`, which checks it again and relays it.

A demo account's own submit route (`/api/beryva/sends/[id]/submit`) is refused, so nothing can skip the caps.

### What a demo account can't do

| Refused | Where |
|---|---|
| Add an email or a sign-in wallet, remove one | `/api/settings/sign-in/*` (403, "Demo accounts can't change how they sign in…") |
| Reach the admin console | `activeAdmin()` is null for demo accounts, whatever the admin table says |
| Upload photos, videos or files | `/api/uploads/sign` (anonymous accounts on the app's Cloudinary) |
| Phone verification | `/api/profile/phone/*` |
| Naira, P2P, linking outside wallets, the lock and keys, making or changing paid posts, the real submit | every write under those `/api/beryva` paths (`server/demo/guard.ts`) |
| Too many demos | 5 per IP address an hour, 120 an hour in total |

### Moving between the two apps

Each app signs its own sessions, so a demo account opened on Beryl isn't signed in on BitKorra. Every link from one app to the other (the Wallet tab, Tip, Unlock, crypto in chats, a payment bubble's receipt, the banner) goes through that app's `/api/handoff?next=<path>`. A real account is simply sent to the path on the other app. A demo account gets a random one-time code (only its SHA-256 stored, 60 seconds, used once) and arrives at the other app's `/api/demo/enter`, which signs that demo account in there. Codes are only made for, and only redeemed for, live demo visitors.

## Setting it up (the owner, once)

From your machine, against the production database. Test networks only. Each command is safe to run again.

1. Make the seed: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Put it in `.env.local` as `DEMO_WALLET_SEED`, and the same value in the **BitKorra** Vercel project only (never Beryl). Your `.env.local` also needs the production `MONGODB_URI`, the Sepolia and devnet RPC settings, Cloudinary, `PINATA_JWT` and `IPFS_CONTENT_KEY` (the same values as BitKorra's).
2. `npm run demo:pool -- init 20`: 20 visitor wallets, the bank and the cast. It prints the bank's addresses.
3. Fill the bank from the faucets: Sepolia ETH (Google Cloud faucet), test USDC (faucet.circle.com, Ethereum Sepolia), devnet SOL (faucet.solana.com). Roughly 0.05 Sepolia ETH, 20 USDC and 3 SOL covers 20 visitors and the cast.
4. `npm run demo:pool -- fund`: tops each visitor up to 0.002 ETH, 1 USDC and 0.05 SOL, and each cast wallet to 0.001 ETH and 0.3 SOL.
5. `npm run demo:pool -- names`: each visitor wallet claims `demo-<n>` (`demo-<n>.korra` on BitKorra) on devnet and makes it its primary name.
6. `npm run demo:pool -- paid-post`: Tolu's photo (drawn in code, `server/demo/demo-image.ts`) becomes a paid post for 0.001 SOL on devnet, encrypted on IPFS, and Kemi and Ada tip it.
7. `npm run demo:pool -- ready`: lends out the visitor wallets with a name and coins. `npm run demo:pool -- status` shows every slot.

After that: check `status` now and then and run `fund` then `ready` when wallets run low (each welcome tip costs the cast 0.001 SOL; visitors' sends are capped). `npm run demo:pool -- words <slot>` prints one slot's 12 words if you want to open it in MetaMask or Phantom.

Without the pool set up, "Try the demo" still works: the social side is all there, and the wallet says no demo wallet is free.
