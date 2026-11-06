# Deploying Beryl and BitKorra (phase S-1)

One codebase, two apps, each its own Vercel project on the free (Hobby) plan:

| App | Vercel project | Address (to start) | `NEXT_PUBLIC_APP_BRAND` |
|---|---|---|---|
| **BitKorra**: the money app (wallet, send, swap, names, creator, P2P, naira), sign-in, settings, notifications, the admin console | `bitkorra` | `https://bitkorra.vercel.app` | `bitkorra` |
| **Beryl**: the social app; its Wallet tab hands off to BitKorra | e.g. `beryl-app` | `https://<your-beryl-project>.vercel.app` | `beryl` |

Both use **one MongoDB database**, so accounts are shared: the same email or wallet signs in to both. Sessions are separate (cookies never cross `vercel.app` sites). Test networks only: Ethereum Sepolia, Solana devnet, Bitcoin signet, and partner sandboxes for naira.

`middleware.ts` and `lib/brand-routes.ts` decide what each app serves. A Beryl page opened on BitKorra goes to Beryl, a money page opened on Beryl goes to BitKorra, and an API that isn't the app's own answers 404.

Vercel's Hobby plan is for non-commercial use. A test-network showcase fits. Anything that earns money needs the Pro plan.

---

## 1. Accounts to create (all free)

