# Beryva handoff for the Beryl merge

Written 2026-10-14 from the repository at commit `d88f46d`. Everything here was read from the code, git or a command run on this machine; anything that could not be confirmed is marked **UNKNOWN**. No secret values appear in this file (env var names only).

---

## 1. Identity

| Item | Value |
|---|---|
| Folder | `C:\Users\USER\Desktop\beryva` |
| Git remote | `origin` → `https://github.com/avidevstudios/beryva.git` (private: the GitHub API returns 404 without credentials) |
| Branch | `main`, tracking `origin/main` |
| Latest commit | `d88f46d` "feat: complete phase 13 functional fixes before integration", 2026-10-14 22:35 +0100 |
| Working tree | Clean before this file was added (`git status` showed no changes). This file, `docs/BERYVA_HANDOFF.md`, is the only new file and is not committed. |
| Other local branches | `master` and `phase7-work`, both at `f6eab71`, local only (the remote has only `main`). |

Recent history, newest first: phase 13 functional fixes → phase 12 Next 15 / React 19 → phase 11 security hardening → phase 10 in-app non-custodial wallet → phase 9 USDC payments → CI pnpm fix → phase 8 native ETH payments → phase 7 EVM contracts foundation.

## 2. Stack and versions

Installed versions below are what `node_modules` resolves to; ranges are in each `package.json`.

| Area | Version |
|---|---|
| Web framework | Next.js **15.5.28** (App Router) in `apps/web` |
| React (web) | **19.3.1** (`react`, `react-dom`); `@types/react` 19.3.0 |
| React (mobile) | 18.3.1, Expo 52.0.49, React Native 0.76.9 |
| API | Express 4.22.3, Mongoose 8.24.3, Socket.IO 4.8.4, zod 3.25.76, jsonwebtoken 9.0.3, bcryptjs, helmet, cors, cookie-parser, morgan |
| Web3 | viem 2.56.3, @solana/web3.js 1.98.4 |
| TypeScript | 5.9.3 |
| Node | `engines: >=20`; CI and the API Dockerfile use Node 20; this machine runs 24.18.0 |
| Package manager | pnpm **9.12.0** (`packageManager` field), workspaces in `pnpm-workspace.yaml` |
| Task runner | Turborepo 2.10.11 (`turbo.json`: `build`, `dev`, `lint`, `typecheck`, `test`, `clean`; build outputs `dist/**` and `.next/**`) |
| Styling | Tailwind CSS 3.4.19, PostCSS 8.5.29, Autoprefixer 10.5.4 |
| Tests | Vitest 2.x, supertest, mongodb-memory-server |

**Monorepo layout**

```
apps/web       @beryva/web     Next.js 15 web app (port 3000)
apps/api       @beryva/api     Express REST API + Socket.IO (port 4000)
apps/mobile    @beryva/mobile  Expo app (placeholder screen only)
packages/types @beryva/types   zod schemas + TS types (the API contract)
packages/sdk   @beryva/sdk     typed API client (session refresh, errors)
packages/web3  @beryva/web3    Sepolia/devnet config, assets, in-app wallet crypto, transfers
packages/ui    @beryva/ui      Button (+ buttonClassName); web only
packages/config @beryva/config shared tsconfig, ESLint preset, Tailwind preset
contracts/evm   Foundry project (Counter.sol only)
contracts/solana Anchor project (empty program folder)
infra/docker    docker-compose for MongoDB + API
```

Internal packages are consumed as TypeScript source (`main: ./src/index.ts`); the web app lists them in `transpilePackages`. Root `package.json` holds `pnpm.overrides` (9 security pins) and a `pnpm.packageExtensions` entry that gives `next@15` optional peers on `@types/react`/`@types/react-dom`.

## 3. Features

"Public" means the page works signed out; "Sign-in" means it redirects to `/log-in` when signed out. Pages that need sign-in are client components guarded by `useRequireAuth`.

