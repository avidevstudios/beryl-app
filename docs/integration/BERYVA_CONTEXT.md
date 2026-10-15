# Beryva: context from the guide chat (for the Beryl merge)

## 1. Key decisions and why

**Direction change (Oct 6).** The owner said Beryva is mainly about real money: real wallets, crypto, a personal account for each user, and sending money to a local bank. Community features are secondary. Solana, NFTs and governance from the original roadmap were moved to after launch or dropped.

**Phase 8: ETH payments (Sepolia).** The user sends ETH directly to a recipient address set on the server (`EVM_PAYMENT_RECIPIENT_ADDRESS`). The backend checks the payment on chain itself and never trusts the browser: sender, recipient, exact amount (BigInt only), chain, receipt status, 3 confirmations, and that the block is not older than the payment (60s tolerance).
- A transaction hash is held only while a payment is submitted or confirmed. A failed payment releases its hash. This stops one user blocking another by submitting their hash first.
- Other rules: each payment is checked on chain at most once every 5s; a pending payment expires after 60 min; a submitted payment fails only after its transaction is still not found 30 min after the first "not found"; maximum 1 ETH; maximum 5 open payments per user.
- Request bodies reject unknown fields. Other users' payments return 404. The startup waits for the unique hash index to be built.

**Bug found only in the browser.** MetaMask used a 21,000 gas limit, which now fails on Sepolia when sending to an address that has never been used (about 207k gas is needed). The fix: every send estimates gas first and adds a 20% buffer. Never send without a gas value.

**Phase 9: USDC (Sepolia).** USDC at `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, 6 decimals, in a server-side asset list. The client only picks an asset name ("ETH" or "USDC"). A payment confirms only if there is exactly one Transfer event from that token contract with the exact sender, recipient and amount. Maximum 1000 USDC.

**Phase 10: wallet custody decision (made by the owner).** Each user controls their own wallet; Beryva never holds, sees or can recover keys.
- The browser creates a 12-word recovery phrase. It is encrypted (PBKDF2-SHA256, 600k iterations, AES-256-GCM) with a wallet password that is separate from the login password and at least 10 characters, and stored in the browser's localStorage per user.
- The wallet locks after 10 minutes and on logout.
- It is linked to the account through the existing sign-a-message flow as an `in_app` wallet, at most one per user.
- An authenticated relay (`/api/v1/wallet-rpc`) with a fixed list of allowed methods keeps the RPC key on the server.
- Tested in the browser: create, fund, send, pay, and restore in a fresh browser profile.

**Phase 11: security hardening.**
- JWT secrets are required in production.
- Auth routes, the wallet nonce and Socket.IO are rate-limited or need login.
- On a 401, the app refreshes the session once and retries; parallel requests share one refresh. Only a 401 from the refresh call logs the user out; network errors and 5xx don't.
- Logout revokes the refresh token.
- Public profiles no longer show wallet addresses.
- Username rules apply to new accounts.
- The web app sends security headers and a CSP, with no X-Powered-By header.

**Phase 12.** Next.js 15.5.28 with React 19.3.1, which removed every Next.js critical advisory. The mobile app stays on Expo 52 with React 18.

**Phase 13.** Functional fixes only: 404 and error pages, loading states, page titles, robots.txt and accessibility. There were no visual changes, on purpose, because Beryl's redesign comes later.

## 2. Deferred or unfinished on purpose
- Mainnet, tokens other than USDC, bank payouts and identity checks (KYC), legal pages, and a cookie notice.
- No email provider: the mailer only writes to the log, and email verification isn't required for wallets or payments.
- Visual design: colours and contrast, navigation, favicon. All left for the redesign.
- The CSP still allows inline scripts (`'unsafe-inline'`); moving to nonces is a planned follow-up.
- Rate limits are kept in memory per process.
- Logout signs out every device.
- Pages for unknown communities, events and posts return status 200 (deliberately, so private communities aren't exposed).
- `node dist` and the Docker runtime are broken because the workspace packages ship TypeScript source. This predates Phase 8.
- Remaining dependency advisories are mostly in Expo build tooling.
- Not confirmed in this chat: whether CI passed for the Phase 11, 12 and 13 pushes, and whether Phase 13 was pushed.

## 3. Known risks (money and wallets)
- **Keys in the browser:** an XSS bug could steal the encrypted wallet or sign while it is unlocked. A weak wallet password can be cracked offline. JavaScript memory can't be securely wiped. Agreed rule: before any real money moves, the key handling gets an independent security review, or it is replaced by a specialist wallet provider.
- 3 confirmations is not finality; a chain reorganisation after confirmation would not be caught.
- Smart-contract wallets aren't supported.
- Any logged-in user can use the RPC relay within its rate limit.
- The refresh cookie is `SameSite=Lax`, so logins may not persist if the web app and the API are hosted on different domains. The hosting setup is undecided.
- Regulation: holding customer funds and paying out to banks is regulated (in Nigeria by the SEC and CBN, among others). The owner was told to get legal advice, and that bank payouts must go through a licensed partner. Everything so far is testnet only.

## 4. Owner's rules for this work
- The guide chat only guides and reviews. It does not run code, push, or connect the GitHub repo.
- the build tooling in VS Code does all inspection, coding and testing: one prompt per phase covering inspect → plan → implement → verify → self-audit → report. It must stop and ask on any deviation, and never weaken validation or skip tests.
- the build tooling makes no git writes. The owner commits and pushes, and only after testing in the browser. Every phase so far had at least one problem that only the browser test caught.
- Verification each phase: `pnpm install --frozen-lockfile`, lint, typecheck, test, build, then delete `apps/web/.next`.
- Replies stay brief; browser checks go one step at a time.
- Never share the recovery phrase, private keys or `.env` contents.
- Local dev: run `pnpm dev:web` (Expo's dev server crashes on this machine). MongoDB runs from the `mongodb` service in `infra/docker/docker-compose.yml`. The pnpm warning about the `"pnpm"` field is harmless (a global pnpm 11 hands off to 9.12.0).

## 5. Integration plan already agreed
1. A read-only, side-by-side inspection of both projects: stack, sign-in, database, APIs, dependencies, deployment.
2. An integration plan, reviewed by the owner before anything changes.
3. Integration phase by phase, each tested and approved. No code copied blindly.
4. A full UI redesign of Beryl, including the Beryva section.
5. Then for the combined product: emails, legal pages, bank payouts with KYC, and going live (hosting, domain, mainnet, independent security review). The merge was timed to come before these so each is built once.