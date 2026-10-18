# Beryva wallet key design (phase I-4)

Status: **approved by the owner on 2026-10-16 and built in I-4 step 2.** The owner's answers to the open questions are in section 13. Where building it changed the design, the text below is updated and the change is listed here:

| Change | Why |
|---|---|
| **No shared vault key.** Each key slot (a device's PIN slot, each passkey's slot) encrypts the phrase's entropy directly, instead of wrapping one vault key that encrypts a separate vault. | With a shared vault key, restoring with the phrase on one device would make a new vault key and break every other device's and passkey's slot. Now a restore never touches the other slots. The server stores no vault at all, only passkey slots. |
| **The lock-proof key is derived from the phrase** (HKDF-SHA-256 of the entropy, mapped to a P-256 key), not a random key kept inside the vault. | A restore with the phrase can then prove to the server that it's the same wallet. That proof is how the server enforces the address-match check: a different phrase can't produce it. |
| **Setup asks for the PIN before the passkey.** | The passkey is registered against the wallet the server has just created, with the one-time permission that setup gives. The person still sees both steps in one flow. |
| **A passkey without PRF only unlocks the Wallet area in I-4.** The passkey-gated device slot (4.2) arrives with signing in I-5. | In I-4 nothing needs the keys except setup, restore, showing the phrase and changing the PIN, and on such a device those use the PIN. |
| **Waits after wrong PINs:** after 5 wrong in a row, every further try waits 5 minutes; after 8, every try waits an hour. | The design said "a 5-minute wait" and "a 1-hour wait" without saying how often; repeating it per try is the stricter reading. |
| **Trusted Types only in production builds.** | The development server's React Refresh needs `eval`, which Trusted Types blocks. The production policy is tested (`tests/beryva/csp.test.ts`) and was checked in the browser. |
| **`qr` 0.7.2 added** (owner approved on 2026-10-16) for the receive screen's QR code. | None of the approved libraries makes QR codes. |
| **I-5: the approval binds the transaction's own hash.** EVM: keccak256 of the unsigned EIP-1559 transaction (the hash the key signs). SOL: SHA-256 of the message. BTC: the txid, which SegWit leaves unchanged by signing. | Any change to recipient, amount, fee or inputs changes it, and the worker recomputes it from the bytes it signs. |
| **I-5: the key worker checks before signing,** not only the server: the recipient and amount the confirm page showed, the approved hash, and that the transaction is a plain transfer from this wallet (Sepolia chain id; one system transfer on Solana; every Bitcoin input ours and at most one outside output). | A wrong or tampered transaction from the server is refused in the browser, before any key is derived. |
| **I-5: the Bitcoin change address** (`m/84'/1'/0'/1/0`) is registered by the browser with a lock proof that covers it, the first time the wallet is open after I-5. | The server can't derive it (it never sees the keys); until it's registered, change goes back to receive address 0. Address scanning beyond index 0 (the gap limit of section 2) is left for later: Beryva only ever uses receive 0 and change 0. |

Scope: the Beryva in-app wallet. It is **non-custodial**: the keys are created and used only in the person's browser, and Beryl's servers can never move money or decrypt the keys. One recovery phrase covers all four assets, on test networks only (`docs/INTEGRATION_PLAN.md` section 13):

| Asset | Network |
|---|---|
| ETH, USDC | Ethereum Sepolia (chain 11155111) |
| SOL | Solana devnet |
| BTC | Bitcoin signet (owner decision, section 13) |

Moving any of them to a real network is a pause point and needs the independent security review in section 12 first.

## 1. Words used here

| Word | Meaning |
|---|---|
| **Recovery phrase** | 12 BIP-39 words. It *is* the wallet: every key comes from it. |
| **Key slot** | The phrase's 16 bytes of entropy, encrypted with AES-256-GCM under a key that one unlock method produces. There can be several slots, like a door with several keys: one PIN slot per device and one per passkey that supports PRF. |
| **Lock-proof key** | A P-256 key derived from the phrase. Its public half is stored at setup; signing a server challenge with it proves the browser opened the wallet. |
| **Device keys** | Two WebCrypto keys made on each device with `extractable: false` and kept in IndexedDB: **D**, an HMAC-SHA-256 key used in the PIN slot, and **E**, an ECDSA P-256 key that signs the device's requests to the server. Page code can use them but can never read their bytes. |
| **PRF** | The WebAuthn PRF extension. A passkey that supports it returns 32 secret bytes for a given salt, after the person passes Face ID, fingerprint or the device screen lock. The bytes come from the passkey's own secret, which Beryl never sees. |
| **OPRF** | An oblivious pseudorandom function (RFC 9497, ristretto255 with SHA-512). The browser sends a blinded value derived from the PIN, the server mixes in a secret key without learning anything about the PIN, and the browser gets back 32 high-entropy bytes. Without the server's key nobody can compute the result, so every PIN guess has to go through the server, which counts it. |
| **Unlock grant** | A server-side record that this Beryl session passed the Beryva lock recently. Money routes refuse to work without one. |