| Feature | State | Web routes | Access |
|---|---|---|---|
| Landing page | Done | `/` | Public |
| Sign-up, log-in, log-out | Done | `/sign-up`, `/log-in` | Public |
| Email verification | Partial: the flow works, but **no email provider** is wired (see §7) | `/verify-email?token=` | Public |
| Password reset | Partial: same email limitation | `/forgot-password`, `/reset-password?token=` | Public |
| Onboarding (profile, interests) | Done | `/onboarding/profile`, `/onboarding/interests` | Sign-in |
| Own profile editor | Done | `/profile` | Sign-in |
| Public profiles | Done (server-rendered, real 404) | `/profile/[username]` | Public |
| Communities: discover, search, create, join/leave | Done | `/communities`, `/communities/new`, `/communities/[slug]` | Discover/detail public (private communities members only); create sign-in |
| Community settings, roles, member removal, delete | Done (owner/admin) | `/communities/[slug]/settings` | Sign-in + admin/owner |
| Posts and comments (community feed) | Done (text only; `mediaUrls`/`likeCount` exist in the model but are unused) | `/communities/[slug]` (feed tab), `/posts/[postId]` | Read public for public communities; write needs membership |
| Events: discover, search, create, register, edit, cancel | Done | `/events`, `/events/new`, `/events/[eventId]`, `/events/[eventId]/edit` | Read public (published, visible community); write sign-in |
| External wallet linking (EVM + Solana, sign a nonce) | Done | `/wallet` | Sign-in |
| In-app non-custodial EVM wallet (create, back up, restore, unlock, send, receive) | Done (Sepolia only) | `/wallet` | Sign-in |
| Payments (Sepolia ETH and USDC) with on-chain verification | Done (testnet only) | `/payments`, `/payments/new` | Sign-in |
| Not-found and error pages, page titles, robots.txt | Done (phase 13) | `app/not-found.tsx`, `app/error.tsx`, `app/robots.ts` | Public |
| Realtime | Partial: Socket.IO server with auth, **no events emitted, no client** | n/a | n/a |
| Mobile app | Planned: one placeholder screen (`apps/mobile/app/index.tsx`) | n/a | n/a |
| NFT memberships, treasury, governance, reputation | Planned (README and `contracts/evm/README.md`); no code | n/a | n/a |
| Smart contracts | Toolchain only (`Counter.sol` demo); no Beryva contract | n/a | n/a |

`robots.ts` disallows `/wallet`, `/payments`, `/profile$` (editor only), `/onboarding`, `/communities/new`, `/communities/*/settings`, `/events/new` and `/events/*/edit`.

## 4. Sign-in and sessions

- **Method:** email and password only. Passwords are hashed with bcrypt (cost 12). Wallets are **linked** to an existing account (signed nonce); there is **no wallet login**.
- **Access token:** JWT (HS256 via `jsonwebtoken`), payload `{ sub: userId }`, signed with `JWT_ACCESS_SECRET`, default lifetime `15m` (`JWT_ACCESS_EXPIRES_IN`). Returned in the JSON body of sign-up, log-in and refresh. The browser keeps it **in memory only** (the `@beryva/sdk` client) and sends `Authorization: Bearer <token>`.
- **Refresh token:** JWT `{ sub, tokenVersion }` signed with `JWT_REFRESH_SECRET`, default `30d` (`JWT_REFRESH_EXPIRES_IN`), stored in the cookie **`beryva_refresh_token`**: `httpOnly`, `sameSite=lax`, `secure` in production, `path=/api/v1/auth`, max-age 30 days. The cookie is set by the **API's origin** (port 4000), not the web app's.
- **Refresh and revocation:** `POST /api/v1/auth/refresh` issues a new access token. `User.tokenVersion` is bumped to revoke refresh tokens (log-out, password reset). The SDK refreshes automatically on a 401 and retries once; the web app does a silent refresh on page load.
- **Identity:** `req.userId` = the JWT `sub` = the MongoDB `_id` of the `User` document. Public handle: `username` (unique). Email is unique and lowercased.
- **Production guard:** with `NODE_ENV=production` the API refuses to start unless both JWT secrets are set, at least 32 characters, different from each other and not a known dev value (`apps/api/src/config/env.ts`). Outside production it falls back to fixed dev secrets.
- **Rate limits:** sign-up, log-in, password and verify routes are limited per IP and per email; refresh and log-out per IP; wallet nonce per IP; the wallet RPC relay per user. The counters are **in-process memory** (a `Map`), so they are not shared across instances.
- **Realtime auth:** Socket.IO accepts the access token in `handshake.auth.token` or the `Authorization` header.

