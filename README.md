# Beryl and BitKorra

Two apps from one codebase, built by Avidevstudios:

- **Beryl** is a social app: chats and groups, voice and video calls, status updates, a short-video channels feed and communities.
- **BitKorra** is a self-custody money app: keep crypto, send it to anyone, swap coins, tip creators, buy paid posts and trade with other people for naira through an on-chain escrow.

They share accounts (the same email or wallet signs in to both), but run as two sites. BitKorra holds the wallet and its lock; Beryl hands every money step to it.

**Test networks only.** BitKorra runs on Ethereum Sepolia, Solana devnet and Bitcoin signet, and naira runs in a payment partner's sandbox. Coins there have no value. Nothing has had an independent audit yet.

| | Live | |
|---|---|---|
| BitKorra | https://bitkorra.vercel.app | landing page, wallet, admin console |
| Beryl | https://berylchat.vercel.app | sign-in, then the social app |
| Contracts and programs | https://github.com/avidevstudios/bitkorra-contracts | Solidity and Rust, MIT |

## Try the demo

Press **Try the demo** on either site. You get a fresh account in a few seconds, with no wallet, email or PIN: a demo cast to chat with, a group, a community with a paid post, and a wallet holding test coins with its own `.korra` name. Within seconds one of the cast sends you a real tip on Solana devnet. Demo sends are real too, capped at tiny amounts, and the account is deleted after 24 hours. Demo accounts and real accounts never see each other. How it works: [docs/demo.md](docs/demo.md).

## Screenshots

On a phone:

| | | |
|---|---|---|
| ![BitKorra landing page](docs/screenshots/bitkorra-landing-phone.png) | ![BitKorra wallet in a demo account](docs/screenshots/bitkorra-wallet.png) | ![BitKorra activity](docs/screenshots/bitkorra-history.png) |
| ![Sending SOL](docs/screenshots/bitkorra-send.png) | ![Swapping ETH for USDC](docs/screenshots/bitkorra-swap.png) | ![The P2P market](docs/screenshots/bitkorra-p2p.png) |
| ![Beryl chats](docs/screenshots/beryl-chats.png) | ![A Beryl chat](docs/screenshots/beryl-chat.png) | ![Beryl status](docs/screenshots/beryl-status.png) |

On a laptop, with the side menu, and lists beside their detail:

| | |
|---|---|
| ![BitKorra wallet with its activity pane](docs/screenshots/bitkorra-laptop-wallet.png) | ![BitKorra activity on a laptop](docs/screenshots/bitkorra-laptop-history.png) |
| ![BitKorra swap on a laptop](docs/screenshots/bitkorra-laptop-swap.png) | ![Beryl chat list beside an open chat](docs/screenshots/beryl-laptop-chat.png) |
| ![Beryl community feed on a laptop](docs/screenshots/beryl-laptop-channels.png) | ![Beryl status on a laptop](docs/screenshots/beryl-laptop-status.png) |

Taken from the live sites with `npm run screenshots` (Playwright, through "Try the demo"). Set `SCREENSHOT_BITKORRA_URL` and `SCREENSHOT_BERYL_URL` to take them from other sites.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    BerylUI["Beryl pages"]
    BKUI["BitKorra pages"]
    KeyPages["Key pages (/wallet/keys)<br/>stricter CSP, Trusted Types"]
    Worker["Key worker<br/>recovery phrase, signing"]
    KeyPages --> Worker
  end

  subgraph Vercel["Vercel: one codebase, two deployments"]
    Beryl["Beryl<br/>NEXT_PUBLIC_APP_BRAND=beryl"]
    BitKorra["BitKorra<br/>NEXT_PUBLIC_APP_BRAND=bitkorra"]
    Cron["Daily job<br/>reconciliation, indexers, demo cleanup"]
  end

  BerylUI --> Beryl
  BKUI --> BitKorra
  Worker -- "signed transaction only" --> BitKorra
  BerylUI -- "Tip, Unlock, crypto in chat<br/>via /api/handoff" --> BKUI

  Mongo[("MongoDB Atlas<br/>one database")]
  Beryl --> Mongo
  BitKorra --> Mongo
  Beryl & BitKorra --> Supabase["Supabase Realtime<br/>private channels"]
  Beryl & BitKorra --> Cloudinary["Cloudinary<br/>signed direct uploads"]
  Beryl & BitKorra --> Pinata["Pinata / IPFS<br/>posts, encrypted paid media"]
  BitKorra --> Resend["Resend<br/>sign-in codes"]
  BitKorra --> Sentry["Sentry<br/>scrubbed errors"]
  BitKorra --> Monnify["Monnify sandbox<br/>naira"]

  subgraph Chains["Test networks"]
    Sepolia["Ethereum Sepolia<br/>Swap, Escrow, Tips, Paid posts"]
    Devnet["Solana devnet<br/>Names, Tips, Escrow"]
    Signet["Bitcoin signet"]
  end
  BitKorra -- "Alchemy, devnet RPC, Esplora" --> Chains
