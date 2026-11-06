# Beryva (money area): phases I-3 to I-7

Test networks only: Ethereum Sepolia (ETH, test USDC), Solana devnet (SOL) and Bitcoin signet (BTC). I-3 brought wallet linking (no keys, no sending), I-4 the in-app wallet and the Beryva lock, I-5 sending, receiving, history and crypto in chat, I-6 prices, the portfolio and Beryva Swap, I-7 naira accounts, KYC, transfers and buying and selling with naira (at the end of this file).

## What a person sees

1. **Wallet tab, first visit:** "Open your Beryva wallet". A short notice that Beryva runs on Sepolia, a test network, and nothing in it has real money value. They tick "I understand…" and press Open Beryva. The server stores that they agreed, which notice version, and when (`BeryvaAccount`).
2. **Wallet screen:** a "Test network" badge and notice, linked wallets (nickname, main marker, short address with copy, Sepolia ETH and test USDC balances, View on Etherscan), Refresh and pull to refresh, faucet links, and "Beryl will never ask for your recovery phrase or private key."
3. **Link a wallet:** pick a browser wallet (MetaMask and others) or a phone wallet (WalletConnect), approve the connection, then sign Beryl's Sign-In with Ethereum message. Signing is free and moves nothing.
4. **Each wallet's menu:** Rename, Make main wallet, Unlink wallet (with a confirm step).

## Rules (all enforced on the server)