## 5. Database

MongoDB 7 (docker image `mongo:7`), accessed with **Mongoose 8** (no other ORM or driver). Database name in the dev URI: `beryva`. Models are in `apps/api/src/models/`; `ref` relationships are by ObjectId, and there are no Mongoose `populate`-only relations beyond those refs.

| Model (collection) | Key fields | Relationships and indexes |
|---|---|---|
| `User` (`users`) | `email` (unique, lowercase), `passwordHash`, `username` (unique), `displayName`, `bio` (≤280), `avatarUrl`, `interests[]`, `emailVerifiedAt`, hashed email-verification and password-reset tokens with expiry (`select: false`), `tokenVersion`, `connectedWallets[]` {`address`, `chain` evm/solana, `kind` in_app/external, `verifiedAt`} | Embedded wallets; at most one `in_app` wallet per user |
| `Community` (`communities`) | `name`, `slug` (unique), `description` (≤500), `ownerId`, `visibility` public/private/invite_only, `category`, `coverImageUrl`, `memberCount` | `ownerId` → User |
| `Membership` (`memberships`) | `userId`, `communityId`, `role` member/moderator/admin/owner, `status` active/suspended/banned | unique (`userId`, `communityId`) |
| `Post` (`posts`) | `communityId`, `authorId`, `content` (≤5000), `mediaUrls[]`, `likeCount`, `commentCount` | → Community, → User; index (`communityId`, `createdAt` desc) |
| `Comment` (`comments`) | `postId`, `authorId`, `content` (≤2000) | → Post, → User; index (`postId`, `createdAt`) |
| `Event` (`events`) | `communityId` (nullable), `hostId`, `title` (≤120), `description`, `coverImageUrl`, `location` {type online/in_person, value}, `startAt`, `endAt`, `capacity`, `attendeeCount`, `status` draft/published/cancelled | → Community, → User; text index on title + description |
| `EventRegistration` (`eventregistrations`) | `eventId`, `userId`, `status` registered/cancelled/waitlisted, `registeredAt` | unique (`eventId`, `userId`) |
| `Payment` (`payments`) | `userId`, `status` pending/submitted/confirmed/failed, `chainId`, `fromAddress`, `toAddress` (always from server config), `amountWei` (decimal string), `tokenAddress` (null = ETH), `txHash` (only while submitted/confirmed), `releasedTxHashes[]`, failure code/reason, `blockNumber`, `expiresAt`, timestamps | → User; **unique partial index on `txHash`** (one tx can back one payment) |
| `WalletNonce` (`walletnonces`) | `userId`, `address`, `chain`, `nonce`, `message`, `expiresAt` | unique (`userId`, `address`, `chain`); TTL index on `expiresAt` |

All models use Mongoose timestamps (`createdAt`, `updatedAt`).

## 6. Money and Web3

- **Networks: testnets only.** EVM is **Sepolia** (chain id 11155111; `packages/web3/src/evm/chains.ts`, default public RPC `https://rpc.sepolia.org`). Solana is **devnet** (`https://api.devnet.solana.com`, `packages/web3/src/solana/config.ts`). The code has no mainnet chain definition.
- **Custody: non-custodial.** The backend never holds a private key or recovery phrase, and never signs.
  - **External wallets** (MetaMask-style `window.ethereum`, Phantom-style Solana provider) sign in the extension.
  - **In-app wallet** (EVM only): the 12-word phrase is generated in the browser. It's stored only as an encrypted vault (PBKDF2-HMAC-SHA256 + AES-GCM via WebCrypto, `packages/web3/src/wallet/vault.ts`) in `localStorage` under `beryva:wallet-vault:<userId>`, unlocked with a wallet password that never leaves the browser, and auto-locked after 10 minutes idle and on log-out. Transactions are **signed in the browser** and only the signed raw transaction is sent.
- **Contracts and addresses (locations only):**
  - Payment assets (ETH, and the Sepolia USDC token contract) are in `packages/web3/src/evm/assets.ts`.
  - The payment recipient comes from the env var `EVM_PAYMENT_RECIPIENT_ADDRESS`; when it's unset, payments are disabled and every payment endpoint returns 503.
  - The only Beryva contract source is `contracts/evm/src/Counter.sol` (a demo). **No deployment records** exist (no `broadcast/` folder); deployed addresses are UNKNOWN or none.
  - The Solana program folder `contracts/solana/programs/beryva` is empty.
