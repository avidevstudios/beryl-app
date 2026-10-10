# Beryl — pre-launch audit findings

Recorded after the pre-launch audit fixes (`601692f`). Items 11–20 were report-only; nothing below has been changed in code. Open work is tracked in `docs/ROADMAP.md` (Phase 16).

## Items 11–20

| # | Item | Status | Findings |
|---|---|---|---|
| 11 | Colour contrast | DEFERRED TO REDESIGN (a BLOCKER if launch comes first) | These ratios are calculated from the colour tokens, not measured in a browser. **Dark theme:** white text on primary buttons and your own bubbles **4.23**; primary-coloured text on page background **4.42**, on surface **4.14**, on raised surface **3.83**; bubble timestamp (white at 80%) on primary **3.26**; blue "read" tick on primary **2.54** (icons need 3:1). **Light theme:** green "Saved" text **3.70**. **Status composer placeholder** (white at 60%) on 5 of the 6 background colours: **2.79–3.12**, and 4.26 on the brand blue. Status reply placeholder **4.40**. The orange warning colour (2.63) isn't used for any text. |
| 12 | Visual style | OK | No purple gradients, cursor effects or scroll animations. The scroll watchers only load more items. The one gradient is a dark fade so text stays readable on video thumbnails. Round buttons are only the call and viewer controls. Leftover template text: the "Wave design tokens" comment in `globals.css`, and an outdated comment at the top of `top-nav.tsx`. |
| 13 | Honesty | OK | No reviews, testimonials or invented numbers; every count comes from real database rows. There are no seed scripts. `@faker-js/faker` is installed but nothing uses it. The dev email and SMS stand-ins can't run in production. The tagline "Private and group messaging" could be read as "encrypted"; messages are not end-to-end encrypted. |
| 14 | Data collected | NEEDS OWNER | **Account:** email, name, username, bio, photos, optional phone, privacy and notification settings, online / last seen. **Content:** messages and attachments, reactions, read receipts, statuses and their views, videos, likes, comments and views. **Social:** follows, blocks, groups. **Logs:** call records, notifications. **Sessions:** browser, OS, raw user agent and IP. All of it is in MongoDB; media is in Cloudinary. Only these expire automatically: login codes, rate-limit rows, statuses after 24 h (their media files stay). Everything else is kept forever and accounts can't be deleted. **Flagged:** session IP (the raw forwarded address chain) is stored but never used; `passwordHash` and the `Report` model are never used; the username-search privacy setting is stored but not enforced. |
| 15 | Cookies and storage | OK | `beryl_session`: login, httpOnly, 30 days. `beryl_pending_signup`: 15 min during sign-up. localStorage: `beryl-theme`, `beryl:desktop-notifications`, `beryl:desktop-notifications-prompt-dismissed`. All are strictly necessary or a setting the user chose. I didn't check in a browser whether the Supabase library writes anything of its own. |
| 16 | Third parties | NEEDS OWNER (hosting) | **MongoDB Atlas:** all data. **Resend:** email address and login code. **Cloudinary:** uploaded media, sent straight from the browser. **Supabase Realtime:** live message, typing and call-signalling events, plus user IDs in tokens. **Google public STUN:** callers' IP addresses. **Optional TURN server:** call audio and video. **No analytics or tracking:** no such packages or scripts. The Inter font is named but never downloaded, and icons are bundled. |
| 17 | Images, fonts, icons | NEEDS OWNER | lucide-react icons (ISC licence). No font files are shipped. **Unknown origin:** `docs/design/mockup-1..3.png` (not shipped). There's no favicon and no share image. |
| 18 | Legal pages and consent | BLOCKER | No privacy policy, no terms, no consent at sign-up. A refund policy is N/A because there are no payments. The facts needed are in question 5 below. |
| 19 | Sticky CTA, breadcrumbs, FAQ | N/A, plus one NEEDS OWNER | **Sticky CTA:** N/A. The message box is already fixed at the bottom; there's nothing to sell. **Breadcrumbs:** N/A. The app is shallow and Settings subpages already have a back link. **FAQ:** a short help page would help, linked from `/login` and Settings (code didn't arrive, why add a phone number, what a channel is, calls failing across networks). The owner would need to write it. |
| 20 | Launch blockers | BLOCKER | Listed below. |

## Questions for the owner (NEEDS OWNER)

1. **Favicon and share image:** can you supply them (favicon.ico or SVG, and a 1200×630 image)?
2. **Mockups:** where do `docs/design/mockup-1..3.png` come from, and what licence are they under?
3. **Retention:** how long should we keep messages, notifications, old sessions, call records, deleted-message media and expired-status media?
4. **Session data:** should we keep storing the IP address and full user agent? If yes, for what purpose and for how long?
5. **Legal facts:**
   - legal entity name and address, and a contact or privacy email
   - governing law and target countries (GDPR/UK/US-state rules)
   - minimum user age
   - hosting provider and data region, and confirmation of the processor list in item 16
   - content and moderation rules and a reporting route
   - the licence users give for content they upload
   - an effective date
6. **Tagline:** keep "Private … messaging" (messages aren't end-to-end encrypted), or reword it?
7. **Help page:** do you want an FAQ, and will you write it?

## Launch blockers

- **Security** (Phase 16): rotate the realtime signing key, remove Atlas `0.0.0.0/0` access, rotate the Atlas password.
- **Outdated framework:** Next 14.2.5 needs upgrading, then a clean `npm audit`.
- **Missing doc:** `docs/deployment.md` doesn't exist, though `.env.example` points to it.
- **Calls across networks:** no TURN server, so many calls won't connect. Either add one or label calls as limited.
- **Phone verification:** there's no SMS provider, so it fails in production. Either wire one up or hide the feature.
- **Account deletion** doesn't exist.
- **Deleted media stays online:** files from "delete for everyone" messages and expired statuses stay reachable on Cloudinary. Either fix this or state it in the privacy policy.
- **Legal pages and sign-up consent** (item 18).
- **Dark-theme contrast** (item 11), if launch comes before the redesign.

Not blockers, but still open: ESLint, non-atomic message writes, Web Push, ringtone, two-step verification, cleaning up old sessions and notifications, the 5-minute window where a revoked session's realtime token still works, and the remaining known issues (edit history, invite links shown only once, join-request limits, "delete for me" sync).