- **Sign-In with Ethereum (EIP-4361).** `POST /api/beryva/wallets/nonce` builds the whole message on the server: site domain and URI from `NEXT_PUBLIC_APP_URL` (never from the request), chain 11155111, a fresh nonce, issued and expiry times (10 minutes). `POST /api/beryva/wallets` checks the domain, URI, chain, version, expiry and that it's exactly the message issued to this user for this address. It then claims the nonce in one atomic update (used once, even if the signature then fails) and checks the signature: offline for plain wallets, through the chain for smart-contract wallets (EIP-1271, and ERC-6492 for wallets not deployed yet).
- **One address, one Beryl user** (unique index). "Already linked to another account" is only said after the signature proves ownership. Relinking your own wallet changes nothing.
- **Up to 5 wallets per user.** The slot is taken atomically (`BeryvaAccount.walletCount`), so two links at once can't pass the limit.
- **One main wallet** (partial unique index). The first wallet is main; unlinking the main one makes the oldest remaining one main.
- **Audit log** (`WalletAuditLog`): every link and unlink with user, time, address, session, device ("Chrome on Windows") and IP. Never edited by the app.
- **Security alert** on every link and unlink: an in-app notification (it can't be switched off) and an email: "A wallet was linked to your Beryl account. If this wasn't you, …".
- **Never stored or asked for:** private keys, recovery phrases, passwords to wallets. Beryl stores public addresses only and can't move anything from a linked wallet: every action needs the owner's wallet to sign. A stolen Beryl session can see addresses and test balances, nothing more.
- **Rate limits** per user: open 10/hour, nonce 10 per 10 min, link 10 per 10 min, unlink 10 per 10 min, rename and make main 30 per 10 min, balances 30/min.
- **Balances** are read on the server only, through `BERYVA_SEPOLIA_RPC_URL`, cached 15 seconds per address. If the RPC fails: "Couldn't reach the Sepolia network. Try again in a minute." The RPC URL and key never reach the browser or an error message.
- **Off switch:** `BERYVA_ENABLED` not `true` = the Wallet tab says "Beryva isn't available right now" and every `/api/beryva` route answers 404.

## Tokens

- **Sepolia ETH**, the network's own coin.
- **Test USDC**: Circle's official Sepolia USDC, `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, 6 decimals. Chosen because it's from Circle (the issuer of real USDC), has its own free faucet (https://faucet.circle.com), behaves like real USDC (6 decimals), and Beryva already verified it on chain and used it in its tests.

## Env vars

| Name | Where it's read | What it is | What to do |
|---|---|---|---|
| `BERYVA_ENABLED` | Server only | `true` turns the money area on. | Set `BERYVA_ENABLED=true` in `.env.local` to use it. Leave it empty in production until you're ready. |
| `BERYVA_SEPOLIA_RPC_URL` | Server only | Sepolia RPC endpoint for balances and smart-contract wallet checks. Usually holds an API key. | Required in production. Create a free key at Alchemy (https://dashboard.alchemy.com, new app on Ethereum Sepolia) or Infura (https://developer.metamask.io, Sepolia endpoint). In development, empty uses a free public endpoint. |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Browser (public by design) | Turns on phone wallets through WalletConnect, and only then allows WalletConnect's origins in the CSP. | Create a free project at https://dashboard.reown.com and copy its Project ID. |

## CSP

Only when `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` is set (see `lib/security/allowed-origins.ts` for each reason): `wss://relay.walletconnect.org`, `https://api.web3modal.org`, `https://pulse.walletconnect.org` (connect-src) and `https://fonts.reown.com` (font-src). Browser wallets need no origin. No Permissions-Policy change (no passkeys yet).

## Brought over from Beryva (reviewed, not copied blindly)

| Beryva file | Beryl file | Changes |
|---|---|---|
| `packages/web3/src/evm/chains.ts` | `lib/beryva/chains.ts` | Same Sepolia definition. The default RPC is now a server-side development fallback (`rpc.sepolia.org` no longer answers reliably); added the chain list, explorer helper and faucets. |
| `packages/web3/src/evm/assets.ts` | `lib/beryva/assets.ts` | Same ETH and USDC entries. Per-payment maximums removed (they belong to I-5 payments); display names added; addresses checksummed. |
| `packages/web3/src/evm/client.ts` (`isValidEvmAddress`, `normalizeEvmAddress`) and `wallet/transfer.ts` (`parseRecipientAddress`) | `lib/beryva/address.ts` | Beryva's regex accepted a mixed-case address with a wrong checksum; now EIP-55 is checked. Errors are returned, not thrown. |
| `wallet/transfer.ts` (`parseAssetAmount`, viem's `formatUnits`) | `lib/beryva/units.ts` | Same parsing rules; returns a result; `formatAmount` added for balances (rounds down, never up). |
| `evm/client.ts` and `wallet/transfer.ts` (`readWalletBalances`) | `server/beryva/chain-reader.ts` | Server-only (Beryva relayed browser RPC calls through its API); timeout, retry, and one error type that never contains the RPC URL. |
| `apps/api/src/utils/wallet-signature.ts`, `routes/wallets.route.ts`, `models/wallet-nonce.model.ts` | `server/beryva/siwe.ts`, `server/beryva/wallet.service.ts`, `models/beryva/*` | Beryva's message was "a rough analog of EIP-4361"; now real EIP-4361 with server-side domain, URI, chain and time checks, EIP-1271 support, the nonce consumed before the signature check, the 5-wallet limit, nicknames, main wallet, audit log and alerts. Solana and the in-app wallet kind were left out. |
| Tests: `wallet-transfer.test.ts` ("recipient and amount validation"), `apps/api/src/__tests__/wallets.test.ts` | `tests/beryva/web3-core.test.ts`, `tests/beryva/wallet-link.service.test.ts` | Same cases adapted to Beryl's helpers and services, plus new ones. |

Not brought over in I-3: the in-app wallet (vault, recovery phrase), transfers and the RPC relay (I-4 and I-5), Solana, Beryva's Express routes.

## Phase I-4: the Beryva in-app wallet and the Beryva lock

The full design, the threat model and what changed while building it: `docs/beryva-key-design.md`. In short:

- **Non-custodial.** The browser makes one 12-word recovery phrase. ETH and USDC (Sepolia, `m/44'/60'/0'/0/0`), SOL (Solana devnet, `m/44'/501'/0'/0'`) and BTC (Bitcoin signet, `m/84'/1'/0'/0/0`) all come from it, so MetaMask, Phantom and Sparrow show the same addresses. Every secret lives in a Web Worker on the key pages and is wiped after each step. The server stores public addresses and nothing that can open the wallet.
- **The Beryva lock:** a passkey (with PRF where the device supports it) or a 6-digit PIN per device. The PIN can't be guessed offline: each try needs this device's non-extractable key and a server answer (an RFC 9497 OPRF), the server counts every try, waits after 5 and 8 wrong ones, and after 10 deletes the device's key so the PIN never works there again.
- **Needed to open the Wallet area** (balances, addresses, receive, security). Auto-lock after 5 minutes idle, 30 minutes in total, the tab hidden for a minute, log out, or the session being revoked.
- **Setup:** the phrase shown once (hidden until "Reveal"), a 3-word check, a PIN, then a passkey if the device can make one.
- **Recovery:** a new device opens the wallet with a synced passkey or the phrase (the phrase must belong to the account's wallet). "Show recovery phrase" again after a fresh check. Lost everything: "start over" with an email code and a 72-hour wait that anyone who can still unlock can cancel. **Nobody can recover a lost phrase, not even Beryva support.**
- **Security events** (setup, wrong PINs, lockouts, the PIN turned off, showing the phrase, new devices, restores, removed devices, passkeys, PIN changes, start over) go to the audit log and send an in-app alert and an email.
- **Key pages** (`/wallet/keys/…`) run outside the app shell under a stricter CSP: no outside origin, workers from Beryl only, and Trusted Types in production.
- **Sending** arrived in I-5 (below).

### Env vars added in I-4 (all server-only)

| Name | What it is | What to do |
|---|---|---|
| `BERYVA_OPRF_KEY_ENCRYPTION_KEY` | Encrypts each device's PIN key (OPRF key) in the database. A secret. | Required in production: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Development falls back to a fixed development key. Changing it turns every device's PIN off (people unlock with a passkey or their phrase and set a new PIN). |
| `BERYVA_ORIGIN` | The exact origin of the wallet pages, for passkeys. | Empty = `NEXT_PUBLIC_APP_URL`'s origin. `npm run dev:phone` sets it to the tunnel. |
| `BERYVA_RP_ID` | The passkey relying party ID. | Empty = the origin's host name (localhost in development). **Production must use the shared parent domain** (for example `beryl.app`, never `wallet.beryl.app`); changing it later breaks every passkey. |
| `BERYVA_SOLANA_RPC_URL` | Solana devnet RPC for SOL balances. | Empty = the public devnet endpoint in development. Required in production (a free devnet endpoint from Helius or Alchemy). |
| `BERYVA_BITCOIN_ESPLORA_URL` | An Esplora API for signet balances. | Empty = `https://mempool.space/signet/api`. |

### Passkeys under `npm run dev:phone`

They work: the script sets `BERYVA_ORIGIN` and `BERYVA_RP_ID` to the tunnel's https address. The tunnel's address changes every run, and passkeys and device PINs belong to one address, so what you set up on the phone only works for that run. Next run, restore with the recovery phrase (or a passkey made on the same run).

### Faucets

Sepolia ETH (Google Cloud), test USDC (Circle, pick Ethereum Sepolia), devnet SOL (faucet.solana.com), signet BTC (signetfaucet.com, alt.signetfaucet.com).

## Phase I-5: send, receive, history and crypto in chat

### What a person sees

- **Send** (`/wallet/send`): pick the asset, type a wallet address or a Beryl `@username`, the amount (with **Max**, which leaves room for the fee) and, for BTC, the speed (Slow, Normal, Fast). The limits are shown before anyone hits them. **Review:** recipient (with name and avatar for a Beryl user), network, amount, network fee, total, estimated time, a warning the first time you send to an address, and a "Test network" label.
- **Confirm** (`/wallet/keys/send/[sendId]`, a key page): the page reads the unsigned transaction itself and shows what the wallet will sign, then asks for the Beryva lock (a passkey, or the PIN). The lock check covers that exact transaction.
- **Status and receipt** (`/wallet/tx/[transferId]`): Pending, Confirmed (with the confirmation count) or Failed (with a plain reason), updating live; amount, asset, network, from, to (Beryl names when known), fee, time, the hash with an explorer link, and **Share receipt** (the system share sheet, or a copy).
- **History** (`/wallet/history`): all four assets, in and out, newest first, with filters by asset and direction. The wallet home shows the latest few, and Send and History buttons.
- **Crypto in chat:** "Crypto" sits next to Media and File in the "+" menu of 1:1 chats and groups (in a group you pick the member). It's the same send flow and lock. A **payment bubble** (amount, asset, live status) appears on both sides; the sender and the recipient tap it for their receipt. If the person has no Beryva wallet yet, you can send them an invite message instead.
- **Wallet security:** "Let people send to me by username" (on by default), and "Confirm sends with a passkey on this device" on a device whose passkey has no PRF.
- **Notifications:** sent, confirmed, failed, and crypto arriving in your Beryva wallet (`beryva_payment`).

### How a send works (`docs/beryva-key-design.md` 6.3)

1. **Review** (`POST /api/beryva/sends`, with an idempotency key from the send screen: the same key returns the same send). The server checks the recipient, refuses your own addresses, checks the balance and the per-send and daily limits, works out the fee and builds the unsigned transaction. A review lasts 15 minutes.
2. **Prepare** (`POST /api/beryva/sends/[id]/prepare`): the confirm page gets a fresh unsigned transaction when it's stale (always for SOL, whose blockhash is short-lived; after 45 seconds for the others).
3. **Lock check:** the PIN's lock proof, the passkey's challenge or the passkey gate covers the transaction's hash (`keccak256` of the unsigned EVM transaction, the Solana message hash, the Bitcoin txid). The server records a one-time **approval** for that hash, this session and this send, good for 5 minutes (`BeryvaApproval`).
4. **Sign:** the key worker decodes the transaction and refuses it unless it pays exactly the reviewed recipient and amount from this wallet with the approved hash (EVM: Sepolia chain id and a plain transfer or a USDC `transfer()` only; SOL: one system transfer plus compute budget only; BTC: every input ours, at most one output that isn't our change). It derives only the key it needs, signs and wipes.
5. **Submit** (`POST /api/beryva/sends/[id]/submit`): the server checks the signed transaction is exactly the approved one, signed by the wallet's key, then uses up the approval and claims the send in atomic updates (so a double submit sends once). It stores the hash and the signed transaction, then hands it to the network.
6. **Status:** checked when someone involved looks (the receipt, history, the wallet, a payment bubble), at most every 10 seconds. A transaction the network doesn't know yet is handed over again until it's dropped (EVM 30 minutes, BTC a day) or, on Solana, its blockhash expires.

A stolen Beryl session can't send: every send needs the Beryva lock, bound to that transaction, and the keys never leave the browser.

### Safety checks (all on the server; the send screen shows the same rules as people type)

- **Addresses:** Sepolia: EIP-55 checksum, not the zero address, not the USDC contract. Solana: base58 of exactly 32 bytes, not a program address. Bitcoin: a signet address (`tb1…` bech32 or bech32m, or base58 `m…`, `n…`, `2…`) with a valid checksum. An address of another network (an Ethereum address in the BTC field, a mainnet Bitcoin address) is refused with a message naming that network.
- **Your own addresses** (the in-app wallet, the Bitcoin change address, linked wallets) are refused.
- **First send to an address:** a warning on the review.
- **Balance:** the amount plus the most the fee can be. **USDC needs Sepolia ETH for gas**, and the message says how much.
- **Limits** (one file, `lib/beryva/send-config.ts`): per send ETH 1, USDC 1,000, SOL 10, BTC 0.05; per rolling 24 hours ETH 3, USDC 3,000, SOL 30, BTC 0.2. The daily limit is checked again at submit, so two sends at once can't both slip under it.
- **Rate limits** per user on every new route (`SEND_RATE_LIMITS` in the same file).
- **Audit log:** every approval, broadcast, refusal, confirmation and failure, with the send, asset, amount, recipient and hash (`WalletAuditLog`).

### Fees

- **ETH and USDC:** EIP-1559 (the network's max fee and priority fee). Gas is always estimated by the network. Sepolia charges more than 21,000 to send ETH to a new account or to an address with code (seen in the live tests: 207,391 for a new account), so any estimate above 21,000 gets 20% more room. Unused gas isn't charged.
- **SOL:** 5,000 lamports per signature plus a priority fee: at least 20,000 micro-lamports per compute unit (600 units), more when the network is busy (the median of recent fees). Devnet dropped a send without one during testing.
- **BTC:** the fee rate for Slow (144 blocks), Normal (6) or Fast (2) from the Esplora fee estimates, at least 1 sat/vB. Coins are picked with `@scure/btc-signer`'s `selectUTXO`; change below the dust limit (546 sats) goes to the fee. Change goes to the wallet's change address `m/84'/1'/0'/1/0`, which the browser registers (with a lock proof) the first time the wallet is open.

### History and receiving

Read from the networks on the server, with the same endpoints as balances; no indexer service. SOL: the address's recent signatures. BTC: the receive and change addresses' transactions on Esplora. USDC: `Transfer` logs, read forward from a stored block in chunks. Sends made through Beryl are in history from the send itself, for both sides when the recipient is a Beryva wallet. Opening history reads the networks at most every 30 seconds; a network that doesn't answer is named and everything already known is still listed. Transfers found on the first read of a wallet are listed but not notified.

**Not covered without an indexer:** ETH sent to a Beryva wallet from outside Beryl. Plain RPC can't list incoming ETH transfers, so it shows in the balance only. Phase I-6 adds the indexer (Alchemy) when `ALCHEMY_API_KEY` is set.

### Linked outside wallets

ETH and USDC can also be sent from a linked wallet (MetaMask, or a phone wallet through WalletConnect). Beryl reviews it the same way (limits, address checks, a fee estimate); the person's own wallet shows, signs and sends it on Sepolia. Beryl then records the hash (`POST /api/beryva/sends/[id]/external`) and checks on the network that the transaction is exactly the reviewed one (sender, recipient, amount); anything else is marked failed. No Beryva lock is needed, because Beryl can't move a linked wallet.

### The passkey gate (finishes I-4's "passkey without PRF")

On a device whose passkey has no PRF, the person can turn on "Confirm sends with a passkey on this device". The device gets a second slot, sealed under `HKDF(HMAC(D, OPRF(k_gate, input)))`. The server answers with `k_gate` only after a valid passkey signature over a send's challenge (never after a PIN guess), and only for that device. Revoking the device deletes `k_gate`.

### Data, routes and settings

- **New models:** `BeryvaSend` (one send, from review to confirmed or failed), `BeryvaTransfer` (a history row per person and direction), `BeryvaApproval` (a lock check bound to one transaction).
- **Changed:** `BeryvaAccount.sendByUsername`; `BeryvaDevice.gateOprfKey`; `BeryvaWallet.btcChange` and `scan` (where each network's history read has reached); `WalletAuditLog` send actions and fields; messages get type `payment` with a `payment` pointer (and chats' and groups' last-message type); notification type `beryva_payment`.
- **Routes** (all behind `BERYVA_ENABLED`, sign-in and rate limits): `POST /api/beryva/sends`, `GET|DELETE /api/beryva/sends/[id]`, `POST …/prepare`, `POST …/submit`, `POST …/external`, `GET /api/beryva/sends/limits`, `GET /api/beryva/sends/chat-members`, `GET /api/beryva/recipients`, `GET /api/beryva/history`, `GET /api/beryva/history/[transferId]`, `GET /api/beryva/payments/[paymentId]`, `POST /api/beryva/payments/invite`, `GET|PATCH /api/beryva/account/settings`, `POST /api/beryva/keys/gate`, `POST /api/beryva/keys/btc-change`.
- **No new env vars and no new dependencies** (viem, `@solana/kit`, `@scure/btc-signer` and the `@noble` and `@scure` libraries were already there).

## Phase I-6: prices, the portfolio and Beryva Swap

### Part 0: follow-ups from I-5

- **Incoming ETH and USDC (indexer).** Owner decision (2026-10-22): Alchemy's `alchemy_getAssetTransfers` (`server/beryva/indexer/alchemy.ts`). With `ALCHEMY_API_KEY` set, the history read lists ETH (plain and internal transfers, such as a swap's ETH payout) and USDC sent to or from the Beryva wallet anywhere, and arrivals are notified. This replaces the USDC log read. Amounts come from the exact hex value, never Alchemy's rounded number. Several transfers of one asset in one transaction become one row. A row made by a send or swap through Beryl is never changed by the indexer, because its tracker owns it. The read goes forward from a stored block (`BeryvaWallet.scan.evmIndexBlock`), 3 pages of 100 per direction per read. The same key gives a Sepolia RPC when `BERYVA_SEPOLIA_RPC_URL` is empty. Without the key, nothing changes from I-5, and history says outside ETH isn't listed.
- **A second provider** (`server/beryva/failover.ts`). Bitcoin signet: mempool.space, then Blockstream's Esplora (`https://blockstream.info/signet/api`), or the other way round when the first one set is Blockstream. Solana devnet: `BERYVA_SOLANA_RPC_URL`, then `BERYVA_SOLANA_RPC_FALLBACK_URL` (in development, the public devnet endpoint). A provider that doesn't answer goes to the back of the line for a minute. A real answer (a refused transaction, a 404) is never retried elsewhere. Balances, sends, status checks and history all use it.

### Prices and the portfolio

- **Source:** CoinGecko's Demo API (owner decision): `/simple/price` (USD, NGN and the 24-hour change of all four coins in one call) and `/coins/{id}/market_chart` (USD). Server-only; the browser never calls it. Free plan: 10,000 calls a month, 30 a minute.
- **Caching** (`lib/beryva/price-config.ts`), in the database (`BeryvaPriceCache`) for every server instance:
  - spot prices: 10 minutes
  - charts: 24H 1 hour, 7D 6 hours, 1M 12 hours, 1Y 24 hours
  - on top, at most 12 calls an hour for the whole server, which keeps a month under about 9,000
  - over the cap, or when CoinGecko doesn't answer, the last prices are shown with their time
  - with no prices at all, the screens say so and balances still show
- **Values:** the real coin's price times the test balance, worked out in integers (the price to 6 decimals, rounded down), **for display only**. Every screen with a value says "Test coins have no real value. Values use the real coin's price, for display only." NGN comes straight from CoinGecko, named on screen as "Indicative rate from CoinGecko: 1 USD ≈ ₦…". NGN charts are the USD chart at today's rate, and say so.
- **Wallet home:** the portfolio value in NGN or USD (a toggle remembered on this device), its 24-hour change (with its sign, so never by colour alone), and each asset's value and change. An asset whose balance couldn't be read is named as "Not counted".
- **Asset page** (`/wallet/asset/[asset]`):
  - the real coin's price and its 24-hour change
  - a price chart (24H, 7D, 1M, 1Y): plain SVG, readable in both themes, keyboard and touch readout, a "Show as a table" view
  - your balance and its display value
  - Send, Receive and Swap (SOL and BTC: "coming later")
  - that asset's history
- **Routes:** `GET /api/beryva/prices`, `GET /api/beryva/prices/[asset]/chart?range=24h|7d|1m|1y` (signed in; 60 a minute per user).

### Beryva Swap

Beryva's own pool on Sepolia (contracts, tests and audit list: `docs/contracts.md`). ETH and test USDC; SOL and BTC need bridges between networks and show as "Coming later".

- **Swap screen** (`/wallet/swap`), steps in order:
  1. Swap from the Beryva wallet or a linked wallet.
  2. Pick ETH or USDC and the amount.
  3. Read the live quote from the pool (refreshed every 15 seconds): about how much comes out, the minimum after slippage (0.5% unless changed, 0.1% to 5%), the pool price, the price impact (a warning from 1%, a strong one from 5%, refused above 30%), the pool fee (0.3%) and the network fee. Limits are shown up front: 1 ETH or 1,000 USDC per swap, 3 ETH or 3,000 USDC a day, counted apart from sends (`lib/beryva/swap-config.ts`).
- **USDC approval:** before a USDC to ETH swap, the screen says it's step 1 of 2. It allows Beryva Swap to use exactly the swap's amount (never unlimited), as its own transaction with its own small fee, confirmed with the Beryva lock on the same confirm key page. The swap screen then follows it until it confirms.
- **Review, then the confirm key page:** what goes in, about what comes out, the minimum, slippage, price impact, the network fee and the router's address. The key page reads the transaction itself and shows the minimum, that it pays out to this wallet, and its deadline. The Beryva lock covers that exact transaction. The key worker refuses to sign unless it's Beryva Swap's router on the right path, with the reviewed amount and minimum, a near deadline, and the output going to this wallet.
- **A fresh transaction keeps the reviewed minimum.** If the price moved past it, the network refuses to estimate it and the person gets a new quote, not a transaction that would revert and still cost a fee. A swap that reverts anyway (the price moved after signing, or the deadline passed) fails with "only the network fee was paid".
- **Status, receipt and history:** like I-5, in the same history. A swap is one line ("Swapped ETH for USDC"), and each side shows under its own asset. The amount received is the quote until the receipt's pool `Swap` event gives the real payout. The approval has its own line. Notifications: swap on its way, confirmed (with the real amount), failed. A swap's own payout isn't announced as an arrival.
- **Linked wallets** (MetaMask, WalletConnect) swap too. Beryl gives the exact call (and approval) to send, the wallet signs it, and Beryl checks on chain that the wallet sent exactly that call.
- **Audit log:** every step as `swap_created`, `swap_approved`, `swap_broadcast`, `swap_rejected`, `swap_confirmed`, `swap_failed` or `swap_external`, with the swap in `detail` ("swap 0.1 ETH for at least 294.52 USDC", "allow Beryva Swap to use 250 USDC").
- **Routes** (behind `BERYVA_ENABLED`, sign-in, the unlocked wallet and per-user rate limits):
  - `GET /api/beryva/swap/quote` (120 a minute)
  - `POST /api/beryva/swap/approvals` (20 per 10 minutes)
  - `POST /api/beryva/swaps` (30 per 10 minutes)
  - then the I-5 routes: `/api/beryva/sends/[id]`, `.../prepare`, `.../submit`, `.../external`
- **Data:**
  - `BeryvaSend.kind` ("transfer", "swap", "approve"), `swap` (the reviewed quote and the real payout) and `call` (a linked wallet's exact call)
  - `BeryvaTransfer.kind` and `swap`
  - `BeryvaWallet.scan.evmIndexBlock`
  - new `BeryvaPriceCache`
  - notification events `swap_sent`, `swap_confirmed`, `swap_failed`
  - audit actions `swap_*`

### Env vars added in I-6 (all server-only)

| Name | What it is | What to do |
|---|---|---|
| `ALCHEMY_API_KEY` | The indexer, and a Sepolia RPC when `BERYVA_SEPOLIA_RPC_URL` is empty. A secret. | Create an app on Ethereum Sepolia at https://dashboard.alchemy.com and copy its API key. |
| `COINGECKO_API_KEY` | Prices and charts (Demo plan). A secret. | Create a free Demo key at https://www.coingecko.com/en/api. Required in production; development without it uses the keyless public API. |
| `BERYVA_SOLANA_RPC_FALLBACK_URL` | A second Solana devnet RPC. | Optional (development falls back to the public endpoint). |
| `BERYVA_BITCOIN_ESPLORA_FALLBACK_URL` | A second signet Esplora. | Optional (Blockstream by default). |
| `BERYVA_DEPLOYER_PRIVATE_KEY` | The throwaway Sepolia key that deploys Beryva Swap. Not used by the running app. | Already generated in `.env.local`. Fund its address (`docs/contracts.md`). Never a mainnet key. |
| `ETHERSCAN_API_KEY` | Only to verify the contracts on Sepolia Etherscan. | Optional: Sourcify verification needs no key. |

### CSP

No change. Prices, the indexer and the pool are read on the server, and the chart is drawn in the page, so the browser talks to no new origin.

### New dependencies

None in `package.json`. The Solidity workspace (`contracts/`) uses Foundry, OpenZeppelin Contracts v5.7.0 and forge-std v1.17.0 (installed, not committed), and Slither for static analysis (outside the repo), all approved by the owner on 2026-10-22.

## Phase I-7: naira accounts, KYC, transfers and buying and selling with naira

**No real money.** Naira runs on Monnify's sandbox and Beryva's own simulators. Real naira is a pause point (`docs/INTEGRATION_PLAN.md` section 13): it needs licensed partners (a CBN-licensed payments provider, an SEC-registered crypto partner), a legal review and the owner's written go-ahead. Monnify's base URL is fixed to `https://sandbox.monnify.com` in code, and a test fails if a live naira endpoint appears in the naira code.

### Providers (owner decisions, 2026-10-23)

| Area | Provider | Real sandbox or simulated | Later |
|---|---|---|---|
| Naira account numbers, deposits, bank list, account name lookup, payouts | **Monnify** | Real sandbox (`MONNIFY_*` keys). Without the keys, or with `NAIRA_ACCOUNTS_PROVIDER=simulated`, the Beryva simulated bank | Monnify live, after the pause point |
| KYC (BVN, NIN, selfie, proof of address) | Beryva simulator | Simulated | Dojah |
| Crypto to and from naira | Beryva simulator (CoinGecko's NGN price, 0.5% spread each way, 1% fee, ₦100 minimum fee) | Simulated | Busha, after company registration |
| The on-chain part of buys and sells | Beryva's test-network treasury (Sepolia USDC, signet BTC) | Real test networks | Busha's own settlement |

Each area sits behind one interface (`server/beryva/naira/providers/types.ts`: `AccountsProvider`, `KycProvider`, `CryptoDesk`), picked in `providers/index.ts`. A real provider plugs in by implementing its interface. Every naira screen says what each area runs on ("Bank: Monnify sandbox", "ID checks: Simulated", "Buy and sell: Simulated").

### What a person sees

- **Wallet home:** the naira balance next to the crypto portfolio, with a Sandbox or Simulated label. It opens **Naira** (`/wallet/naira`).
- **Naira home:** the balance; your own account number (bank, number, name) with Copy and Share; your tier with what you can send at a time and what's left today; "Check for deposits"; "Simulate a deposit" (simulator only); the latest naira activity; statements.
- **Verify** (`/wallet/naira/verify`): the three tiers with what each asks for and allows, then the next step.
- **Send naira** (`/wallet/naira/send`): to a Beryva user by @username (instant, free) or to any Nigerian bank (bank list, the account's name looked up at the bank before the review, "In your name" or "Not in your name", the fee). Review, then the **naira key page** (`/wallet/keys/naira/[opId]`), where the Beryva lock confirms that exact transfer.
- **Buy or sell** (`/wallet/naira/trade`): USDC or BTC (USDT shows as "coming later": there's no USDT on Beryva's test networks). A live quote while you type (rate, fee, what you pay, what you get), then a firm quote on the review with a 60-second timer, and "Get a new quote" once it runs out. A buy is confirmed on the naira key page; a sell continues on the send key page, where your Beryva wallet sends the coins to the treasury with the Beryva lock.
- **Receipt** (`/wallet/naira/op/[opId]`): status (Done, In progress, Failed with the reason), who or which bank, amount, fee, total, the rate and the on-chain link for trades, the reference, and Share receipt. Moving ones update by themselves.
- **History:** naira is in the one history with crypto (`/wallet/history`), with an NGN filter.
- **Notifications** (`beryva_payment`, opening the naira receipt): deposit arrived, naira received from someone, sent, bank transfer done or failed, buy done or failed, sell done or failed.

### KYC tiers (`lib/beryva/naira/config.ts`)

| Tier | Needs | Balance cap | Per transfer | Out per 24 h | Buy and sell |
|---|---|---|---|---|---|
| 1 | Sign-in email (verified by its code) and a verified phone | ₦300,000 | ₦50,000 | ₦50,000 | No |
| 2 | Tier 1, a BVN or NIN matching the legal name and date of birth, and a selfie | ₦5,000,000 | ₦500,000 | ₦1,000,000 | ₦500,000 an order, ₦1,000,000 a day |
| 3 | Tier 2 and proof of address | none | ₦2,000,000 | ₦5,000,000 | ₦2,000,000 an order, ₦5,000,000 a day |

Naira needs Tier 1; buying and selling needs Tier 2. You must be 18 or older. **Kept:** the last 4 digits, the provider's reference, the verified legal name, the address (Tier 3) and when each check passed. **Never kept:** the full BVN or NIN, the date of birth, the selfie, the address document. While KYC is simulated, the selfie and document are read in the browser and only their SHA-256 is sent. Simulator rules: any 11 digits pass, ending in 0000 doesn't match, ending in 9999 isn't found. Every pass and fail is in the audit log.

**Phase A-1:** after the provider's check, a Tier 3 proof of address waits for an admin in the console's KYC review queue (`NairaKyc.tier3Review`), who approves it or turns it down with a reason the person reads on the verify screen. They get a notification either way. Admins can also freeze a person's money, raise their limits (four-eyes), adjust the ledger (four-eyes, balanced `adjustment` journals) and pause money features with kill switches (`docs/admin.md`).

The balance cap stops incoming Beryva transfers; a deposit from a bank is never refused (the bank has already sent it).

### The naira ledger (`server/beryva/naira/ledger.ts`, `models/beryva/naira/NairaJournal.ts`)

- **Double entry.** A journal is one document, written at once or not at all. Each line moves an amount in kobo as two balanced entries: a debit and a credit. Accounts: `asset:bank:<provider>` (cash at the accounts provider), `asset:crypto_desk:<provider>`, `liability:user:<userId>` (a person's balance), `liability:payouts_in_flight`, `liability:trades_in_flight`, `income:fees`.
- **Append-only.** The model refuses updates and deletes; a mistake is fixed by a reversing journal.
- **Balances come from the entries**, never a stored number. Amounts are whole kobo.
- **Idempotency key on every posting** (unique): posting it again moves nothing.
- **Never below zero, also under concurrency.** A posting that debits a person's balance claims that account's next sequence number (unique index) after checking the balance as of the sequence before; racing postings retry. Limits, velocity and the new-device check run inside the same loop, and what has gone out is read from the ledger itself, so of two confirms racing each other the second always sees the first.

| Movement | Lines |
|---|---|
| Deposit | bank → person |
| Beryva transfer | sender → recipient |
| Bank payout | person → payouts in flight (amount), person → fees (fee); then in flight → bank (done) or in flight → person and fees → person (failed or sent back) |
| Buy | person → trades in flight, person → fees; then in flight → crypto desk (delivered) or back to the person (failed) |
| Sell (once the coins confirm) | crypto desk → person (amount after the fee), crypto desk → fees |

### Webhooks (`server/beryva/naira/webhook.service.ts`)

`POST /api/beryva/naira/webhooks/monnify` (or `/simulated` for the simulator; only the active provider's path answers). In order: the raw body is stored with whether its signature verified (Monnify: HMAC-SHA512 of the raw body under the secret key, header `monnify-signature`, compared in constant time); a bad signature answers 401 and is never processed; each event has a key unique per provider (the transaction reference, or the payout reference and event), so a repeat or replay lands on the same row and isn't processed again; the first delivery claims it and processes it. A deposit is asked of Monnify again (`GET /api/v2/transactions/{ref}`) and credited only when Monnify confirms the same amount and account. A payout event makes Beryva ask Monnify for the payout's status before settling. Processing that fails answers 500 so Monnify retries. Rate-limited per IP; bodies over 64 KB are refused.

### Reconciliation (`server/beryva/naira/reconcile.service.ts`)

`npm run naira:reconcile`, or `POST /api/beryva/naira/reconcile` with `Authorization: Bearer <NAIRA_ADMIN_SECRET>` (the route doesn't exist without the setting; it stays for a scheduler). Phase A-1: admins run it and see past runs in the console's Money screen. The daily schedule (Vercel Cron or similar) is set at launch. Each run catches up with the provider (every account's deposits of the last 48 hours through the same idempotent path as the webhook, every processing payout's status, every moving trade on its network, the provider wallet's balance), then checks the ledger (all debits equal all credits, what Beryva holds equals what it owes plus fees, no balance below zero, money in flight equals the operations still processing) and stores the run (`NairaReconciliation`). It never edits a journal.

### Transfers, payouts and the Beryva lock

1. **Review** (`POST /api/beryva/naira/transfers` or `/payouts`, with an idempotency key from the screen). Access (an opened Beryva, an in-app wallet, an unlocked session), tier, a naira account, the amount (at least ₦100), the balance with the fee, the limits and fraud checks. A payout needs the account name from the bank first, and at Tier 1 only goes to accounts in your own name. The review stores an **intent hash** of exactly what moves (kind, amount, fee, recipient or bank account and name, the quote for a buy). It lasts 15 minutes.
2. **Lock check** on the naira key page. The PIN's lock proof, the passkey's challenge or the passkey gate covers that intent hash, through the same lock routes as a crypto send (`approvableIntent` and `createApproval` in `send.service.ts` look up the naira operation when the id isn't a send). The server keeps a one-time approval for this session, good for 5 minutes.
3. **Confirm** (`POST /api/beryva/naira/ops/[id]/confirm`): the approval is used up and the operation claimed in atomic updates (a double tap runs it once), then the ledger posting with the checks inside it. A stolen Beryl session without the lock can't move naira, and an approval for one operation can't confirm another.
4. **Payouts** go to Monnify with the operation id as the reference (Monnify refuses a reference it has seen, so a retry can't pay twice; Beryva asks for the status instead). Success settles; failed or sent back puts the money and the fee back; no answer leaves it in flight for the webhook, the next status check (every 15 seconds while someone looks, and at reconciliation) or, if Monnify never heard of it after 10 minutes, a refund.

**Fees:** Beryva transfers are free. Bank payouts: ₦10 up to ₦5,000, ₦25 up to ₦50,000, ₦50 above. Buy and sell: the simulated desk's 1% (at least ₦100).

**Fraud checks:** per-tier limits per transfer, per 24 hours and per trade; at most 10 outgoing naira movements an hour and 30 a day; a session signed in less than 24 hours ago can't move ₦100,000 or more at once; the bank account's name is matched against your verified legal name (or profile name) and shown on the review. Every naira movement, approval, refusal and identity check is in the audit log (`WalletAuditLog`, actions `naira_*`, with the operation in `opId` and kobo in `amount`).

### Buying and selling

- **Buy:** the firm quote (60 seconds) is bound into the intent hash. After the lock check, the quote must still be valid and the treasury must hold the coins; the naira and fee move to "trades in flight", the treasury builds, signs and sends the coins to your Beryva wallet (the I-5 quote and signing code, one send at a time per network under a shared lock so nonces and coins never collide). The buyer gets the usual crypto "in" row (not announced twice). Confirmed on chain: done. Refused or reverted: naira and fee back.
- **Sell:** the review makes the sell order and a crypto send from your Beryva wallet to the treasury, which expires with the quote (it can't be submitted after). You confirm it on the send key page with the Beryva lock. Once the network confirms it, the naira is credited at the quoted rate. A failed send credits nothing.
- The send tracker settles the naira operation when the on-chain leg confirms or fails; history, the receipt and reconciliation catch anything it missed.

### Statements

`GET /api/beryva/naira/statement?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv|pdf` (unlocked owner only, up to 366 days, Lagos time). Opening and closing balance, money in and out, every entry on the balance with a running balance (fees on their own line), then the crypto transfers of the same days. CSV cells that a spreadsheet would run as formulas are escaped. The PDF (pdf-lib, standard fonts) writes "NGN" instead of "₦" and drops characters the fonts can't draw. Both say "No real money".

### Routes (all behind `BERYVA_ENABLED`, sign-in, the unlocked Wallet area and per-user rate limits, `NAIRA_RATE_LIMITS`)

`GET /api/beryva/naira`, `POST /api/beryva/naira/account`, `POST /api/beryva/naira/deposits/check`, `POST /api/beryva/naira/simulate/deposit`, `GET /api/beryva/naira/kyc`, `POST /api/beryva/naira/kyc/identity`, `POST /api/beryva/naira/kyc/address`, `GET /api/beryva/naira/banks`, `GET /api/beryva/naira/banks/resolve`, `GET /api/beryva/naira/recipient`, `POST /api/beryva/naira/transfers`, `POST /api/beryva/naira/payouts`, `GET|DELETE /api/beryva/naira/ops/[opId]`, `POST /api/beryva/naira/ops/[opId]/confirm`, `GET /api/beryva/naira/quote`, `POST /api/beryva/naira/trades`, `GET /api/beryva/naira/statement`. Without a session: `POST /api/beryva/naira/webhooks/[provider]` (signature) and `POST /api/beryva/naira/reconcile` (admin secret). `GET /api/beryva/history` takes `asset=NGN`.

### Data

- **New models** (`models/beryva/naira/`): `NairaJournal`, `NairaOperation`, `NairaKyc`, `NairaAccount`, `NairaWebhookEvent`, `NairaReconciliation`, `BeryvaLock`.
- **Changed:** `BeryvaSend.naira` (the on-chain leg of a trade); `BeryvaApproval` also holds naira approvals (the operation id in `sendId`); `WalletAuditLog` actions `naira_*` and `opId`; notification events `naira_*` with entity type `naira_op`; history items of kind `naira`.

### Env vars added in I-7 (all server-only)

| Name | What it is | What to do |
|---|---|---|
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE` | Monnify sandbox keys. Secrets. The secret key also verifies webhooks. | Already in `.env.local`. |
| `MONNIFY_WALLET_ACCOUNT_NUMBER` | The sandbox wallet's account number, the source of payouts. | Copy it from the Monnify sandbox dashboard. Payouts stay hidden until it's set. |
| `MONNIFY_BANK_CODE` | Partner bank of new account numbers. | Optional (default 035, Wema Bank). |
| `NAIRA_ACCOUNTS_PROVIDER` | `simulated` forces the simulated bank. | Optional. |
| `NAIRA_SIMULATOR_SECRET` | Signs the simulator's webhooks. | Required in production only if the simulator is used. |
| `NAIRA_ADMIN_SECRET` | Protects the reconciliation route. | Set 32+ random characters for the scheduler. |
| `BERYVA_TREASURY_MNEMONIC` | 12 words of Beryva's test-network treasury. A secret. Test networks only. | Generated into `.env.local`. Fund its addresses (below). |

**Treasury addresses** (from `BERYVA_TREASURY_MNEMONIC`): Sepolia `0xd64f92685967567e29bfFBed4b3D8a80d1cf5769` (needs test USDC to sell to buyers, and Sepolia ETH for gas), Bitcoin signet `tb1q6u2zjsv8rdgtu9suvrgqmgds5kklllpqfjkn2u` (change `tb1qu97hfs7r4rj5dq47fajd35lv4elrqq8v6g7htj`). Unlike people's Beryva wallets, the treasury is custodial by design (Beryva's own float); it's never used on a real network.

### Monnify sandbox setup

1. Webhooks: in the Monnify sandbox dashboard, set the transaction completion and disbursement webhook URLs to `<public site>/api/beryva/naira/webhooks/monnify` (in development, the `npm run dev:phone` tunnel's https address). Without a public URL, "Check for deposits" and reconciliation still credit deposits.
2. A test deposit: send money to your naira account number with Monnify's sandbox bank simulator.
3. Payouts: set `MONNIFY_WALLET_ACCOUNT_NUMBER`. If Monnify asks for an OTP on each transfer, turn off two-factor authorisation for transfers in the sandbox settings (Beryva can't answer an OTP).

### CSP and dependencies

- **CSP:** no change. Monnify, prices and the networks are only called by the server; the naira key page is a key page and gets the stricter policy.
- **New dependency:** `pdf-lib` 1.17.1 (MIT, no native code) for PDF statements, approved by the owner on 2026-10-23.

## Phase W-1: wallet login and Beryl names (name.beryl)

### Wallet login (`server/services/wallet-auth.service.ts`)

- **Sign in with a wallet, no email.** The login page offers "Sign in with a wallet": Ethereum browser wallets (MetaMask and others, found with EIP-6963) use Sign-In with Ethereum on Sepolia; Solana wallets (Phantom and others, found with the Wallet Standard's window events, no npm package) use Sign-In with Solana (`lib/wallet-auth/siws.ts`, EIP-4361's layout with "your Solana account" and `Chain ID: devnet`).
- **The I-3 rules.** The server builds the exact message and stores it with its nonce (`models/SignInWallet.ts`, `WalletAuthNonce`): 10 minutes, used once in the same atomic update that accepts it, bound to one purpose (`signin` or `link`), one chain, one address and, for `link`, one account. Domain, URI, chain, times and the exact text are checked; Ethereum signatures with viem (plain wallets) or on chain (EIP-1271 and ERC-6492 smart wallets); Solana signatures with ed25519 (`@noble/curves`).
- **New accounts.** A wallet nobody uses yet gets a 15-minute pending token (a cookie, never a session) and goes through the normal profile step; `complete-profile` makes the account and attaches the wallet. If the wallet was taken meanwhile, the new account is removed again. A wallet signs in to one account only.
- **The Beryva wallet can't sign you in.** Its keys only open inside a signed-in session with the Beryva lock (`docs/beryva-key-design.md`), so it can't be the way in. Use MetaMask, Phantom or another outside wallet.
- **Settings → Sign-in.** An email account can add up to five sign-in wallets (Ethereum or Solana); a wallet-only account can add an email (proved with a 6-digit code) for recovery and notifications. The last way in can't be removed. Every sign-in, link, removal and added email is in the audit log (`signin_wallet`, `signin_wallet_linked`, `signin_wallet_removed`, `account_created_by_wallet`, `account_email_added`).
- **Warnings.** "An account made with a wallet can only be recovered with that wallet" shows on the profile step and in Settings while there's no email.
- **The same as email sign-in.** The same sessions and device list, sign-in refusals for suspended and banned accounts, per-IP and per-address rate limits (`WALLET_AUTH_RATE_LIMITS`). The admin console finds people by sign-in wallet and shows their sign-in wallets.
- **Database change.** `User.email` is optional now (unique and sparse). Run `npm run db:migrate-w1` once per database to rebuild the old index.

### Beryl names (`server/beryva/names/`, `lib/beryva/names/`)

- **Wallet → Names.** Search a name and see if it's free, reserved or taken; claim it; set it as primary; set its records (Ethereum, Solana and Bitcoin addresses and an avatar link); transfer it; release it. Transfer and release ask first. When the wallet can't pay rent and fees, the screen links the Solana faucet.
- **Which wallet.** The in-app Beryva wallet, or a Solana sign-in wallet such as Phantom. With the Beryva wallet, a name change is a send of kind `name`: the review, the confirm key page with the Beryva lock bound to the exact transaction, and the key worker reading the transaction back before it signs (`lib/beryva/names/tx.ts` `checkNameMessage`: one Beryl Names instruction, that name's account, this wallet alone, the reviewed new owner or records). With Phantom, the server builds the transaction and Phantom signs and sends it. Either way the server checks the chain first (free, or held by that wallet; enough SOL).
- **Verified badge.** Profiles show `name.beryl` with a check when the person's primary name, read on the server, is held by one of their own Solana wallets (Beryva or sign-in). Cached for a minute (`NameCache`), and a profile never waits more than 1.5 seconds for devnet.
- **Sending to a name.** In Send, typing `name.beryl` resolves it on devnet for the chosen asset: ETH and USDC use its Ethereum record, BTC its Bitcoin record, SOL its Solana record or else the wallet that holds it. The review shows the name and the address. The name is read fresh right before the review.
- **Admin console.** Names (read only): every name with its owner, the Beryl person behind that wallet, its records, the reserved list and the reserved-names authority.

### Routes

`POST /api/auth/wallet/message`, `POST /api/auth/wallet/verify`; `GET /api/settings/sign-in`, `POST /api/settings/sign-in/wallets/message`, `POST /api/settings/sign-in/wallets`, `DELETE /api/settings/sign-in/wallets/[walletId]`, `POST /api/settings/sign-in/email/code`, `POST /api/settings/sign-in/email`; `GET /api/beryva/names/lookup`, `GET /api/beryva/names/mine` (Beryva lock), `POST /api/beryva/names/actions`, `POST /api/beryva/names/refresh`, `GET /api/beryva/names/resolve`; `GET /api/admin/names`.

### Env vars added in W-1 (server-only)

| Var | What |
|---|---|
| `BERYL_NAMES_DEPLOYER_KEYPAIR` | The throwaway Solana devnet deployer and upgrade authority of Beryl Names (a JSON byte array). Only the deploy and `npm run names:devnet` read it; the app never does. |

### CSP and dependencies

No new browser origins (wallets talk to the page through window events, and explorer and faucet links are plain links). No new npm dependencies: Sign-In with Solana uses `@noble/curves`, the program client is hand-written on `@solana/kit`. Rust dependencies live in `solana/` (Anchor 1.2.1, LiteSVM 0.10, proptest 1).

## Phase W-2: creator tips, paid posts and IPFS storage

Contracts, the program, their tests and deployments: `docs/contracts.md`, "Creator tips and paid posts".

### What a person sees

- **Tip** on Channels posts (the action rail), Community posts (the action bar) and profiles. The sheet: the network (only those the creator can receive on), the coin (SOL or devnet USDC on Solana; ETH or test USDC on Sepolia), amount presets or your own amount (within `AMOUNT_LIMITS`), an optional note (up to 140 characters, only the creator sees it, never on chain), and how to pay: the **Beryva wallet** (the confirm key page with the Beryva lock) or one of your own **Phantom** or **MetaMask** wallets (it shows and sends the transaction itself). "Goes straight to the creator's wallet" and the test network label are always on the sheet.
- **Paid posts.** The author's menu has "Make this a paid post" (posts with photos or a video): network, coin, price and the wallet that receives the money. The sheet first says what changes: the full photos or video leave public storage and are kept encrypted on IPFS, a blurred preview stays, and copies people already saved of a post that was public can't be taken back. Feeds then show the blurred preview with **"Unlock for X"** (or "Sales are closed", "Not on sale yet"); after buying, the post opens. The author sees "Paid post, 0.05 SOL" (or "registering…").
- **Wallet → Creator** (`/wallet/creator`, behind the Beryva lock): earnings per network and coin after the protocol fee, top supporters (their Beryl name when the wallet is theirs), recent tips and sales with explorer links and notes, your paid posts with "Change price" and "Close sales" / "Reopen sales", and when each network was last read.
- **A payment's page** (`/wallet/creator/pay/[id]`): its steps (on Sepolia a USDC payment first approves exactly its amount, "Step 1 of 2"), then the receipt.
- **"Stored on IPFS"** under every Channels and Community post: the CID, and a sheet with each file's CID and gateway link, what IPFS is, and "Deleting the post removes Beryl's copy from IPFS. Copies that other people or services saved can't be removed by anyone." Paid posts: "Stored on IPFS, encrypted".
- **Notifications** (`beryva_payment`, can't be switched off like other receipts): "Bo tipped you 0.05 SOL", "Bo bought your paid post for 0.25 devnet USDC", "Your tip of … went through", "You unlocked a paid post for …". Tips and purchases are in the one history ("Tip to Ada", "Paid post from Bo") with receipts.

### How a tip or purchase works (`server/beryva/creator/payments.service.ts`)

1. **Review** (`POST /api/beryva/creator/payments`, with an idempotency key). On the server: the post or profile exists and the payer may see it (a Community post only if they can read the community); **no block either way**; the creator isn't suspended or banned (so a banned creator's paid posts can't be bought, nor can they be tipped); the **"Tips and paid posts" kill switch** and the whole-money switch are off and the payer isn't frozen; the amount is within the limits; a purchase needs an active, open paid post not already bought; the payer can afford it (with fees and the rent of the access account, and of the creator's USDC account when it doesn't exist yet, which the payer creates in the same transaction); no paying yourself. Rate-limited. A `CreatorPayment` holds what was reviewed.
2. **Pay.** From the Beryva wallet: `BeryvaSend` steps of kind `creator`, confirmed on the existing key page. The page and the **key worker** rebuild the reviewed intent's transaction and compare it byte for byte with what they're asked to sign (Solana: `checkTipsMessage`, only those instructions, those accounts in that order, those bytes, this wallet alone; Sepolia: `sameCreatorCall`, that contract, that calldata, that ETH, from this wallet). The Beryva lock is bound to that exact transaction (the I-5 approval), and the server relays only the approved transaction, checked again at submit along with the kill switch. From Phantom or MetaMask: the exact message or calls for that wallet (which must be one of the person's sign-in or linked wallets), then `POST …/payments/[id]/external` with the hash.
3. **Settle.** Confirmed only when the program's or contract's **own event** in that transaction names this payer, this creator, this amount (a purchase: at most the reviewed price) and this reference or post. Solana events count only when Beryl Tips itself logged them. A transaction can pay for one payment only. A mismatch or a reverted transaction fails the payment. Then: history rows on both sides, notifications, the **audit log** (`creator_tip`, `creator_purchase`, `creator_payment_failed`, and `creator_paid_post` / `creator_paid_post_changed` for paid posts), and for a purchase the access cache and the post's sale count.

Tips and purchases have their own limits (`AMOUNT_LIMITS` per payment) and their own kill switch; they don't count towards the send limits.

### Paid posts and access (`paid-posts.service.ts`, `access.service.ts`)

Making a post paid: each file is read from Cloudinary, **encrypted with AES-256-GCM** (a fresh key and nonce per file, bound to the paid post and the file's position; the file key is wrapped with the server's `IPFS_CONTENT_KEY`) and **pinned to IPFS as ciphertext**; a blurred preview is made on Cloudinary; only then the post points at the paid post, its public IPFS copy is unpinned and the original Cloudinary files are deleted. Then the creator registers the price on chain from their wallet (the Beryva wallet or Phantom / MetaMask), and that wallet is where buyers' money goes. If registering fails, the post stays paid (nothing is public again) and "Make this a paid post" offers to register it again.

**Who sees the full media:** `GET /api/beryva/creator/paid/[id]/media/[n]` decrypts on the server for the creator, and for someone whose wallet (Beryva, sign-in or linked) holds an **on-chain access record**: Beryl Tips' `Access` account on Solana, `hasAccess(key, buyer)` on Sepolia, cached for 60 seconds. Never across a block. A locked request gets the same "Not found" as a missing one. `Cache-Control: private, no-store`, byte ranges for video.

**Plainly: this is server-gated with on-chain proof, not trustless.** The encrypted files are public on IPFS, but only Beryl's server holds the key that opens them, so Beryl decides who sees them, and the chain is what it checks. A buyer who saves the decrypted media can share it, as with any paid content. Losing `IPFS_CONTENT_KEY` makes paid media unreadable. Making it trustless would need the key itself sold on chain (for example threshold encryption or a key-release network), which is out of scope for W-2. Feeds decide "locked or open" from Beryl's own records (confirmed purchases and the access cache), so a page of posts never waits for the chains; the media route checks the chain.

### IPFS (`server/services/ipfs`, owner decision 2026-10-29: Pinata)

- Every new Channels and Community post starts as "pending" and is pinned after the response (Next's `after()`): each file, then a metadata JSON (`beryl.post.v1`: type, id, kind, text, time and the files' CIDs; never the author's account id, email or anything else personal). Cloudinary keeps delivering the post.
- Deleting or removing a post unpins its files and metadata (and a paid post's encrypted files and preview). Copies other people pinned can't be removed by anyone; the app says so.
- Without `PINATA_JWT` posts stay "pending" and say why; paid posts can't be made. `npm run ipfs:backfill` pins posts that aren't on IPFS yet (older posts, failed pins).
- Pinata is called with plain `fetch` (no SDK) from the server only. Links use `IPFS_GATEWAY_URL` (default `https://ipfs.io`).
- **First live pins (2026-10-30, `npm run ipfs:backfill -- 1`):** a Community photo post, metadata [`bafkreifdjircufuy7zmu6jeeu3dhuciznefrzot67i5e6ikcer7netb6jy`](https://gateway.pinata.cloud/ipfs/bafkreifdjircufuy7zmu6jeeu3dhuciznefrzot67i5e6ikcer7netb6jy) and photo [`bafkreiahb3hj7fep2kv2oryb2lvjnbkb2j3hq7c2ra522rpjj6qhsrrswa`](https://gateway.pinata.cloud/ipfs/bafkreiahb3hj7fep2kv2oryb2lvjnbkb2j3hq7c2ra522rpjj6qhsrrswa); a Channels video post, metadata [`bafkreidcz3jnbm3v62utjxuvqidmvs656rpzxdba4wmdyz2yuidnspxp6i`](https://gateway.pinata.cloud/ipfs/bafkreidcz3jnbm3v62utjxuvqidmvs656rpzxdba4wmdyz2yuidnspxp6i) and video `bafybeiftakqs6ypz2vftb25urdyvutgo2njzcbsc7co5llg2iyp2wb5bea` (15.8 MB). Pinata's gateway served both metadata files; `ipfs.io` and `dweb.link` were rate-limiting (HTTP 429) from the test machine at the time.

### The event index and dashboard (`indexer.ts`, `dashboard.service.ts`)

Both chains' events go into `CreatorChainEvent`, and nothing is skipped: each cursor moves only past what was stored.

- **Solana:** Beryl Tips' signatures (paged back to the cursor), then each transaction's logs, oldest first, 40 per run (public devnet rate-limits; set `BERYVA_SOLANA_RPC_URL` to a dedicated devnet RPC in production).
- **Sepolia:** both contracts' logs through Alchemy's RPC in the largest range it accepts (the free plan: 10 blocks), several reads at a time, up to 300 reads (3,000 blocks) per run.

At most one run per chain every 30 seconds, triggered by the dashboard. Price and sales events keep `PaidPost` in step.

### Admin console

- Kill switch **"Tips and paid posts"** (`creator`): pauses new reviews and every not-yet-submitted step (checked at review, prepare and submit). Turning it back on is four-eyes, like the others.
- **Tips and paid posts** (`/admin/creator`, read only, money roles): every tip and purchase (who, whom, amount, status, note, explorer link), every paid post (creator, price, status, sales, encrypted files), when the index last ran, and links to the program and contracts. Nothing can be reversed there: the money moved wallet to wallet on chain.

### Routes (behind `BERYVA_ENABLED`, sign-in and per-user rate limits, `CREATOR_RATE_LIMITS`)

`GET /api/beryva/creator/options`, `GET /api/beryva/creator/wallets`, `POST /api/beryva/creator/payments`, `GET /api/beryva/creator/payments/[id]`, `POST …/payments/[id]/external`, `POST /api/beryva/creator/paid-posts`, `GET|PATCH /api/beryva/creator/paid-posts/[id]`, `POST …/paid-posts/[id]/external`, `GET /api/beryva/creator/paid/[id]/media/[n]`, `GET /api/beryva/creator/dashboard` (Beryva lock); `GET /api/admin/creator`. Paying with the Beryva wallet goes through the Beryva lock; paying from your own wallet doesn't need it (Beryl can't move that wallet).

### Data

- **New** (`models/beryva/creator/`): `CreatorPayment`, `PaidPost`, `CreatorChainEvent`, `CreatorIndexCursor`, `CreatorAccessCache` (TTL). `models/PostIpfs.ts` (the `ipfs` record).
- **Changed:** `ChannelVideo` and `CommunityPost` get `ipfs` and `paidPostId`; `BeryvaSend.kind` `creator` with `creator` (chain, action, the reviewed intent, payment or paid post); `BeryvaTransfer.kind` `tip` and `purchase` with `creator`; `WalletAuditLog` actions `creator_*`; kill switch `creator`; `beryva_payment` events `tip_received`, `sale_received`, `tip_sent`, `purchase_done`. Post views get `ipfs` and `paid`; a locked paid post's `url`, `photos` and `posterUrl` are the blurred preview only.

### Env vars added in W-2 (server-only)

| Name | What it is | What to do |
|---|---|---|
| `PINATA_JWT` | Pinata API key (JWT) with file upload and delete rights. A secret. | Create a free Pinata account, make an API key, put the JWT in `.env.local`. |
| `IPFS_GATEWAY_URL` | The gateway for "Stored on IPFS" links and the first one paid media is read from. | Optional (default `https://ipfs.io`; a Pinata dedicated gateway is faster). |
| `IPFS_CONTENT_KEY` | 32 bytes, hex. Wraps paid media's file keys. A secret. | Generated into `.env.local` on 2026-10-29. Required in production; set it once. |

### CSP and dependencies

- **CSP: no change.** The browser never talks to Pinata or a gateway: uploads and decryption happen on the server, "Stored on IPFS" links are plain navigation (not governed by CSP), and paid media comes from Beryl's own route. The server's IPFS origins are recorded with reasons in `lib/security/allowed-origins.ts` (`IPFS_SERVER_ORIGINS`), deliberately outside the CSP lists.
- **No new npm dependencies.** Rust crates in `solana/` only (`anchor-spl`, `litesvm-token`, owner decision). Solidity uses the existing OpenZeppelin Contracts v5.7.0.

## Phase I-8: the P2P marketplace

People buy and sell test crypto with each other for naira. The seller's coins sit in Beryl's own escrow (a Rust/Anchor program on Solana devnet, a Solidity contract on Sepolia) until the seller releases them; Beryl admins decide disputes, and the server's arbiter key signs their decision on chain. The escrows, their tests and deployments: `docs/contracts.md`, "P2P escrow".

### What a person sees

- **Wallet → P2P** (`/wallet/p2p`): Buy, Sell and My orders tabs. Filters: network, coin, how to pay, an amount in naira; sort by best price, completion or fastest release. Each ad shows the merchant's name, orders, completion rate and average release time, the price per coin (fixed, or "market +x%"), the order range, payment methods, the payment window and their terms. "The crypto is locked in escrow on chain before you pay" is always on the page.
- **My ads** (`/wallet/p2p/ads`, Tier 2): buy or sell ads with a fixed price or a margin on CoinGecko's NGN price (up to 20% either way), a naira range, payment methods (bank transfer to the seller's own verified bank account, or the Beryva naira balance), a 15, 30 or 60 minute payment window and terms. Pause, resume, edit, delete.
- **An order** (`/wallet/p2p/order/[id]`): the status and a live timer at every step, the next action for this side only, the seller's bank details once the coins are locked (the account name is the verified one), the escrow's transactions with explorer links, proof of payment (only the two sides and, in a dispute, Beryl's reviewers), the order chat with a system message for every step, and a rating at the end. Releasing, marking paid, cancelling and opening a dispute each ask first, and the seller sees "Never release before the money is in your account. Check your bank or naira balance yourself, not a screenshot." whenever the buyer says they've paid.
- **Notifications** (`beryva_payment`) for every step, and P2P rows in the wallet history with receipts ("Locked in P2P escrow", "From P2P escrow", "Back from P2P escrow").

### How an order works (`server/beryva/p2p/orders.service.ts`)

1. **Open** (`POST /api/beryva/p2p/orders`, idempotency key). On the server: the ad is live and not yours; nobody blocked anybody; neither side is suspended, banned or frozen; the **P2P kill switch** and the whole-money switch are off; the taker is at least Tier 1 and the ad's owner Tier 2; the amount is within the ad's range, the tier's per-order and 24-hour limits (`P2P_LIMITS`), the new-account cap (₦20,000 per order until 3 completed orders and 7 days) and at most 3 open orders per person. The price is fixed for the order when it opens.
2. **Fund.** The seller locks the coins within 15 minutes or the order expires. From the Beryva wallet the step is a `BeryvaSend` of kind `p2p`: the key page and the **key worker** rebuild the step from its reviewed intent and compare it byte for byte (Solana: `checkEscrowMessage`, only those instructions, accounts and bytes, from this wallet; Sepolia: `sameEscrowCall`, that contract, that calldata, that ETH), and the Beryva lock is bound to that exact transaction. A USDC funding on Sepolia first approves exactly its amount. From Phantom or MetaMask: the exact transaction, then its hash (`POST …/orders/[id]/external`). **The order is active only when the escrow's own `EscrowFunded` event** names this escrow, seller, buyer, coin and amount. The on-chain deadline is the payment window plus 5 minutes.
3. **Pay.** By bank transfer outside the app, or from the Beryva naira balance through the I-7 ledger (`POST …/pay-naira`, confirmed with the Beryva lock, a ledger transfer to the seller). The buyer then taps "I've paid", which is signed on chain (`mark_paid`); with the naira balance only after the ledger payment went through. Proof: PNG, JPEG, WebP or PDF up to 2 MB, checked by its bytes.
4. **Release, refund or dispute.** The seller releases (signed). If the deadline passes and the buyer never marked paid, the seller takes the coins back. The buyer can cancel before paying. After "paid" either side can open a dispute on chain; the event opens an **A-1 dispute case** with the order, the chat and the proof.
5. **Every step moves the order only from the escrow's own event** in that transaction (or the index, which also catches a step taken outside Beryl). Then history rows, notifications, a system message and the **audit log** (`p2p_ad`, `p2p_order_opened`, `p2p_step`, `p2p_step_confirmed`, `p2p_step_failed`, `p2p_naira_paid`, `p2p_evidence`, `p2p_dispute`, `p2p_resolved`, `p2p_expired`).

**Auto-pause:** a merchant's ads pause themselves after 10 orders below 80% completion, or 2 disputes lost in 30 days.

**The kill switch** (`p2p`) stops new ads, new orders, funding, marking paid and disputes, but never a release, a refund, a cancel or an admin's resolution: coins already in escrow can always leave.

**The order chat** is its own private thread per order (`P2pMessage`), not a DM in the inbox: it belongs to the order, carries the system messages, and admins read it only through a dispute case (audited).

### Disputes (A-1 Disputes, `server/admin/disputes.service.ts`, `server/beryva/p2p/arbiter.ts`)

- The case shows the order, the whole chat (system messages included), the proof, the escrow's transactions and the escrow as it is on chain now (`GET /api/admin/disputes/[id]/order`, audited). Admins with `disputes.resolve` (owner, compliance) decide for the buyer or the seller; an admin who is one of the two sides can't.
- Deciding signs the escrow's `resolve` with the **arbiter key** (`P2P_ARBITER_SOLANA_KEYPAIR`, `P2P_ARBITER_EVM_PRIVATE_KEY`), built from the same intent rules and read back before it's signed, and the case closes with the decision; the escrow's event settles the order. Both people are notified.
- **Four-eyes above ₦200,000** (`FOUR_EYES_RESOLVE_KOBO`): the first admin asks (`POST /api/admin/disputes/[id]/resolve-request`, approval kind `resolve_p2p`), a second admin approves, then the arbiter key signs.
- The arbiter keys are dedicated throwaway test-network keys, separate from the deployers (owner decision, 2026-10-30). The deployers stay the escrows' owners; the running app never reads a deployer key. Mainnet needs a multisig arbiter.

### The event index (`server/beryva/p2p/indexer.ts`)

The same gap-free indexers as W-2: Solana pages back to its cursor and reads the oldest first (40 transactions per run), Sepolia reads 10-block log ranges several at a time (up to 300 per run) from the escrow's deploy block. Each cursor moves only past what was applied. Runs on order reads, at most once per chain every 30 seconds.

### Routes (behind `BERYVA_ENABLED`, sign-in, the Wallet area's lock gate and per-user rate limits, `P2P_RATE_LIMITS`)

`GET /api/beryva/p2p/market`, `GET|POST /api/beryva/p2p/ads`, `PATCH /api/beryva/p2p/ads/[id]`, `GET /api/beryva/p2p/wallets`, `GET|POST /api/beryva/p2p/orders`, `GET /api/beryva/p2p/orders/[id]`, `POST …/[id]/step`, `POST …/[id]/external`, `POST …/[id]/cancel`, `POST …/[id]/pay-naira`, `GET|POST …/[id]/chat`, `GET|POST …/[id]/proof`, `GET …/[id]/proof/[proofId]`, `POST …/[id]/rate`; `GET /api/admin/disputes/[id]/order`, `POST /api/admin/disputes/[id]/resolve-request`.

### Data

- **New** (`models/beryva/p2p/`): `P2pAd`, `P2pOrder`, `P2pMessage` (the order chat), `P2pEvidence` (proof files, private), `P2pIndexCursor`.
- **Changed:** `BeryvaSend.kind` `p2p` with `p2p` (chain, action, the reviewed intent, the order); `BeryvaTransfer.kind` `p2p` with `p2p` (order, ref, label); `WalletAuditLog` actions `p2p_*`; kill switch `p2p`; approval kind `resolve_p2p` (target type `dispute`); `beryva_payment` events `p2p_*`.

### Env vars added in I-8 (server-only)

| Name | What it is | What to do |
|---|---|---|
| `P2P_ARBITER_SOLANA_KEYPAIR` | The Solana arbiter key (a keypair's JSON array). A secret. | Generated into `.env.local` on 2026-10-30 (`AX7g9Ss8skUrArhx2G3iLewLTDUYjXA3bgrAJLvEczzf`). Keep a little devnet SOL on it for fees. |
| `P2P_ARBITER_EVM_PRIVATE_KEY` | The Sepolia arbiter key. A secret. | Generated into `.env.local` on 2026-10-30 (`0x8Fb8C19A4DeCf7500f6BE7f56522d568e19bFEf5`). Keep a little Sepolia ETH on it for gas. |

### CSP and dependencies

- **CSP: no change.** The pages talk only to Beryl's API; Phantom and MetaMask are reached through their injected providers, as in W-2.
- **No new npm dependencies.** Rust crates as W-2 (`anchor-spl`, `litesvm-token`). Solidity uses OpenZeppelin Contracts v5.7.0 (`Ownable2Step`, `ReentrancyGuard`, `SafeERC20`).

## Phase S-1: BitKorra, the money app on its own

Owner decisions (2026-10-30): the money area is now **BitKorra**, launched publicly on test networks. One codebase, two Vercel deployments (`NEXT_PUBLIC_APP_BRAND`, `lib/brand.ts`); Beryl's Wallet hands off to BitKorra; one names registry with `.korra` on BitKorra and `.beryl` on Beryl; Resend kept as it is (no domain yet); Sentry; the admin console on BitKorra only. Deploying: `docs/DEPLOY.md`.

### What each app serves (`lib/brand-routes.ts`, enforced in `middleware.ts`)

- **BitKorra:** the landing page (`/`), sign-in, every `/wallet` page and the key pages, Settings (profile, sign-in, devices, notifications, appearance), notifications and `/admin`; the money, admin, auth and account APIs. A Beryl page opened here goes to Beryl (307); any other API answers 404.
- **Beryl:** everything social. `/wallet` is the "Powered by BitKorra" screen (no balances: they need the BitKorra lock). Every other `/wallet` page, the key pages and `/admin` go to BitKorra. Of the money APIs it keeps only a chat payment's status and a paid post's media for buyers; nothing that can move money, no key or lock route.
- Both: static files, icons, `/api/health`, `/api/health/ready`, `/api/cron/daily` and Sentry's `/monitoring` tunnel.
- Defence in depth: the key pages' and the admin console's layouts answer 404 on Beryl even if middleware were bypassed.

### Hand-offs from Beryl

- **Tip, Unlock for X, Make this a paid post** open a short sheet, then BitKorra's `/wallet/creator/act?do=tip|unlock|paid&type&id&back` in a new tab. BitKorra opens the same sheets as before; `back` is only kept when it's a Beryl address (`safeBerylBack`). The tip sheet's options now carry the post's paid view (`paid`), which the unlock page needs.
- **"+", Crypto** in chats and groups opens BitKorra's send screen (`/wallet/send?chat=` or `?group=`) in a new tab. The payment bubble appears in Beryl on its own (one database); its receipt opens in BitKorra.

### Branding

- BitKorra's mark: the orange tile with its own drawn K, a small square ("a bit") where the arms meet (`components/brand/logo.tsx`, `public/brand/bitkorra/`). Beryl's icons moved to `public/brand/beryl/`; `app/layout.tsx` and `app/manifest.ts` pick the brand's files, and `next.config.js` points `/favicon.ico` there. The share image was rendered once with Next's own image renderer in the spec's fonts.
- User-visible "Beryva" is "BitKorra" everywhere, and "Beryl" in the money area's text (it meant the app) too. Deployed contract and program names (Beryl Names, Beryl Tips, BerylEscrow…) stay.
- A "Test networks only. No real money" banner on every BitKorra page. Sign-in and the code email carry the app's own name; Sign-In with Ethereum and Solana messages say which app they're for.

### Names: one registry, two endings

The program stores the bare name. `NAME_SUFFIX` is the brand's ending; both `.korra` and `.beryl` are accepted wherever a name is typed. No program change. The program authority holds `bitkorra` and `korra` on devnet (`npm run names:devnet -- claim bitkorra korra`, 2026-10-30; transactions in `docs/contracts.md`).

### Launch pieces

- **Security headers per brand** (`lib/security/headers.ts`): BitKorra allows passkeys and WalletConnect and turns camera and microphone off; Beryl allows camera and microphone for calls and turns passkeys and WalletConnect off. `X-Frame-Options: DENY` on both, next to `frame-ancestors 'none'`.
- **Email:** sending failures now answer 503 "Sign in with a wallet instead" instead of an unhandled error. Resend can only reach the owner's own address until a domain is verified (`docs/DEPLOY.md` section 6).
- **Error tracking:** `@sentry/nextjs` 10.76.2 (owner approved). Scrubbing in `lib/sentry-scrub.ts`: nothing from key pages, no cookies, headers, bodies, query strings, users or console lines. Browser events go through `/monitoring` (no CSP change).
- **Health:** `/api/health` (liveness) and `/api/health/ready` (database and required settings, `server/services/platform/health.service.ts`).
- **Cron:** `vercel.json` runs `/api/cron/daily` once a day with `CRON_SECRET`: on BitKorra the naira reconciliation (new trigger `cron`) and both on-chain indexers; nothing on Beryl yet.
- **Robots:** BitKorra lists `/` and `/login` (sitemap); Beryl keeps only `/login`.
- **Each app signs its own sessions** (`AUTH_SECRET` per deployment): a Beryl session token can't be used on BitKorra.

### Public contracts repo

The repository is https://github.com/avidevstudios/bitkorra-contracts (MIT, owner decision 2026-10-30). `scripts/export-contracts.sh` copies the tracked files of `contracts/` and `solana/` with `docs/public-contracts/README.md`, `LICENSE`, a `.gitignore` and this repo's `docs/contracts.md` (as `docs/deployments.md`) into a separate folder, then scans for anything key-shaped. `solana/scripts/verify.sh` makes and submits the verifiable builds once the repo is public.

### Env vars added in S-1

`NEXT_PUBLIC_APP_BRAND`, `NEXT_PUBLIC_BITKORRA_URL`, `NEXT_PUBLIC_BERYL_URL`, `NEXT_PUBLIC_CONTRACTS_REPO_URL`, `CRON_SECRET`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, and optionally `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`. Every setting per app: `docs/DEPLOY.md` section 4.

### Dependencies

`@sentry/nextjs` 10.76.2, exact (owner approved 2026-10-30). Its `@sentry/cli` install script was not run (`npm approve-scripts` wasn't used); it's only needed to upload source maps, which happens on Vercel.


## Phase DEMO: demo mode

"Try the demo" opens a fresh demo account in seconds, with no wallet, email or PIN: friends in a demo cast, chats, a group, a community with a real paid post, and a wallet from a pool of test-network wallets with a `.korra` name and real history. The BitKorra server holds the pool's keys (`DEMO_WALLET_SEED`) and signs for demo accounts only, in tiny capped amounts, with the key worker's read-back checks; real wallets never use that path. Demo and real accounts never see each other; demo accounts can't change how they sign in, reach the admin console, upload files, or use naira and P2P; they're deleted after 24 hours by the daily job. A one-time code carries a demo account between Beryl and BitKorra. Everything, including the owner's pool setup (`npm run demo:pool`): `docs/demo.md`.

### Env vars added in DEMO

`DEMO_WALLET_SEED` (BitKorra only, server-only, a secret). Nothing on Beryl.

### Dependencies

None.