- **RPC providers:** `EVM_RPC_URL` (API side; when unset, the chain's public RPC). The browser never calls an EVM RPC directly: EVM reads and the in-app wallet's sends go through the API relay `POST /api/v1/wallet-rpc`. That relay requires sign-in, is rate-limited per user, and allowlists `eth_getBalance`, `eth_call` (only `balanceOf`), `eth_estimateGas`, `eth_getBlockByNumber`, `eth_maxPriorityFeePerGas`, `eth_gasPrice`, `eth_getTransactionCount`, `eth_sendRawTransaction` (Sepolia chain id enforced) and `eth_getTransactionReceipt`. Solana devnet balances are read directly from the browser. **No payment processor** (no Stripe or on-ramp).
- **Money-moving flows:**
  1. **Payment (ETH or USDC):**
     - The user creates a payment (`POST /payments`, sign-in). `fromAddress` must be one of the user's verified EVM wallets. The recipient and chain come from server config, never the client, and there's an open-payment cap and a TTL.
     - The user signs the transfer in their own wallet (an extension, or the in-app wallet via the relay).
     - The client submits the hash (`POST /payments/:id/submit`).
     - The API verifies on-chain (`POST /payments/:id/verify`): exact sender, recipient and value. For USDC it requires exactly `transfer(address,uint256)` and a matching `Transfer` event. It also enforces N confirmations (`EVM_PAYMENT_MIN_CONFIRMATIONS`, default 3) and the unique hash.
     - Statuses shown are always the API's. Verification runs only when a client calls verify (no background job).
  2. **In-app wallet send** (wallet page, "Send" tab): a free-form Sepolia ETH or USDC transfer from the in-app wallet. It's signed in the browser after unlock and broadcast through the relay. It needs sign-in plus the wallet password, and creates **no Payment record**.
  3. **Wallet linking** (not money-moving): the API issues a nonce message, the wallet signs it (EIP-191 for EVM, ed25519 via tweetnacl for Solana), and the API verifies and stores the wallet.

## 7. APIs and services

**Internal API** (base `/api/v1`, Express, JSON envelope `{ data, error }`):

| Group | Routes |
|---|---|
| Health | `GET /health` |
| Auth | `POST /auth/sign-up`, `/log-in`, `/log-out`, `/refresh`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` |
| Users | `GET /users/me`, `PATCH /users/me` (auth); `GET /users/:username` (public) |
| Communities | `POST /communities` (auth), `GET /communities`, `GET /communities/mine` (auth), `GET/PATCH/DELETE /communities/:slug`, `POST /communities/:slug/join` and `/leave`, `GET /communities/:slug/members`, `PATCH/DELETE /communities/:slug/members/:userId` |
| Posts and comments | `POST/GET /communities/:slug/posts`, `GET/PATCH/DELETE /posts/:postId`, `POST/GET /posts/:postId/comments`, `PATCH/DELETE /comments/:commentId` |
| Events | `POST/GET /events`, `GET /events/search`, `GET /communities/:slug/events`, `GET/PATCH /events/:eventId`, `POST /events/:eventId/register` and `/unregister`, `GET /events/:eventId/attendees` |
| Wallets | `POST /wallets/nonce`, `POST /wallets/verify`, `DELETE /wallets/:chain/:address` (all auth) |
| Payments | `POST/GET /payments`, `GET /payments/:paymentId`, `POST /payments/:paymentId/submit` and `/verify` (all auth) |
| Wallet RPC relay | `POST /wallet-rpc` (auth) |

Private communities, and their events and posts, return **404** (not 403) to non-members. CORS allows exactly one origin (`CLIENT_ORIGIN`) with credentials.

**Outside services and the data each receives:**
- **EVM RPC** (`EVM_RPC_URL` or the public Sepolia RPC): addresses, balance queries, signed transactions and tx hashes. URLs and keys are redacted from logs and errors.
- **Solana devnet RPC** (from the browser): linked Solana addresses for balance reads.
- **Etherscan (Sepolia)**: link-outs only, no API calls.
- **Email: none.** `apps/api/src/utils/mailer.ts` is a dev mailer that logs links outside production and sends nothing in production. `EMAIL_FROM` and `EMAIL_PROVIDER_API_KEY` exist only in the root `.env.example` and are **not read by any code**.
- **Webhooks:** none. **Background jobs and scheduled tasks:** none. Payment expiry is applied lazily on read or write, and the only time-based cleanup is MongoDB's TTL index on `WalletNonce`.
- **Realtime:** Socket.IO on the API's HTTP server (same port), with CORS for `CLIENT_ORIGIN` and JWT auth. It only logs connections; **nothing is emitted, and the web app has no socket client**.
- **File storage: none.** `avatarUrl`, `coverImageUrl` and `mediaUrls` are plain URL strings, with no upload endpoint.

## 8. UI

- **Component library:** no third-party library. `@beryva/ui` has one component, `Button` (variants primary/secondary/ghost/destructive), plus `buttonClassName()` for links styled as buttons. Everything else is page-level JSX with Tailwind classes (`apps/web/src/components/`: auth-card, text-field, post-card, event-card, home-cta, my-communities, payment-status-badge, page-loading, in-app-wallet/*).
- **Styling:** Tailwind CSS 3.4 with the shared preset `packages/config/tailwind.preset.ts`; `darkMode: "class"`.
- **Design tokens:** only `brand` (`#7C3AED`, foreground `#FFFFFF`) and border radii (`lg` 0.75rem, `md` 0.5rem, `sm` 0.375rem). Everything else uses Tailwind's default `neutral`/`red`/`green`/`yellow` palette.
- **Global styles** (`apps/web/src/app/globals.css`): Tailwind base, components and utilities; `:root { color-scheme: dark }`; `body { background-color: #0a0a0f; color: #f5f5f7 }`. The root layout sets `<html lang="en" className="dark">`.
- **Fonts:** no custom fonts (no `next/font`); browser default sans.
- **Shared layout:** the root layout wraps everything in `AuthProvider`. There is **no navigation bar, header or footer**. Per-route `layout.tsx` files only set metadata (titles use the form "Page · Beryva", with Open Graph title and description).
- **Mobile:** inline `StyleSheet` values that mirror the brand colour and background.
- **Planned:** a **full visual redesign** happens after the merge (stated in the phase 13 brief). UI copy such as em-dashes was deliberately left for it.

## 9. Config

**Env var names** (values intentionally omitted):

| Scope | Read by code | Listed in examples only (not read by any code) |
|---|---|---|
| API (`apps/api/.env`) | `NODE_ENV`, `PORT`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `CLIENT_ORIGIN`, `TRUST_PROXY`, `EVM_RPC_URL`, `EVM_PAYMENT_RECIPIENT_ADDRESS`, `EVM_PAYMENT_MIN_CONFIRMATIONS`, `PAYMENT_PENDING_TTL_MINUTES`, `PAYMENT_SUBMITTED_TX_TIMEOUT_MINUTES`, `RATE_LIMIT_WINDOW_SECONDS`, `RATE_LIMIT_AUTH_PER_IP`, `RATE_LIMIT_AUTH_PER_EMAIL`, `RATE_LIMIT_SESSION_PER_IP`, `RATE_LIMIT_WALLET_NONCE_PER_IP` | `EMAIL_FROM`, `EMAIL_PROVIDER_API_KEY` |
| Web (`apps/web/.env.local`) | `NEXT_PUBLIC_API_URL` (inlined at build; also feeds the CSP `connect-src`), `NODE_ENV` | `NEXT_PUBLIC_EVM_CHAIN`, `NEXT_PUBLIC_SOLANA_CLUSTER`, `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` |
| Mobile (`apps/mobile/.env`) | none found in `apps/mobile/app` | `EXPO_PUBLIC_API_URL` |
| Contracts | `EVM_DEPLOYER_PRIVATE_KEY` (`contracts/evm/script/Counter.s.sol`), `EVM_RPC_URL` (`foundry.toml`); the Anchor wallet path is set in `Anchor.toml` | `SOLANA_RPC_URL`, `SOLANA_DEPLOYER_KEYPAIR_PATH` |

**Ports:** web 3000, API 4000 (HTTP and Socket.IO), MongoDB 27017.

**Scripts** (root, via Turbo): `pnpm dev`, `pnpm dev:web` (API + web), `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm clean`. Per app:
- **Web:** `next dev`, `next build`, `next start`, and `next lint` (deprecated in Next 16).
- **API:** `tsx watch src/index.ts` for dev; `tsc` then `node dist/index.js` to build and run.
- **Mobile:** `expo start`.

**Docker:** `infra/docker/docker-compose.yml` runs `mongo:7` (container `beryva-mongodb`) and the API built from `apps/api/Dockerfile` (Node 20 alpine, port 4000). The web app is not containerised; the README says it is meant for Vercel and the API for Render or Fly.io (not confirmed by any deploy config: no `vercel.json` or `fly.toml`).

**Web security headers** (`apps/web/next.config.js`, all routes):
- `Content-Security-Policy`:
  - `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`
  - `img-src 'self' https: data:`, `style-src 'self' 'unsafe-inline'`
  - `script-src 'self' 'unsafe-inline'`, plus `'unsafe-eval'` in dev only
  - `connect-src 'self' <API origin> https://api.devnet.solana.com`
- `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, and HSTS in production.
- `poweredByHeader: false`.

The API uses `helmet()` defaults.

## 10. Quality

Checked on this machine on 2026-10-14 against `d88f46d`, without writing build artifacts:

| Check | Result |
|---|---|
| Test framework | Vitest 2 (+ supertest; API tests use an **in-memory MongoDB** and fake chain/RPC readers, so they're offline) |
| Tests | **500 passed, 0 failed**: api 424 (16 files), web3 62 (2 files), sdk 14 (1 file). Web, UI, types and mobile have no tests. |
| Typecheck | `tsc --noEmit` passes in all 7 workspaces (api, web, mobile, sdk, types, ui, web3) |
| Lint | ESLint passes with no errors in all 7 workspaces. The web app was linted with `eslint` and its `next/core-web-vitals` config, which is what `next lint` runs. |
| Build | Not re-run for this handoff (it writes `.next`/`dist`). `pnpm build` passed on this same code during phase 13 verification on 2026-10-14. |
| CI | `.github/workflows/ci.yml` runs on push and PR to `main`: install (frozen), lint, typecheck, test (with a `mongo:7` service), build, on Node 20. |

## 11. Security and launch state

There is **no audit report file in the repository**, so findings from a "pre-launch audit" document are UNKNOWN. What is known from the code and from checks run during phases 11 to 13:

**Dependency audit** (`pnpm audit --prod`, run 2026-10-14 during phase 12):
- 1 critical, 29 high, 20 moderate.
- **No advisories against `next` or `react`.**
- The critical and almost all highs are in **mobile build tooling** (Expo CLI/Metro: `tar`, `@xmldom/xmldom`, `image-size`, `node-forge`, `braces`), which doesn't ship in the web app.
- `postcss@8.4.31` is pinned inside Next (build time only).
- Moderate runtime ones: `qs` and `morgan` (API), and `uuid`/`stream-json` via `@solana/web3.js`.

**Known issues and limitations:**
- No transactional email provider, so email verification and password reset can't work in production.
- CSP still allows `'unsafe-inline'` scripts (moving to nonces is a noted follow-up in `next.config.js`).
- Rate-limit counters are in-memory and per process (not shared across instances).
- Unknown or private community, event and post pages render the not-found page client-side with HTTP 200. Only public profiles return a real 404.
- Realtime is scaffolding only; file uploads don't exist; mobile is a placeholder.
- Payment verification only happens when a client calls `verify` (no worker), so a payment left open is only expired lazily.
- The README is stale (it still describes Phase 1 and Next 14).

**Launch blockers** (inferred from the code; no launch checklist exists in the repo):
1. Testnet only by design. Moving to mainnet needs new chain and asset definitions and a deliberate review.
2. An email provider.
3. Production secrets and config (`JWT_*`, `CLIENT_ORIGIN`, `TRUST_PROXY`, `EVM_RPC_URL`, `EVM_PAYMENT_RECIPIENT_ADDRESS`).
4. No deployment configuration in the repo.
5. The contracts are not built (only `Counter.sol`), and nothing is audited (`contracts/evm/README.md` says so).

## 12. Merge notes (target: Next.js + MongoDB/Mongoose + Supabase Realtime + Cloudinary)

- **Architecture mismatch:** Beryva is a **pnpm 9 + Turborepo monorepo** with a separate **Express API on port 4000**. The web app calls it cross-origin (`NEXT_PUBLIC_API_URL`, CORS with credentials). If Beryl serves its API from Next.js route handlers, the Express routes need porting or proxying, and the CORS, cookie path and CSP `connect-src` assumptions change.
- **Package names:** `@beryva/web`, `api`, `mobile`, `types`, `sdk`, `web3`, `ui`, `config`. The shared code is TypeScript source compiled through `transpilePackages`.
- **Versions to align:** Next **15.5.28** and React **19.3.1** (Beryl's versions are UNKNOWN), Mongoose **8.x**, Tailwind **3.4** (a clash if Beryl is on Tailwind 4), TypeScript 5.9, ESLint **8** with `next lint`, and zod **3**. Mobile pins React 18 and Expo 52.
- **Mongoose model names likely to collide:** `User`, `Community`, `Membership`, `Post`, `Comment`, `Event`, `EventRegistration`, `Payment`, `WalletNonce` (collections `users`, `communities`, `posts`, …). `User` is the most likely clash. Beryva's `User` embeds `connectedWallets[]` and `tokenVersion`, and stores `passwordHash` (bcrypt).
- **Auth model:** Beryva runs its own JWT auth: a Bearer access token in memory plus the httpOnly refresh cookie `beryva_refresh_token` (path `/api/v1/auth`, set by the API origin). If Beryl uses a different auth system (Beryl's is UNKNOWN), user identity (`User._id` as JWT `sub`) and every `requireAuth`/`optionalAuth` route need mapping.
- **Realtime:** Beryva's Socket.IO server is unused (no events, no client), so it can be dropped in favour of Supabase Realtime. Supabase's `wss://`/`https://` endpoints must be added to the CSP `connect-src` in `next.config.js`, or they'll be blocked.
- **Cloudinary:** Beryva has no uploads; `avatarUrl`, `coverImageUrl` and `mediaUrls` are plain URL fields, so Cloudinary URLs fit. The CSP `img-src 'self' https: data:` already allows them. Uploads would also need `connect-src` (direct upload) or a server route.
- **Ports:** 3000 (web), 4000 (API and Socket.IO), 27017 (Mongo). They clash if Beryl uses the same defaults.
- **Global styles:** `globals.css` forces a dark theme (`color-scheme: dark`, body `#0a0a0f`/`#f5f5f7`), `<html className="dark">`, Tailwind `darkMode: "class"`, and brand `#7C3AED`. All of this will interact with Beryl's global CSS and the planned redesign.
- **Security headers:** `next.config.js` sets a strict CSP and headers on `/:path*`. Merge carefully, or Beryl's scripts, iframes and endpoints may be blocked.
- **Browser storage keys:** `beryva:wallet-vault:<userId>` (the in-app wallet's encrypted vault; losing it without the recovery phrase loses the wallet) and `beryva:payment-tx:<paymentId>`. **Don't change the origin or clear these** without a migration plan; the wallet vault is per browser origin.
- **SEO and routing:** `app/robots.ts`, `app/not-found.tsx` and `app/error.tsx` exist and will clash with Beryl's equivalents. Route paths (`/profile`, `/wallet`, `/payments`, `/communities`, `/events`, `/posts`, `/log-in`, `/sign-up`, …) may collide.
- **Already planned for the integration** (from the repo and the phase 13 brief): a full visual redesign after the merge; UI copy left as is for it. Nothing else about the integration is written in the repo (UNKNOWN).

## 13. Remote sync and CI

- **Local vs remote:** `git ls-remote origin` (read-only, run 2026-10-14) shows `refs/heads/main` at **`d88f46d`**, the same as local `HEAD`. **Nothing is unpushed; Phase 13 is on the remote.** Local branches `master` and `phase7-work` (`f6eab71`) don't exist on the remote.
- **Latest CI result: UNKNOWN.** The repo is private, `gh` isn't installed and the public GitHub API returns 404, so run results couldn't be read. The workflow it would run is described in §10. For reference, the same lint, typecheck and test steps pass locally on this commit.
