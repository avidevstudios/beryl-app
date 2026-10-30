# Admin console (phase A-1)

An internal console for running Beryl and Beryva: people, KYC, moderation, money, disputes, kill switches, songs and the admin audit log. Needed before any real money, and for P2P disputes in I-8.

**Phase S-1:** the console is served only by the BitKorra deployment (`https://bitkorra.vercel.app/admin`; Beryl sends `/admin` there). One database, so it still moderates Beryl's posts. Its own subdomain later: `docs/DEPLOY.md` section 11.

It lives apart from the rest of Beryl so it can move to its own subdomain: pages in `app/(admin)/admin`, API in `app/api/admin`, screens in `components/admin`, logic in `server/admin`, roles and limits in `lib/admin/config.ts`.

## Getting in

1. **No sign-up.** Admins exist only through the command line:
   - `npm run admin:grant <email> <role>`: the person signs up in Beryl first. If they have no admin factor yet, it prints a **one-time setup code** (10 characters, 24 hours, 5 tries). Give it to them in person or over a channel you trust.
   - `npm run admin:revoke <email>`: removes the role, their admin passkeys and authenticator, and ends their admin sessions at once.
   - `npm run admin:list`: who is an admin.
   Every grant and revoke is in the admin audit log (as "command line").
2. **First visit** (`/admin`, signed in to Beryl): they type the setup code and set up a **passkey** (WebAuthn, user verification required) or an **authenticator app** (TOTP: 6 digits, 30 seconds, one step of drift). The setup code works once. Without it, a stolen Beryl session can't add its own factor. Adding a second factor later needs a live admin session.
3. **Every visit** needs the normal Beryl sign-in plus a fresh step-up with that factor. An authenticator code works once (its time step is stored).
4. **The admin session** sits on top of one Beryl session (cookie `beryl_admin`, httpOnly, SameSite strict; only a SHA-256 of the token is stored). It ends after **15 minutes without a request**, after **8 hours** in any case, when that Beryl session is logged out, or when the admin is revoked. The console shows the time left and returns to the step-up when it runs out.
5. Signed out: the normal sign-in. Signed in but not an admin: a plain 404 from every page and route.

TOTP is written on Node's own crypto (RFC 6238 on RFC 4226), no extra library, and checked against the RFCs' test vectors. The authenticator secret is encrypted at rest with AES-256-GCM under `ADMIN_SECRET_KEY`, bound to the admin.

## Roles (least privilege)

| | Owner | Compliance | Support | Moderator |
|---|---|---|---|---|
| Dashboard, approvals list | yes | yes | yes | yes |
| People: search, profile, sessions, reports, notes | yes | yes | yes | yes |
| People: money details (KYC, naira, wallets, sends) | yes | yes | yes | |
| Force log out | yes | yes | yes | |
| Warn, suspend, ban, unban | yes | yes | | yes |
| Freeze money (instant) | yes | yes | yes | |
| Unfreeze money, raise limits (four-eyes) | yes | yes | | |
| KYC review queue | yes | yes | | |
| Moderation queue, takedowns | yes | yes | | yes |
| Money operations, check again | yes | yes | yes | |
| Ledger adjustments (four-eyes), reconciliation, webhooks and replay | yes | yes | | |
| Disputes: view, open, notes, evidence, assign, move | yes | yes | yes | |
| Disputes: resolve for buyer or seller | yes | yes | | |
| Pause a kill switch (instant) | yes | yes | yes | |
| Turn a kill switch back on (four-eyes) | yes | yes | | |
| Songs | yes | yes | | yes |
| Audit log and CSV export | yes | yes | | |

Every route checks the role (`server/admin/guard.ts`), and every service checks it again (`need()` in `server/admin/audit.ts`). Hiding a button is never the check. A refusal is written to the audit log.

No admin acts on their own account from the console. Admins can't be suspended or banned from the console (revoke their role first). An admin who is one side of a dispute can't move it.

## The audit log

`AdminAuditLog`: who (admin and role at the time), what, target, the written reason, detail, outcome (`ok`, `requested`, `denied`, `failed`), the four-eyes request it belongs to, time, IP and device. Append-only: the model refuses updates and deletes. **Every action that changes something needs a written reason** (10 to 500 characters). Viewing a person, searching and exporting are logged too. The CSV export escapes cells a spreadsheet would run as formulas.

## Four-eyes

Ledger adjustments, unfreezing money, raising a person's limits and turning a kill switch back on are stored as a request (`AdminApproval`) with the exact payload and reason. They take effect only when **another admin** with the same permission approves. The asker can only cancel. Two admins approving at once: one wins (atomic claim). Requests expire after 72 hours. One open request per kind and target.

