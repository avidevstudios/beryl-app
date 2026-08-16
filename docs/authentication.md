# Beryl — Authentication

## Flow (passwordless email OTP)

```
POST /api/auth/otp/request   { email }
  → generates a 6-digit code, bcrypt-hashes it, stores it (10 min TTL),
    emails it via the EmailProvider (Resend free tier)
  → rate-limited: 5 requests / 10 minutes per email

POST /api/auth/otp/verify    { email, code }
  → verifies against the hash, max 5 attempts per code
  → EXISTING user  → issues a real session (Session record + httpOnly JWT
                      cookie) → { newUser: false }
  → NEW email      → issues a short-lived (15 min) "pending signup" token
                      as a separate httpOnly cookie, proving this email
                      was just OTP-verified → { newUser: true }

POST /api/auth/complete-profile   { name, username, bio? }
  → only succeeds with a valid pending-signup cookie
  → re-checks email + username uniqueness right before writing (the
    /api/auth/username-available endpoint is advisory/UX only — this is
    the real enforcement)
  → creates the User, issues a real session, clears the pending cookie

POST /api/channel/create   { username, displayName, bio? }
  → requires a real session
  → creates the ChannelProfile (the second identity — see
    docs/architecture.md §3), sets User.hasChannel = true
```

## Why no half-created accounts

A `User` document is only ever created inside `complete-profile`, after
OTP verification. There's no "create account, then verify" ordering —
so an abandoned signup never leaves a ghost account sitting on an email
address, and there's nothing to clean up.

## Sessions and revocation

A session is two things together:
1. A `Session` document (device name, user agent, IP, `revokedAt`)
2. A signed JWT (`{ userId, sessionId }`) stored as an httpOnly cookie

**Every** authenticated request re-checks the `Session` document via
`getCurrentUserId()` — a valid JWT signature alone is not sufficient.
This is what makes "log out this device" (or, later, "log out all other
devices" in Settings) take effect immediately, instead of waiting up to
30 days for the JWT to expire on its own.

## Phone number verification (modular, not yet wired to a provider)

`User.phoneNumber` and `phoneVerified` exist in the schema now.
Verifying a phone number is intentionally not implemented yet — SMS
OTP providers (Twilio etc.) aren't free, and the brief explicitly says
not to introduce a paid SMS provider without discussion. The `OtpCode`
model's `purpose` field already supports a `"verify_email"` case
alongside `"sign_in"`, and the same pattern (generate → hash → email or
SMS → verify) is designed to extend to a `sendPhoneOtp` provider
interface later — same shape as `EmailProvider`
(`server/services/email/email-provider.ts`) — without changing the
`OtpCode` schema or the verify logic.

## What's intentionally NOT built yet

- Devices/sessions list + "revoke this device" UI (Settings phase)
- Rate limiting on `complete-profile` itself (low-value target — it's
  already gated behind a 15-minute single-use token)