```

- **Next.js 15 App Router.** Route handlers in `app/api` stay thin; the logic lives in `server/services` (social) and `server/beryva` (money: "Beryva" is BitKorra's internal code name). Permissions are checked on the server for every action (`relationship.service.ts`, `group-permission.service.ts`, the admin console's role checks).
- **One codebase, two apps.** `NEXT_PUBLIC_APP_BRAND` picks the brand at build time; `lib/brand-routes.ts` in `middleware.ts` decides what each app serves and sends everything else to the other app. Each app signs its own sessions. Deploying: [docs/DEPLOY.md](docs/DEPLOY.md).
- **Realtime** is broadcast-only Supabase on private channels, each joined with a short-lived token the server signs after checking membership in MongoDB.

## Tech stack

- Next.js 15.5, React 19, TypeScript 5.5, Tailwind CSS 3
- MongoDB with Mongoose 8, Zod validators, TanStack Query
- viem (Ethereum), `@solana/kit` (Solana), `@scure/btc-signer`, `@scure/bip32` and `@scure/bip39`, `@noble/curves` and `@noble/hashes`
- WebAuthn passkeys (`@simplewebauthn/server`), WebRTC calls
- Solidity 0.8.30 with Foundry and Slither; Rust with Anchor 1.2.1, LiteSVM and proptest
- Supabase Realtime, Cloudinary, Pinata (IPFS), Resend, Sentry, Alchemy, CoinGecko, Monnify (sandbox)
- Vitest with mongodb-memory-server and Testing Library; Playwright for screenshots

## Security design, in short

- **Non-custodial wallet.** One 12-word phrase for ETH and USDC (Sepolia), SOL (devnet) and BTC (signet), made in the browser with each ecosystem's standard derivation path, so MetaMask, Phantom and Sparrow show the same addresses. The server stores public addresses and nothing that can open the wallet. Design and threat model: [docs/beryva-key-design.md](docs/beryva-key-design.md).
- **A separate lock.** A passkey (with PRF) or a 6-digit PIN that can't be guessed offline: every try needs the device's own non-extractable key and a server answer (an RFC 9497 OPRF), counted on the server, with waits after 5 and 8 wrong tries and the device's key deleted after 10. A stolen session can't move money.
- **The lock covers one exact transaction.** The server builds the unsigned transaction, the lock check is bound to its hash, and the key worker decodes it and refuses to sign anything but the reviewed recipient, amount or contract call. The server relays it only with a matching one-time approval.
- **Isolation.** Keys only exist on BitKorra's origin, on key pages under a stricter Content Security Policy with Trusted Types and no outside origins. Both apps send a nonce-based CSP and strict security headers, and every outside origin the browser may reach is listed with a reason in `lib/security/allowed-origins.ts`.
- **Money controls.** Per-send and daily limits, kill switches per feature, account freezes, an append-only audit log, four-eyes approval for sensitive admin actions, and an admin console behind a passkey or authenticator step-up. Naira uses a double-entry ledger in kobo with idempotency keys.
- **Contracts and programs.** Ownable2Step, ReentrancyGuard and SafeERC20 on Sepolia; seed, signer, owner and mint checks on every Solana account; fees capped in code; money only ever to the parties of an order.

## Contracts and programs

Source, tests and deployment notes: [bitkorra-contracts](https://github.com/avidevstudios/bitkorra-contracts) (also [docs/contracts.md](docs/contracts.md) here).

| Name | Network | Address |
|---|---|---|
| BerylEscrow (P2P escrow) | Sepolia | [`0xe5E5beEf9820615d606753e490554ef77BfCd6F8`](https://sepolia.etherscan.io/address/0xe5E5beEf9820615d606753e490554ef77BfCd6F8) |
| BerylTips | Sepolia | [`0x60C687622a8dDABe6aB4F9A935211cAC1D26113a`](https://sepolia.etherscan.io/address/0x60C687622a8dDABe6aB4F9A935211cAC1D26113a) |
| BerylPaidPosts | Sepolia | [`0x08410EEE4f0F558Bf17Aa6c6488faF9B866fa04b`](https://sepolia.etherscan.io/address/0x08410EEE4f0F558Bf17Aa6c6488faF9B866fa04b) |
| BitKorra Swap factory | Sepolia | [`0xDf38C32C3d72a11782d240d9BC362C8091D20ED7`](https://sepolia.etherscan.io/address/0xDf38C32C3d72a11782d240d9BC362C8091D20ED7) |
| BitKorra Swap router | Sepolia | [`0x00BAE4bf12c1261176B7a90C74E0C0DB5A97D0C2`](https://sepolia.etherscan.io/address/0x00BAE4bf12c1261176B7a90C74E0C0DB5A97D0C2) |
| ETH/USDC pool | Sepolia | [`0x4B05eaBF44b802122952F476CfF98D2c056B8F1C`](https://sepolia.etherscan.io/address/0x4B05eaBF44b802122952F476CfF98D2c056B8F1C) |
| Beryl Escrow | Solana devnet | [`8wDapxboCTEKfBzNQzrzZUnspmTixKFfCuNmUuQLrcDA`](https://explorer.solana.com/address/8wDapxboCTEKfBzNQzrzZUnspmTixKFfCuNmUuQLrcDA?cluster=devnet) |
| Beryl Tips | Solana devnet | [`B9oecLNJC7SCTMbZc6G7UJSwj9mUpL9AwF6r3CFE5CEf`](https://explorer.solana.com/address/B9oecLNJC7SCTMbZc6G7UJSwj9mUpL9AwF6r3CFE5CEf?cluster=devnet) |
| Beryl Names | Solana devnet | [`92jgXoEDydnpZhUFbcqoFf7aPasLGPP1S2E7CcpLYuPR`](https://explorer.solana.com/address/92jgXoEDydnpZhUFbcqoFf7aPasLGPP1S2E7CcpLYuPR?cluster=devnet) |

The Sepolia contracts are verified on Etherscan and Sourcify. The names starting with Beryl or Beryva are earlier code names, kept because renaming deployed contracts means new addresses.

## Running it locally

Needs Node.js 20 or later and npm (`package-lock.json` is the only lockfile).

```sh
npm ci
cp .env.example .env.local     # then fill it in: every setting is explained in the file
npm run dev                    # http://localhost:3000
```

The minimum is `MONGODB_URI` (a MongoDB Atlas free cluster works) and `AUTH_SECRET` (`openssl rand -base64 32`). Without Resend, sign-in codes print in the terminal; without Supabase, Cloudinary or Pinata, those features say they aren't set up. `BERYVA_ENABLED=true` turns on the money area, and `NEXT_PUBLIC_APP_BRAND=bitkorra` runs the BitKorra app instead of Beryl.

```sh
npm test               # the test suite
npm run typecheck      # tsc --noEmit
npm run build          # production build (stop npm run dev first)
```

Contracts: `cd contracts && forge test`. Solana programs (Linux or WSL with Anchor 1.2.1): `bash solana/scripts/test.sh`.

## Tests

- **App:** 1,561 Vitest tests in 128 files: services against an in-memory MongoDB (permissions, blocks, sends end to end on fake networks, the lock and OPRF, the naira ledger under concurrency, the demo's isolation and caps) and components in jsdom.
- **Solidity:** 84 Foundry tests (unit, fuzz with 1,000 runs per property, invariants), plus Slither.
- **Rust:** 72 LiteSVM and proptest tests across Beryl Names, Beryl Tips and Beryl Escrow, with clippy and rustfmt.

## Documents

- [Roadmap](docs/ROADMAP.md), [deploying](docs/DEPLOY.md), [the money area](docs/beryva.md), [key design](docs/beryva-key-design.md), [contracts](docs/contracts.md), [demo mode](docs/demo.md), [admin console](docs/admin.md)
- [Privacy Policy](https://bitkorra.vercel.app/privacy), [Terms of Service](https://bitkorra.vercel.app/terms), [Risk notice](https://bitkorra.vercel.app/risk) (drafts, pending legal review)

## License and contact

No license has been chosen for the app code yet, so it isn't open source. The contracts and programs are MIT in [bitkorra-contracts](https://github.com/avidevstudios/bitkorra-contracts). Contact: bitkorra@gmail.com.