- **Ledger adjustment:** one balanced journal of kind `adjustment` on the person's naira balance, from `expense:adjustments` (adding) or to `income:adjustments` (taking back). Old journals are never touched. The ledger's own guard refuses taking back more than the balance; the request then shows "failed" and nothing moves. Up to ₦10,000,000 each.
- **Raise limits:** per transfer, out per 24 hours, per trade, trades per 24 hours, for 1 to 365 days. Only ever raises (a lower number than the tier's is ignored).
- **Resolve a large P2P dispute** (phase I-8, `resolve_p2p`): a case whose order is above ₦200,000 (`FOUR_EYES_RESOLVE_KOBO`). The second admin's approval makes the arbiter key sign the escrow's resolution on chain (`docs/beryva.md`, "Phase I-8").

## Kill switches

`sends`, `swaps`, `naira_transfers`, `trades`, `creator` (W-2), `p2p` (I-8: new ads, orders, funding, marking paid and disputes; never a release, refund, cancel or resolution, so coins in escrow can always leave), and `money` (the whole money area). Pausing is instant: the money services read the switches on every action (`server/beryva/controls.ts`), at the review and again at confirm or submit, so a review made before the pause can't go through after it. `money` makes every Beryva route answer 503 with the message. Webhooks, the trackers and reconciliation keep running, so incoming money still lands and money already moving still settles. People see the message on every wallet page (`GET /api/beryva/pauses`, which answers even while everything is paused). Turning a switch back on is four-eyes.

A **frozen** person can't move money out (sends, swaps, naira transfers and payouts, buying and selling); they can still see and receive.

## Screens

| Route | What it is |
|---|---|
| `/admin` | Dashboard: new people, restricted accounts, reported posts (and those sent on by communities), takedowns, waiting KYC, open and unassigned disputes, failed and stuck sends, swaps and naira operations, unverified and unprocessed webhooks, the last reconciliation, the test-network treasury's balances, waiting approvals, active pauses. Each block only for roles that can act on it. |
| `/admin/approvals` | Four-eyes requests: waiting and decided. |
| `/admin/users`, `/admin/users/[id]` | Search by username, email, phone (with country code) or wallet address. The person's profile, status, sessions (log out one or all), reports about them, admin notes, and for money roles KYC tier, naira balance and activity, limits, freeze, Beryva wallet addresses, linked wallets, sends and swaps, requests about them. |
| `/admin/kyc` | Tier 3 proofs of address, oldest first: approve, or turn down with a reason the person reads. They're notified either way. |
| `/admin/moderation` | Reported Channels posts and Community posts in one queue (community escalations first): remove (the poster is told) or keep. Takedowns tab: log a copyright or legal request from a Beryl link, then remove the content or reject it. |
| `/admin/money` | Naira operations and crypto sends, swaps and naira trades with filters and "Check again"; reconciliation runs (run one now); webhook events with their body and "Replay". |
| `/admin/disputes`, `/admin/disputes/[id]` | Cases: open, waiting on buyer, waiting on seller, under review, resolved for buyer, resolved for seller, cancelled. Evidence, internal notes, assignment, timeline. |
| `/admin/switches` | Kill switches. |
| `/admin/songs` | Songs with their licence records: turn on or off. |
| `/admin/audit` | The audit log with filters and CSV export. |

## Changes to the rest of Beryl

- **Tier 3 KYC** now waits for review after the (simulated) provider check (`NairaKyc.tier3Review`). The verify screen says it's waiting, or why it was turned down.
- **Suspended and banned accounts** (`User.restriction`): every session ends at once and sign-in refuses them. A suspension lasts 1, 3, 7 or 30 days.
- **Notices** (`beryl_notice` notifications, can't be switched off): Tier 3 approved or turned down, a warning, a removed post, money frozen or unfrozen, limits raised. They never say who reported or which admin acted.
- **Communities:** moderators can "Send to Beryl" a report they can't settle (`Report.escalatedAt`). Removals by Beryl read as removed by a moderator.
- **Webhook replay** (`replayWebhookEvent`): only signature-verified, unprocessed events from the provider in use, through the same claim and idempotency keys.

## What the console never shows

No full BVN or NIN (only the last 4 digits exist), no recovery phrase or private key (they never reach the server), no session tokens, setup codes or authenticator secrets, no signed or unsigned transactions, no idempotency keys. Phone numbers show their last 4 digits. Tested on the routes' real JSON (`tests/admin/admin-secrets.test.ts`).

## Dispute evidence

PNG, JPEG, WebP or PDF, checked by their first bytes, up to 2 MB, stored in MongoDB (`DisputeEvidence`), served only to admins as a download with `Content-Security-Policy: sandbox`. Not on Cloudinary: evidence often holds bank details and other personal data, and Cloudinary delivery links are public. I-8 can move it to private object storage if volumes grow.

**P2P cases (phase I-8).** An escrow's `DisputeOpened` event opens a case with the order's ref; the buyer's and seller's proof files are copied into its evidence. The case page shows the order, its whole chat, its transactions and the escrow read from the chain now (each read audited as `view_case_order`). Resolving a P2P case signs the escrow's `resolve` with the arbiter key and records the transaction in the case timeline.

## Security headers

`/admin` and `/api/admin` get their own CSP (`lib/security/headers.ts`): only Beryl's own scripts (nonce), `connect-src 'self'`, no frames, Trusted Types in production. The one outside origin is Cloudinary delivery, for images and video only (previews of reported posts). Plus `X-Robots-Tag: noindex`, `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`.

## Rate limits (per admin)

Reads 240 a minute; changes 60 per 10 minutes; exports 10 per 10 minutes; evidence uploads 30 per 10 minutes; step-up tries 10 per 15 minutes and factor setup 10 an hour per Beryl user.

## Env vars (server-only)

| Name | What it is |
|---|---|
| `ADMIN_SECRET_KEY` | 32 random bytes (hex or base64). Encrypts authenticator secrets. Required in production. |
| `ADMIN_ORIGIN`, `ADMIN_RP_ID` | Where admin passkeys work once the console has its own subdomain. Empty = the same site as Beryva's passkeys. |

## Known gaps

- Admin roles change only from the command line; there's no admin management screen (on purpose).
- No email to the person for warnings, suspensions or bans: they get an in-app notice (warnings) or the sign-in refusal (suspension, ban).
- KYC review can't show the document: while KYC is simulated, it never leaves the person's device. With Dojah, the reviewer looks it up there.
- Disputes are opened by hand until I-8; resolving doesn't move money yet.
- Reports on users, messages, statuses and comments aren't in the moderation queue (nothing in the app files them yet).
- The console moves to its own subdomain at launch (with the money area).