| Service | What for | Which apps |
|---|---|---|
| [Vercel](https://vercel.com) (Hobby) | Hosting, cron | both |
| [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) (M0) | The database | both, same cluster and database |
| [Supabase](https://supabase.com) (Free) | Realtime (live updates, the notification bell) | both, same project |
| [Cloudinary](https://cloudinary.com) (Free) | Photos and videos | both, same account |
| [Resend](https://resend.com) (Free, 3,000 a month, 100 a day) | Sign-in code emails | both |
| [Sentry](https://sentry.io) (Developer) | Error tracking | two projects, one per app |
| [Pinata](https://pinata.cloud) (Free) | IPFS pinning for posts | both |
| [Alchemy](https://dashboard.alchemy.com) (Free) | Sepolia RPC and the indexer | BitKorra |
| [CoinGecko](https://www.coingecko.com/en/api) (Demo) | Prices | BitKorra |
| [Monnify](https://app.monnify.com) (sandbox) | Naira accounts, deposits, payouts, all sandbox | BitKorra |
| A Solana devnet RPC ([Helius](https://www.helius.dev) or Alchemy, free) | SOL balances and the programs | BitKorra |
| [Reown](https://dashboard.reown.com) (optional) | Phone wallets through WalletConnect | BitKorra |

## 2. Shared services, set up once

**MongoDB Atlas.** Create an M0 cluster and a database user with a long random password and read/write on one database only. Vercel has no fixed IP addresses on Hobby, so Network Access needs `0.0.0.0/0`. That's why the user must have only this one database and a strong password (also on the Phase 16 list). Copy the connection string (with the database name in it) as `MONGODB_URI`.

**Supabase.** One project for both apps. Follow `docs/realtime-setup.md`: make a fresh ES256 key with `npx tsx scripts/generate-realtime-signing-key.ts`, import it in Project Settings, JWT Keys, rotate it to current, and run the RLS policy SQL in that file. Copy the project URL, the anon key and the private key.

**Cloudinary.** One account. In Settings, Security, turn on "Allow delivery of PDF and ZIP files" (chat file attachments).

**Pinata.** One API key with pinning rights (a JWT), used by both apps.

## 3. Create the two Vercel projects

For each app:

1. Vercel, Add New, Project, import this GitHub repository. Framework: Next.js. Root directory: the repository root. Build command `npm run build`, install command `npm ci` (both the defaults).
2. Name the BitKorra project `bitkorra`, so its address is `bitkorra.vercel.app`. If that name is taken, pick another and use that address everywhere below.
3. Before the first deploy, add the settings from section 4 under Settings, Environment Variables, for Production (and Preview if you use preview links).
4. Deploy. Then open `/api/health` (it should say `"ok": true` and the app's name) and `/api/health/ready`.

`NEXT_PUBLIC_*` settings are built into the app. After changing one, redeploy.

## 4. Settings per app

"Same" means the same value in both projects. "Own" means each app gets a different value. Never paste a secret anywhere except the Vercel settings page.

### Both apps

| Setting | Value |
|---|---|
| `NEXT_PUBLIC_APP_BRAND` | `bitkorra` or `beryl` |
| `NEXT_PUBLIC_APP_URL` | This app's own address, e.g. `https://bitkorra.vercel.app` |
| `NEXT_PUBLIC_BITKORRA_URL` | `https://bitkorra.vercel.app` (same) |
| `NEXT_PUBLIC_BERYL_URL` | Beryl's address (same) |
| `MONGODB_URI` | same |
| `AUTH_SECRET` | **own**: `openssl rand -base64 32` once per app. Signs sessions; different values mean a Beryl session can't be used on BitKorra. |
| `RESEND_API_KEY` | same (section 6) |
| `EMAIL_FROM` | section 6 |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` | same |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_REALTIME_JWT_PRIVATE_KEY` | same |
| `PINATA_JWT` | same |
| `IPFS_GATEWAY_URL` | optional, same |
| `IPFS_CONTENT_KEY` | same: 32 random bytes (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). BitKorra encrypts paid posts with it and Beryl decrypts them for buyers, so it must match. |
| `BERYVA_ENABLED` | `true` in both (Beryl still shows chat payment bubbles and paid media) |
| `CRON_SECRET` | **own**: at least 32 random characters. Vercel sends it to the daily job. |
| `NEXT_PUBLIC_SENTRY_DSN` | **own**: the DSN of that app's Sentry project (section 7) |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | `production` |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | optional, for readable stack traces (section 7) |

### BitKorra only

| Setting | Value |
|---|---|
| `NEXT_PUBLIC_CONTRACTS_REPO_URL` | not needed: the landing page links `https://github.com/avidevstudios/bitkorra-contracts` by default. Set it only to point somewhere else. |
| `BERYVA_SEPOLIA_RPC_URL` | Alchemy Sepolia URL, `https://eth-sepolia.g.alchemy.com/v2/<key>` |
| `ALCHEMY_API_KEY` | The same Alchemy key |
| `BERYVA_SOLANA_RPC_URL` | A devnet RPC (Helius or Alchemy) |
| `BERYVA_SOLANA_RPC_FALLBACK_URL` | optional, a second devnet RPC |
| `BERYVA_BITCOIN_ESPLORA_URL`, `BERYVA_BITCOIN_ESPLORA_FALLBACK_URL` | optional (default: mempool.space signet, then Blockstream) |
| `COINGECKO_API_KEY` | Demo key |
| `BERYVA_OPRF_KEY_ENCRYPTION_KEY` | 32 random bytes as hex. Changing it later turns off every PIN. |
| `BERYVA_ORIGIN` | `https://bitkorra.vercel.app` |
| `BERYVA_RP_ID` | `bitkorra.vercel.app` (passkeys belong to this exact host; see section 10) |
| `ADMIN_ORIGIN` | `https://bitkorra.vercel.app` |
| `ADMIN_RP_ID` | `bitkorra.vercel.app` |
| `ADMIN_SECRET_KEY` | 32 random bytes (encrypts admins' authenticator secrets) |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | optional; add `bitkorra.vercel.app` to the Reown project's allowed domains |
| `BERYVA_TREASURY_MNEMONIC` | The test-network treasury's phrase (I-7). Test coins only. |
| `P2P_ARBITER_SOLANA_KEYPAIR`, `P2P_ARBITER_EVM_PRIVATE_KEY` | The throwaway arbiter keys (I-8) |
| `DEMO_WALLET_SEED` | Phase DEMO: 32 random bytes as hex (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). The demo pool's test-network wallets come from it, so BitKorra can sign for demo accounts (tiny, capped amounts). Never set it on Beryl. Without it, "Try the demo" still opens accounts, but their wallet can't send. Setup: `docs/demo.md`. |
| `NAIRA_ACCOUNTS_PROVIDER` | `monnify` (sandbox) or `simulated` |
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`, `MONNIFY_WALLET_ACCOUNT_NUMBER`, `MONNIFY_BANK_CODE` | From the Monnify **sandbox** dashboard. The base URL is fixed to the sandbox in code. |
| `NAIRA_SIMULATOR_SECRET`, `NAIRA_ADMIN_SECRET` | At least 32 random characters each |

Monnify sandbox: set the webhook URL to `https://bitkorra.vercel.app/api/beryva/naira/webhooks/monnify`.

### Beryl only

| Setting | Value |
|---|---|
| `STUN_URLS`, `TURN_URLS`, `TURN_SHARED_SECRET`, `TURN_CREDENTIAL_TTL_SECONDS` | optional, for calls (see `.env.example`) |

**Never set on Vercel:** `BERYVA_DEPLOYER_PRIVATE_KEY`, `BERYL_NAMES_DEPLOYER_KEYPAIR`, `ETHERSCAN_API_KEY`. They're for deploying contracts from your machine only; the running apps never read a deployer key.

## 5. The daily job (Vercel Cron)

`vercel.json` runs `GET /api/cron/daily` once a day at 03:15 UTC. Hobby allows one run a day per job, and Vercel may start it any time within that hour. Vercel sends `Authorization: Bearer <CRON_SECRET>` by itself. Without a `CRON_SECRET` of 32 characters or more, the route refuses every call.

- **BitKorra:** the naira reconciliation (results in Admin, Money) and a full catch-up of the P2P escrow and creator indexers on both chains. Everything that has to be fresh already updates when someone opens the page that needs it (orders, the creator dashboard, send status, prices, the history), so once a day is a safety net, not the main path. P2P payment deadlines are enforced by the escrow contracts themselves, and unsent drafts expire when they're next read, so neither needs a timer.
- **Both:** demo accounts older than 24 hours are deleted (`demo-cleanup`, phase DEMO). They share one database, so whichever runs first does it.
- **Beryl:** nothing else yet. Old-session and expired status media cleanup are on the Phase 16 list.

Each run answers with what each job did. See it under the project's Cron Jobs tab, or run it yourself: `curl -H "Authorization: Bearer $CRON_SECRET" https://bitkorra.vercel.app/api/cron/daily`.

## 6. Email for sign-in codes (Resend)

**Now, without a domain.** Make a Resend API key and set `EMAIL_FROM` to `BitKorra <onboarding@resend.dev>` (Beryl: `Beryl <onboarding@resend.dev>`). Resend's free plan only delivers to **your own account's email address** until a domain is verified. Anyone else asking for a code gets a clear message telling them to sign in with a wallet. That's why BitKorra's landing and sign-in pages open on wallet sign-in.

**Once you buy a domain** (say `bitkorra.xyz`):

1. Resend, Domains, Add Domain. Use a subdomain for sending, e.g. `mail.bitkorra.xyz`, and pick the region closest to your users.
2. At your domain registrar's DNS settings, add exactly the records Resend shows: the DKIM TXT record (`resend._domainkey.mail`), the SPF records for the sending subdomain (an MX record and a TXT `v=spf1 include:amazonses.com ~all`), and optionally the return-path record.
3. Add a DMARC record: TXT at `_dmarc.bitkorra.xyz`, value `v=DMARC1; p=none; rua=mailto:you@yourdomain`. Move to `p=quarantine` after a few weeks of clean reports.
4. In Resend, press Verify. DNS can take from minutes to a few hours.
5. In Vercel, set `EMAIL_FROM` to `BitKorra <codes@mail.bitkorra.xyz>` on BitKorra (and `Beryl <codes@mail.bitkorra.xyz>`, or your Beryl domain, on Beryl). Redeploy both.
6. Sign in with an email address that isn't yours to check a code arrives, and check it didn't land in spam.
7. Then you can tell visitors about email sign-in too. The wallet-first landing page can stay as it is.

The free plan allows 100 emails a day. A busy launch day can pass that; Resend's paid plan lifts it.

## 7. Error tracking (Sentry)

1. Sign up for the free Developer plan. Create two projects, platform Next.js: `bitkorra` and `beryl`.
2. Copy each project's DSN into that app's `NEXT_PUBLIC_SENTRY_DSN`. Redeploy.
3. Optional, for readable stack traces: create an auth token (Settings, Auth Tokens, scope `project:releases`), then set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` (the project's slug) in that Vercel project. Source maps are uploaded at build time and deleted from the deployment afterwards.

What's sent and what isn't (`lib/sentry-scrub.ts`): errors only, no tracing and no session replays. Nothing at all from the key pages (`/wallet/keys/...`). No cookies, headers, request bodies, query strings, user details or console lines. Every event is tagged with the app's name. Browser events go through the app's own `/monitoring` route, so the CSP needs no Sentry address.

## 8. Health checks

- `/api/health`: the app answers. No database. Point an uptime monitor at it (for example UptimeRobot's free plan, every 5 minutes), one per app.
- `/api/health/ready`: the database answers and every required setting is present. 503 otherwise. With `Authorization: Bearer <CRON_SECRET>` it also names the missing settings (never their values).

## 9. The public contracts repo

1. Commit S-1 first: `scripts/export-contracts.sh` only copies files git already tracks.
2. Run `bash scripts/export-contracts.sh` (Git Bash). It copies `contracts/` and `solana/` into `~/Desktop/bitkorra-contracts`, with `README.md`, `LICENSE` (MIT, copyright 2026 Avidevstudios), `.gitignore` and `docs/deployments.md`. No app code, keys or `.env` files. It stops if anything looks like a key.
3. Read through the folder. The repository is [https://github.com/avidevstudios/bitkorra-contracts](https://github.com/avidevstudios/bitkorra-contracts); keep it empty on GitHub (no README, license or .gitignore) before the first push.
4. In `~/Desktop/bitkorra-contracts`:
   ```sh
   git init -b main
   git add .
   git commit -m "BitKorra contracts and programs: escrow, tips, paid posts, names and swap on Sepolia and Solana devnet"
   git remote add origin https://github.com/avidevstudios/bitkorra-contracts.git
   git push -u origin main
   ```
5. Nothing to set on Vercel: BitKorra's landing page already links the repository.

## 10. Solana verifiable builds

They need Docker inside WSL and the public repo from section 9.

**Turn on Docker for WSL:**

1. Install Docker Desktop for Windows if it isn't installed. In its Settings, General, tick "Use the WSL 2 based engine".
2. Settings, Resources, WSL integration: tick "Enable integration with my default WSL distro" and switch on **Ubuntu-24.04**. Apply and restart.
3. In PowerShell: `wsl -d Ubuntu-24.04 -- docker run --rm hello-world`. It should print "Hello from Docker!".
4. Docker and WSL together need memory. Close other programs, and keep WSL at its current limit (about 3 GB).

**Then, one program at a time** (`wsl -d Ubuntu-24.04`, then in this repo's folder):

```sh
cargo install solana-verify --locked          # once
REPO=https://github.com/avidevstudios/bitkorra-contracts
COMMIT=<the commit hash on GitHub>
bash solana/scripts/verify.sh build  beryl_names  $REPO $COMMIT   # Docker build from a clean clone
bash solana/scripts/verify.sh deploy beryl_names  $REPO $COMMIT   # upgrade devnet to it (same program ID)
bash solana/scripts/verify.sh check  beryl_names  $REPO $COMMIT   # the two hashes must match
bash solana/scripts/verify.sh submit beryl_names  $REPO $COMMIT   # record it and send it to the registry
```

Repeat for `beryl_tips` and `beryl_escrow`. The deploy step upgrades the live program with the same code built reproducibly. The upgrade costs a little devnet SOL from the deployer. Check the explorer page afterwards: it shows the program as verified once the registry has rebuilt it. Then mark each program "verified" in the public README.

## 11. Moving to a custom domain later

The money area already runs on its own site: BitKorra's origin is separate from Beryl's, and the wallet's keys and lock only exist on BitKorra. That closes the I-4 "own subdomain" launch blocker at the origin level. The plan for real domains:

| Address | What | How |
|---|---|---|
| `bitkorra.<tld>` | BitKorra | Vercel, the `bitkorra` project, Domains |
| `admin.bitkorra.<tld>` | the admin console | a third Vercel project from the same repo with `NEXT_PUBLIC_APP_BRAND=bitkorra`, or the same project; set `ADMIN_ORIGIN` and `ADMIN_RP_ID` to it |
| `beryl.<tld>` | Beryl | the Beryl project, Domains |

**Before many people use BitKorra, decide its final address.** Passkeys belong to `BERYVA_RP_ID`, and the PIN's device key is stored per site. Moving from `bitkorra.vercel.app` to a custom domain means everyone sets up their device again on the new address (with their recovery phrase or a synced passkey), and admins redo their step-up passkeys. Nobody loses money (the keys come back from the phrase), but it's a step every user has to take.

When the domain changes: update `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_BITKORRA_URL` (in both apps), `BERYVA_ORIGIN`, `BERYVA_RP_ID`, `ADMIN_ORIGIN`, `ADMIN_RP_ID`, the Monnify webhook URL and the Reown allowed domains, then redeploy both apps.

## 12. After the first deploy: checks

1. `/api/health` and `/api/health/ready` on both apps.
2. BitKorra: open the landing page, then sign in with MetaMask (Sepolia) and with Phantom (devnet).
3. BitKorra: set up a wallet (PIN), receive faucet coins, send, swap, claim a `.korra` name.
4. Beryl: open a chat, then "+", Crypto. BitKorra's send screen should open in a new tab with the chat filled in, and the payment bubble should show up in Beryl.
5. Beryl: Tip a post and Unlock a paid post. Both open BitKorra; the post unlocks in Beryl once the network confirms.
6. Admin console: grant the first owner from a trusted machine (`npm run admin:grant`, see `docs/admin.md`) against the production database, then sign in at `https://bitkorra.vercel.app/admin`.
7. Wait for the first cron run, or call it with curl (section 5), and check Admin, Money for the reconciliation.
8. Trigger a test error and check it reaches Sentry.
9. Demo mode: set up the pool once (`docs/demo.md`, "Setting it up"), then press "Try the demo" on both apps in a private window.