## 2. The recovery phrase and the addresses

- The browser makes 128 bits of randomness with `crypto.getRandomValues` (through `@scure/bip39`'s `generateMnemonic`, English word list). That gives the 12 words.
- No BIP-39 passphrase (the "25th word"). With one, importing into MetaMask, Phantom or a Bitcoin wallet would show different addresses.
- Addresses use each ecosystem's standard path, so the same phrase shows the same addresses everywhere:

| Asset | Curve and standard | Path | Address looks like | Same address in |
|---|---|---|---|---|
| ETH and USDC (one address for both) | secp256k1, BIP-32 and BIP-44, coin type 60 | `m/44'/60'/0'/0/0` | `0x…` | MetaMask (first account), Rabby, Trust Wallet, any EVM wallet |
| SOL | ed25519, SLIP-0010 (all levels hardened), coin type 501 | `m/44'/501'/0'/0'` | base58, 32 to 44 characters | Phantom, Solflare, Backpack (switch them to devnet) |
| BTC | secp256k1, BIP-84 native SegWit (P2WPKH), coin type 1 for every Bitcoin test network | receive `m/84'/1'/0'/0/i`, change `m/84'/1'/0'/1/i` | `tb1q…` | Sparrow, Electrum, BlueWallet in testnet or signet mode |

Notes:
- Bitcoin wallets give a new receive address each time (`i` = 0, 1, 2 …) and send change to the change branch. I-4 shows receive address 0; I-5 (sending) adds the change branch and address scanning with the usual gap limit of 20.
- Signet, testnet3 and testnet4 all use coin type 1 and `tb1` addresses, so choosing between them never changes an address.
- On a future mainnet (a pause point) the Bitcoin path becomes `m/84'/0'/0'/0/i` and the address `bc1…`. ETH and SOL paths don't change.
- Tests will check each path against published vectors: the BIP-39 phrase "abandon abandon … about" gives `0x9858EfFD232B4033E47d90003D41EC34EcaEda94` on the ETH path, BIP-84's own test vectors for Bitcoin, SLIP-0010's vectors for ed25519, and an import into Phantom for Solana.

## 3. What is stored where

| Where | What | Can it open the wallet by itself? |
|---|---|---|
| **The browser, in memory only (the key worker)** | The opened entropy, the phrase's words, private keys. Only during one flow (setup, restore, a fresh check, signing), then overwritten with zeros (section 9). | Yes, which is why it lives only for a moment |
| **This device (IndexedDB)** | Device keys D and E (non-extractable), the device's PIN slot | No. The PIN slot needs the PIN and an answer from the server for each guess (section 4.3) |
| **Beryl's database** | Passkey slots, each passkey's public key and PRF salt, each device's public key E, each device's OPRF key (encrypted with a server secret), attempt counters, the public addresses, the lock-proof public key, audit log | No. Section 5 explains why. |
| **Server secrets** | `BERYVA_OPRF_KEY_ENCRYPTION_KEY` (new, server-only), which encrypts the OPRF keys in the database | No, even together with the whole database (section 5) |
| **Never stored anywhere by Beryl** | The phrase in plain text, the PIN, PRF outputs, private keys | |

Every key slot is encrypted with AES-256-GCM using a fresh 96-bit IV, and the additional data binds it to `beryva-slot-v1`, the user id, the wallet (its lock-proof public key), the kind of slot and the device or passkey, so a slot copied anywhere else fails to open.

## 4. The Beryva lock

The lock is a **passkey**, with a **6-digit PIN** as the fallback. Every person sets a PIN at setup. A passkey is added when the device supports one, and is then the default way to unlock.

### 4.1 Passkey with PRF (the default where supported)

- WebAuthn, relying party = Beryl's registrable domain (decided in section 13, so the passkey keeps working when Beryva moves to its own subdomain), `userVerification: "required"`, a discoverable credential so it syncs with iCloud Keychain, Google Password Manager or a password manager.
- Each passkey has its own random 32-byte PRF salt, stored on the server.
- Slot: `KEK = HKDF-SHA-256(PRF output, info "beryva passkey slot v1")`, and the entropy encrypted with it is stored on the server.
- The server only ever sees the WebAuthn signature, which it checks with the stored public key. It never sees the PRF output, so it can't open this slot.
- A synced passkey with PRF is also how a new device gets the wallet without the phrase (section 7).
- Support today: iPhone and Mac with iOS or macOS 18 and later, Android with Google Password Manager, Chrome and Edge on recent Windows with Windows Hello, and some password managers. The browser reports whether PRF worked. If it didn't, the passkey is used as in 4.2.

### 4.2 Passkey without PRF

**Built in I-4:** such a passkey unlocks the Wallet area (the server checks its signature); steps that need the keys use the PIN. **Built in I-5** ("Confirm sends with a passkey on this device", turned on with the PIN first): the passkey proves the person is there, but gives no secret to encrypt with. On such a device the passkey becomes a **gate** for a second device slot: the server releases that device's OPRF answer (4.3) only after a valid passkey signature instead of a PIN guess. It never backs anything up on the server. A new device then needs the phrase, or a passkey that does support PRF.

### 4.3 The PIN, and why it can't be guessed offline

A 6-digit PIN has only 1,000,000 values. **No key-stretching function can make 1,000,000 values safe against an attacker who has the encrypted data and unlimited time.** So this design never lets the encrypted data and the guessing power sit in the same place:

1. **Nothing stored on the server is encrypted with the PIN.** The server's copies (the passkey slots) need a PRF output, which only the passkey can produce. A database leak gives an attacker nothing to try PINs against.
2. **The PIN slot exists only on the device**, wrapped by
   `KEK = HKDF-SHA-256( HMAC(D, OPRF(k_device, Argon2id(PIN))), info "beryva device slot v1")`
   where:
   - `Argon2id(PIN)` runs in the browser (19 MiB, 2 passes, salt = user id and device id) as extra cost if every other layer falls;
   - `OPRF(k_device, …)` needs the server: it holds a separate random OPRF key **for each device**, `k_device`. The server learns nothing about the PIN (it only sees a blinded point), and nobody can compute the answer without `k_device`;
   - `HMAC(D, …)` needs this device's non-extractable key D, so the result is useless on any other device.
3. **Every guess must go through the server, and the server counts.** The OPRF request is signed with the device key E, so it can only come from that device and a valid Beryl session. Each answer counts as a failed attempt until the browser proves it unlocked: it opens its slot and signs the server's challenge with the lock-proof key derived from the phrase (a P-256 key whose public half the server stored at setup). The proof resets the counter and creates the unlock grant.
4. **Limits per device:** after 5 wrong PINs in a row, each further try waits 5 minutes; after 8, each try waits an hour. **10 wrong, and the server deletes `k_device`.** The PIN on that device then can never work again, even with the right PIN. The person unlocks with a passkey or restores with the phrase, then sets a new PIN. At 5, 8 and 10 failures they get an in-app and email security alert.
5. Weak PINs are refused at setup and on change: all six digits the same, straight runs (123456, 654321) and a short list of the most common PINs.

So the PIN can only be attacked offline by someone who has **both** the device's stored data, including the key D (which needs the phone unlocked and its storage extracted, or malware on it), **and** the server's OPRF key for that device (which needs the database and the server secret). Even then each guess costs one Argon2id run.

**Where a short PIN still can't be made safe, and the fix:** if the server is fully compromised *and* a phone's storage is extracted (a forensic tool on a stolen phone that was still powered on, or malware), the PIN falls in hours. The fixes, in order of strength:
- use a passkey with PRF (no PIN involved, the secret is in the device's secure hardware or the passkey provider);
- revoke a lost device straight away (section 6.5), which deletes `k_device` on the server and kills that device's PIN slot even for someone who knows the PIN;
- later, and before mainnet if the security review asks for it, keep the OPRF keys in an HSM or a cloud KMS that can't export them, so even a fully compromised server can't take `k_device` away to guess offline.

### 4.4 When the lock is needed

| Action | Lock needed |
|---|---|
| Open the Wallet area (balances, addresses, history) | Yes. Unlocking creates an unlock grant tied to this Beryl session. |
| Sign any transaction (I-5 and later) | Yes, **every time**, even inside an unlock grant. The passkey challenge, or the PIN lock proof, covers the hash of that exact transaction, and the server only relays a transaction it has an approval for. |
| Show the recovery phrase again, change PIN, add or remove a passkey, remove a device | Yes, always a fresh check |
| Linked outside wallets (I-3) | They sign in their own wallet, as today |

### 4.5 Auto-lock

- After 5 minutes without activity in the Wallet area, after 30 minutes in total, on Beryl log out, and when the session is revoked from Devices. The page also locks when the tab has been hidden for 1 minute.
- Locking deletes the unlock grant on the server and drops anything in memory (section 9).
- Key material is never kept in memory while the wallet is just "unlocked". It exists only during a signing step (section 9).

## 5. Why the server can never open the wallet

Even with the **entire database and every server secret**:

- The passkey slots need a PRF output, which only exists inside the passkey (on the person's device or their passkey provider).
- The device slots are not on the server at all, and also need the device key D.
- The OPRF keys (decrypted with the server secret) let an attacker compute the server's half of the PIN step, but without D and the device's slot that leads nowhere.

The limit of a web wallet, stated plainly: **someone who controls the server can change the JavaScript it sends.** Data at rest stays safe, but from that moment, people who unlock or restore could have their PIN, PRF output or phrase captured. No design that runs in a web page can rule this out. The defences are on the operations side (deploy access, CI, dependency control, section 10), and the long-term fixes are a signed native app or a separately published wallet page. This must be part of the security review.

## 6. Flows

### 6.1 Setup ("Create your Beryva wallet")

1. The person opens Beryva (the I-3 step and its test network notice).
2. The browser (the key worker) creates the phrase, the device keys D and E, and derives the addresses and the lock-proof key.
3. **The phrase is shown once**, on a full-screen page, hidden until "Reveal recovery phrase": 12 numbered words, a "Write these down on paper" note, no copy button (other apps can read the clipboard), and screenshots discouraged in the text.
4. **Check:** the person is asked for 3 words picked at random (for example words 3, 7 and 11), each from 4 choices. A wrong pick shows the phrase again. They can't continue until all 3 are right.
5. **PIN:** set a 6-digit PIN, typed twice. This creates the device slot (with the server's OPRF answer).
6. The browser sends the server the public keys (E, lock proof) and the **public addresses**, with a lock proof and a device signature. The server saves them, writes an audit entry and sends a security alert.
7. **Passkey:** "Add a passkey" (Face ID, fingerprint or the screen lock). If PRF works, the passkey slot is sealed and stored. They can skip this.
8. The browser wipes the phrase and keys from memory. The wallet opens.

### 6.2 Unlock

- **Passkey with PRF:** one passkey prompt → the server checks the signature and creates the unlock grant. The PRF output is not needed just to view, so it's dropped at once.
- **PIN:** six digits → OPRF request signed with E → open the device slot → sign the server's challenge with the lock-proof key → unlock grant, counter reset. Then everything is wiped from memory.

### 6.3 Signing a transaction (built in I-5)

1. The person reviews the transaction and taps Confirm.
2. The server records an approval request with the transaction's hash.
3. Passkey: a passkey prompt whose challenge contains that hash, with PRF in the same prompt. PIN: the PIN steps, with the lock proof signing that hash.
4. The browser opens a slot, derives only the key it needs, signs, wipes everything, and sends the signed transaction.
5. The server relays it only if the hash matches an approval from the last few minutes.

### 6.4 Change PIN, forgotten PIN

- **Change PIN:** unlock first (current PIN or passkey), enter the new PIN twice. The server creates a new `k_device` and deletes the old one, and the browser replaces the device slot.
- **Forgotten PIN:** unlock with a passkey or restore with the phrase, then set a new PIN.
- **The PIN is set per device.** A new device gets its own PIN (it may be the same digits). Changing it on one device doesn't change the others.

### 6.5 New device and lost phone

- **New device, with a synced passkey that supports PRF:** sign in to Beryl (email code) → Wallet → Unlock with passkey → the browser fetches the passkey slot and opens it → set a PIN for this device. The other devices get a security alert: "Your Beryva wallet was opened on a new device."
- **New device, without one:** restore with the phrase (6.6).
- **Lost or stolen phone:** on any other device, go to Settings → Devices and log the phone out (this already exists). That now also **revokes its Beryva device**: the server deletes the phone's `k_device` and its public key E, so the phone's PIN slot is dead even for someone who knows the PIN. If the phone held a passkey that didn't sync, remove that passkey under Beryva security. If the phrase might have been on the phone (a photo, a note), move the funds to a new wallet (I-5 adds "Move everything to a new wallet").

### 6.6 Restore with the phrase

- Only inside Wallet, on a screen that says "Only type your recovery phrase here, in the Beryl app. Beryl will never ask for it anywhere else."
- The 12 words are checked (word list and checksum). The browser derives the addresses, and they **must match the addresses stored on the account**. A different phrase is refused, so nobody can quietly swap a person's receiving addresses.
- Then a passkey and a PIN are set as in setup, and the server writes an audit entry and sends a security alert.

### 6.7 Starting over (lost phrase and every device)

The old wallet can't be opened. The person can create a new wallet, which replaces the account's addresses. Because a stolen Beryl session must not be able to do this quietly, "start over" means: an email code, a security alert, and a **72-hour wait** before the new addresses replace the old ones, which can be cancelled from any device that can still unlock. The old wallet's funds stay where they are, and are lost if nobody has the phrase.

## 7. Backup and recovery, and what support can do

- The recovery phrase is the backup. It is shown once at setup with the check in 6.1.
- A synced passkey with PRF is a second way in on new devices, but not a replacement for the phrase (a passkey can be deleted, or the account that syncs it can be lost).
- **Beryva support can:** help someone back into their Beryl account (email sign-in), explain how to restore, revoke a device for them after checking who they are, and look at the audit log.
- **Beryva support can't:** see, reset or recover the phrase, the PIN or the keys; unlock a wallet or lift a PIN lockout; move, freeze or recover funds; reverse a transaction. A lost phrase can never be recovered by anyone. The app and the help text must say this plainly.

## 8. Threat model

| Threat | What the attacker gets | What stops them |
|---|---|---|
| **Stolen Beryl session** (cookie, or someone who took over the email) | The social app. The wallet's public addresses (they're public on the chain anyway). | Money routes need an unlock grant. A PIN attempt needs the device key E, which only exists on the person's own device. A passkey can't be used from a session. Restoring needs the phrase, and it must match the stored addresses. "Start over" has a 72-hour wait with alerts. |
| **Database leak** | Passkey slots, encrypted OPRF keys, public keys, addresses, audit log (personal data: addresses, IPs, devices) | Nothing in the database is encrypted with the PIN alone. Passkey slots need a PRF output; device slots aren't in the database. A privacy breach, not a money one: it still needs the breach plan in the owner's checklist. |
| **Full server compromise** (database, all secrets, running code) | Everything above, plus the OPRF keys | Data at rest still can't be opened (section 5). **Not stopped:** serving changed JavaScript to capture the PIN, PRF output or phrase of people who unlock afterwards. Defences: deploy and CI security, dependency control, and the security review. Long term: a signed native app or a separately published wallet page. |
| **Stolen unlocked phone** | The Beryl app, and possibly an open unlock grant: they can see balances and addresses | Every send needs a new passkey check (Face ID, fingerprint or screen lock) or the Beryva PIN. The grant ends after 5 minutes idle. Revoke the device from another device. Showing the phrase needs a fresh lock check. |
| **Stolen locked phone** | Nothing usable while it stays locked: the operating system encrypts app storage | To use the device slot they'd need to unlock the phone, then the Beryva PIN, with 10 tries at most before the server deletes that device's OPRF key. Forensic extraction of a powered-on phone gets D and the slot, but guesses still need the server, and revoking the device ends that. |
| **Malicious browser extension** (with access to the site) | Whatever the page shows and types: the PIN as it's typed, the phrase while it's shown, and it can change what a confirm screen displays | **Only partly stopped.** Passkeys can't be faked by an extension, and the PIN alone isn't enough (it also needs this device and the server). The phrase is shown only once and never typed after setup unless restoring. The app warns against unknown extensions. An extension that reads every page is like XSS: the real defence is the separate wallet origin and, later, a native app. |
| **XSS on Beryl** | Script running as Beryl, in this browser | Nonce-based CSP with no `unsafe-inline` (I-2), stricter CSP and Trusted Types on key pages (section 9), React escaping. XSS can't read D or E, can't use a passkey without the person, and can't get past the PIN counter. While the wallet shares Beryl's origin, XSS on any page can wait for the person to unlock in the same browser. **Fix: the separate Beryva subdomain**, which must happen before mainnet. |
| **Malicious npm package** | Code running in the build or in pages | Few wallet libraries, all from the audited `@noble` and `@scure` family or official SDKs, pinned to exact versions, reviewed on every upgrade. Key pages load only the wallet bundle (no WalletConnect, no media or realtime code). `npm ci` with the lockfile's integrity hashes and `npm audit signatures`. CSP `connect-src 'self'` on key pages makes sending data out harder. Not fully stopped: a compromised package in the wallet bundle could leak keys, which is why the list is short and reviewed. |
| **Phishing** (a fake Beryl site or message) | Whatever the person types into it | Passkeys only work on Beryl's real domain. The PIN is useless without the person's device and Beryl's server. The phrase is the risk: Beryl never asks for it except on the in-app restore screen, says so on every key screen, and the restore screen warns again. |

## 9. Where key code runs and how it's kept apart

- **In the browser only.** The server never derives keys and never signs (Beryva worked the same way).
- **Its own folders:** `lib/beryva/keys/` (browser-only code, guarded so it can't be imported by server code), `server/beryva/lock/` (OPRF, WebAuthn checks, counters, grants), `models/beryva/`. Nothing from the social app imports them.
- **A dedicated Web Worker** holds the key operations. The page asks it for "derive addresses", "open with these slot inputs" or "sign this transaction", and it answers with addresses, a proof signature or a signed transaction. It has no message that returns a key or the phrase (except "show phrase", which returns the words only to the full-screen phrase page). React state, dev tools and other page code never hold key bytes.
- **Separate key pages:** setup, unlock, restore, show phrase and the signing confirm live under `/wallet/keys/…` with a minimal layout: no social shell, no realtime connection, no media, no WalletConnect. Middleware gives these pages a stricter CSP: `default-src 'self'`, `script-src 'nonce-…' 'strict-dynamic'`, `connect-src 'self'`, `img-src 'self'`, `worker-src 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, and `require-trusted-types-for 'script'`.
- **No third-party scripts** on any wallet page (already true for Beryl as a whole). No new outside origins are needed for keys: passkeys, WebCrypto and the worker are all browser features. Chain reads and sends stay on the server through the existing server-only RPC approach (I-3), so no RPC origin reaches the browser.
- **Memory:** keys and the phrase are kept as `Uint8Array`s and overwritten with zeros right after use. CryptoKey objects are made non-extractable where WebCrypto supports the algorithm (AES, HMAC, ECDSA P-256, Ed25519 for Solana). JavaScript can't promise memory is truly erased (the engine may copy values, and the phrase on screen becomes text), so key material lives for milliseconds where possible, and only during setup, restore, show phrase or signing.
- **Origin:** IndexedDB, the device keys and passkeys are tied to the site. When Beryva moves to its own subdomain at launch, each device has to unlock once with a passkey or the phrase on the new origin. Passkeys keep working only if the relying party ID is the shared parent domain (section 13).
- **Permissions-Policy change needed:** today it says `publickey-credentials-get=()`, which blocks passkeys. The smallest change: `publickey-credentials-get=(self)` and add `publickey-credentials-create=(self)`. Nothing else, and no cross-origin frames. The I-3 CSP test that expects `publickey-credentials-get=()` will be updated with it.

## 10. Libraries

All MIT-licensed. Nothing is installed yet. Versions are exact, and each was published more than two weeks ago.

| Library | Version | Used for | Why this one |
|---|---|---|---|
| `@scure/bip39` | 1.6.0 | Making and checking the 12 words | Paul Miller's audited family (Cure53 audit). It's the exact version viem already brings in, so there's one copy in the bundle and one version to review. |
| `@scure/bip32` | 1.7.0 | secp256k1 derivation for ETH and BTC | Same family and the same version viem uses |
| `@noble/hashes` | 1.8.0 | HMAC-SHA-512 for SLIP-0010, Argon2id, SHA-256 | Audited, no dependencies, the version viem uses |
| `@noble/curves` | 1.9.1 | secp256k1 (via viem and btc-signer), ristretto255 for the OPRF | Audited (Trail of Bits among others), the version viem uses |
| `viem` (already installed) | 2.57.2 | ETH and USDC accounts and signing (`HDKey`, `privateKeyToAccount`, `signTransaction`) | Already in the app since I-3, and built on the libraries above |
| `@scure/btc-signer` | 1.8.1 | Bitcoin addresses and transaction signing (P2WPKH, test network settings) | Same family. 1.8.1 shares noble 1.x with viem. 2.4.1 is newer but would add a second copy of noble. |
| `@solana/kit` | 8.4.0 | Solana transactions and signing on devnet | Anza's official SDK (the successor to `@solana/web3.js` 1.x, which is in maintenance). It signs with WebCrypto Ed25519 using non-extractable keys. 8.5.0 is only 3 days old. |
| `qr` | 0.7.2 | The receive screen's QR code (drawn as SVG from the raw module grid) | Same author as `@noble`, no dependencies. Added with the owner's approval in step 2. |
| `@simplewebauthn/server` | 14.0.3 | Checking passkey registrations and sign-ins on the server | The most widely used WebAuthn server library for Node, kept up with the spec. The browser side uses `navigator.credentials` directly, since PRF needs extension handling anyway, so `@simplewebauthn/browser` isn't needed. |

Without a library:
- WebCrypto in the browser for AES-256-GCM, HKDF, HMAC, ECDSA P-256 (device key E, lock proof) and Ed25519.
- SLIP-0010 ed25519 derivation for Solana: about 25 lines on `@noble/hashes`, checked against the SLIP-0010 test vectors. The alternative is `micro-key-producer` (same author, not separately audited), see section 13.
- The RFC 9497 OPRF: built on `@noble/curves`' ristretto255 and checked against the RFC's test vectors. If the pinned noble version already has an RFC 9497 module, use that instead.

Before installing, the audit reports listed in each library's README are checked against the pinned versions. Where no audit covers a version (likely `@scure/btc-signer`, `@solana/kit` and `@simplewebauthn/server`), the security review in section 12 covers how Beryva uses it.

## 11. What was built (I-4 step 2)

- **Browser (`lib/beryva/keys/`):** `phrase.ts` (BIP-39), `derive.ts` (paths of section 2), `slip10.ts` (Solana), `slots.ts` (Argon2id, HKDF, AES-GCM slots, PIN rules), `key-worker.ts` (the worker; every secret lives here), `device-store.ts` (IndexedDB), `key-client.ts`, `webauthn.ts` (passkeys with PRF; the PRF output is never sent), `flows.ts` (the steps of section 6). Shared with the server: `lib/beryva/oprf.ts` (RFC 9497) and `lib/beryva/lock-proof.ts`.
- **Models (`models/beryva/`):**
  - `BeryvaWallet`: user, public addresses for each network, lock-proof public key, phrase checked at, a pending start over, replaced wallets.
  - `BeryvaPasskey`: credential id, public key, counter, transports, PRF salt, passkey slot (or none), label, last used.
  - `BeryvaDevice`: device id, public key E, status, encrypted `k_device` (and the next one during a PIN change), wrong-PIN count, last try, alert stage, PIN set or turned off, revoked (and why), the Beryl session that last used it.
  - `BeryvaUnlock`: the grant, one per Beryl session, with an idle and an absolute expiry.
  - `BeryvaChallenge`: single-use challenges, one-time permissions (adding a passkey) and the start-over email code (hash only).
  - `WalletAuditLog` (I-3) now also records every security event.
  - `BeryvaApproval` (a transaction hash, single-use): built in I-5, with `BeryvaSend` and `BeryvaTransfer` (`docs/beryva.md`).
- **Services (`server/beryva/lock/`):** `lock.service.ts` (challenges, grants, PIN tries and lockouts, proofs, setup, devices), `passkey.service.ts`, `start-over.service.ts`, `assets.service.ts` (four balances), `alerts.ts` (audit log, in-app alert, email), `crypto.ts` (OPRF key encryption, device signatures). `server/beryva/multichain-reader.ts` reads Solana devnet and Bitcoin signet.
- **Routes (`app/api/beryva/keys/`):** `status`, `challenge`, `pin`, `pin/failed`, `proof`, `setup`, `devices` (+ `[deviceId]`), `passkeys` (+ `options`, `authenticate`, `[passkeyId]`), `lock`, `start-over` (+ `code`), `assets`. All behind `BERYVA_ENABLED`, signed in, strictly validated and rate-limited. The I-3 linked-wallet routes answer 423 (locked) once there's an in-app wallet and no unlock.
- **Pages:** key pages under `/wallet/keys/` (`setup`, `unlock`, `restore`, `phrase`, `pin`, `passkey`) outside the app shell; `/wallet`, `/wallet/receive/[asset]`, `/wallet/security` and `/wallet/start-over` in the app.
- **Env:** `BERYVA_OPRF_KEY_ENCRYPTION_KEY`, `BERYVA_ORIGIN`, `BERYVA_RP_ID`, `BERYVA_SOLANA_RPC_URL`, `BERYVA_BITCOIN_ESPLORA_URL` (all server-only, see `docs/beryva.md`).
- **Settings, Devices:** logging a session out also revokes the Beryva device last used with it.

## 12. What the independent security audit must check

1. Randomness: the phrase, the device keys, IVs, PRF salts and OPRF keys all come from a CSPRNG. No IV is ever reused under one key.
2. Derivation: every path and address matches the published vectors and real MetaMask, Phantom and Bitcoin wallet imports. SLIP-0010 is done correctly (hardened only for ed25519).
3. The OPRF: matches RFC 9497. Points are validated, inputs are blinded, and the server can't learn or test a PIN. Counters can't be raced (atomic updates). The lockout really deletes `k_device`.
4. No path where the server, the database or a server secret alone can open a slot (go over section 5 again with real data).
5. Key slots: AES-GCM additional data binds user and wallet, versions can't be downgraded, and a slot from one user or device fails for another.
6. Passkeys: the relying party ID and origin checks, `userVerification` required, the signature counter, that PRF is really used and checked, and transaction-bound challenges.
7. Unlock grants and approvals: tied to the session, expiring, single-use. A lock really deletes them. Every money route checks them on the server.
8. Memory: how long keys and the phrase live, zeroing, the worker's message interface (no way to get key bytes out), nothing in logs, errors, analytics, crash reports, `localStorage` or the server.
9. Isolation: the CSP and Trusted Types on key pages, no third-party or unneeded first-party code on them, what same-origin XSS could do, and the plan and timing for the separate subdomain.
10. Supply chain: every wallet dependency and its versions, lockfile integrity, the build and deploy pipeline, and who can deploy (the "changed JavaScript" risk in section 5).
11. Restore and start over: addresses must match, and the 72-hour wait can't be skipped.
12. Account takeover: what an attacker with the Beryl email can and can't do.
13. Rate limits and lockouts on every route. Alerts reach the person.
14. The UI tells the truth: test-network labels, "we can never recover your phrase", phishing warnings, and confirm screens that show what is actually signed.
15. Before any mainnet: whether OPRF keys must move into an HSM or KMS, and whether a native app is needed.

## 13. Owner decisions (2026-10-16)

1. **Bitcoin test network:** signet.
2. **Showing the phrase again:** yes, in Beryva security, behind a fresh passkey or PIN check, with a security alert (in-app and email) every time.
3. **Passkey domain:** not final yet. The relying party ID and the Beryva origin are server settings, `BERYVA_RP_ID` and `BERYVA_ORIGIN`, defaulting to the app URL (localhost in development). **Production must use the shared parent domain.** Under `npm run dev:phone` both are set to the tunnel's address, which changes every run, so passkeys and device PINs made on the phone only work for that run (restore with the phrase or a passkey made on the same run).
4. **Solana derivation:** written here (`lib/beryva/keys/slip10.ts`) and tested against SLIP-0010's official vectors and Phantom's address for a known phrase.
5. **PIN per device.**
6. **Timings:** 5 minutes idle, 30 minutes in total, 10 PIN tries, 72-hour wait for "start over".
7. **HSM or KMS for the server's PIN keys:** decided at the mainnet pause point. **It is a launch blocker** (`docs/INTEGRATION_PLAN.md` section 13, `docs/ROADMAP.md` launch prep).

## 14. Not in I-4

Sending, receiving screens beyond showing addresses, history and crypto in chat (I-5), prices and swaps (I-6), any mainnet, an HSM or KMS for OPRF keys (a decision before mainnet), and a native app.
