# Beryva (money area): phases I-3 and I-4

Sepolia testnet only. EVM only. In I-3 there's no in-app wallet, no private keys and no sending. Those come in I-4 (in-app wallet and the Beryva lock) and I-5 (payments).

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
- **No sending yet** (I-5).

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
