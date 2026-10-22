# Beryva (money area): phases I-3 to I-6

Test networks only: Ethereum Sepolia (ETH, test USDC), Solana devnet (SOL) and Bitcoin signet (BTC). I-3 brought wallet linking (no keys, no sending), I-4 the in-app wallet and the Beryva lock, I-5 sending, receiving, history and crypto in chat, I-6 prices, the portfolio and Beryva Swap (at the end of this file).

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
