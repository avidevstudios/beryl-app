# Realtime setup (Supabase, Phase 9)

Beryl uses Supabase Realtime **only as a broadcast bus**: MongoDB stores everything, and the server
publishes `message:new`, `message:read`, `typing`, … to **private** channels named `chat:{id}` and
`group:{id}`, plus (Phase 11) one per-user channel `user:{id}` carrying that user's list updates
(`inbox:update`, `inbox:typing`) and notifications (`notification:new`) — the token service grants it
only for your own id. The RLS policy below covers all three unchanged. Supabase can't see Beryl's
users or memberships, so:

1. The browser asks `POST /api/realtime/token` for the topics it wants.
2. `server/services/realtime/realtime-token.service.ts` checks each topic against MongoDB and signs a
   5-minute JWT (`role: authenticated`) whose `beryl_topics` claim lists only the permitted topics.
3. The RLS policy in `supabase/realtime-policies.sql` lets a socket receive a broadcast only when the
   channel name is in its token's `beryl_topics`. There is no INSERT policy, so browsers can't send;
   the server publishes with the secret key, which bypasses RLS.

Without Supabase configured, development falls back to logging events to the console.

## 1. API keys → env vars

Supabase dashboard → **Project Settings → API Keys** (and the project URL from **Data API**). Put them
in `.env.local` (git-ignored; never commit or paste these anywhere):

| Supabase value | Env var | Used by |
|---|---|---|
| Project URL (`https://<ref>.supabase.co`) | `NEXT_PUBLIC_SUPABASE_URL` | browser + server |
| Publishable key (`sb_publishable_…`) | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser socket (`lib/supabase-client.ts`) |
| Secret key (`sb_secret_…`) | `SUPABASE_SERVICE_ROLE_KEY` | server REST broadcast (`realtime-provider.ts`) — **server only** |

Legacy JWT-style keys (`eyJ…`) also work for the last two; the provider adds the `Authorization`
header automatically for those.

## 2. ES256 signing key (generate → import → rotate to current)

Beryl signs Realtime tokens with its own key that the Supabase project trusts.

1. Generate a key pair locally (prints one private JWK with a `kid`; writes nothing to disk):

   ```bash
   npx tsx scripts/generate-realtime-signing-key.ts
   ```

2. Supabase dashboard → **Project Settings → JWT Keys** → create a **standby key** → choose
   **import** and paste the private JWK JSON.
3. Click **Rotate keys** so the imported key becomes **current**. Realtime only verifies tokens signed
   with the current (or previously used) key — a key left in standby is rejected.
4. Put the same JSON, on one line, in `.env.local`:

   ```
   SUPABASE_REALTIME_JWT_PRIVATE_KEY='{"kty":"EC","crv":"P-256",…,"kid":"…"}'
   ```

5. Restart `npm run dev`.

When `SUPABASE_REALTIME_JWT_PRIVATE_KEY` is set, `SUPABASE_JWT_SECRET` is ignored. (The legacy HS256
fallback needs the project's **JWT secret**, not an `eyJ…` API key — the server refuses an API key
there.) The key is a secret: generate a fresh one for each environment, and never reuse one that has
been displayed in a shared session or log.

## 3. RLS policy on `realtime.messages`

Supabase dashboard → **SQL Editor → New query** → paste the **whole** of
`supabase/realtime-policies.sql` → **Run** (with nothing selected, so every statement runs). It's
safe to re-run.

The file only drops and re-creates the policy `beryl: receive broadcasts on permitted topics`. It
does **not** `ALTER TABLE realtime.messages`: Supabase already enables RLS on that table and the SQL
Editor's role doesn't own it, so an `ALTER` fails with `42501: must be owner of table messages`.

Verify:

```sql
select
  (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass) as rls_enabled,
  (select coalesce(json_agg(json_build_object('name', policyname, 'cmd', cmd, 'roles', roles::text, 'using', qual)), '[]')
     from pg_policies where schemaname = 'realtime' and tablename = 'messages') as policies;
```

Expected: `rls_enabled = true` and exactly one policy — `SELECT`, roles `{authenticated}`. Remove any
other SELECT/INSERT/ALL policy unless you know you need it (policies are OR-ed, so extras widen
access). `policies = []` means private subscribers receive nothing.

## 4. Turn off "Allow public access"

Only after step 3 verifies: Supabase dashboard → **Realtime → Settings** → turn **Allow public
access** off and save. Public (non-private) channels are then refused with
`PrivateOnly: This project only allows private channels`. It can take a short while to take effect.

## 5. Diagnostic checks

Run these against the real project (e.g. with a throwaway Node script that loads `.env.local`, calls
`issueRealtimeToken` and `SupabaseRealtimeProvider`, and never prints keys or tokens). Expected
results with everything set up:

| # | Check | Expected |
|---|---|---|
| 1 | Token from `issueRealtimeToken(participant, ["chat:{id}"])` | header `alg: ES256` with your `kid`; claims `role: authenticated`, `beryl_topics: ["chat:{id}"]`, TTL 300s |
| 2 | Private subscribe to that chat with the token (`realtime.setAuth(token)`, `{ config: { private: true } }`) | `SUBSCRIBED` |
| — | Control: same private subscribe with only the publishable key | `CHANNEL_ERROR` — "You do not have permissions to read from this Channel topic" |
| 3 | Server publish via `SupabaseRealtimeProvider.publish` | HTTP `202`, event received by the subscriber |
| 4a | Token request for a chat the user isn't in | refused (`forbidden`) by the MongoDB check |
| 4b | Valid token for chat A used to join chat B | `CHANNEL_ERROR` (RLS) |
| 4c | Public (non-private) subscribe with no token | `CHANNEL_ERROR` — `PrivateOnly` |

A first join right after setup can be slow and report `TIMED_OUT`; the app's channel hook
(`hooks/use-realtime-channel.ts`) retries with backoff (1s → 30s), so this recovers on its own.
