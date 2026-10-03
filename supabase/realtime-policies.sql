-- Beryl — Phase 9: private Realtime channels
-- =========================================================================
-- Run ONCE in the Supabase dashboard → SQL Editor → New query → Run,
-- AFTER the signing key is set up (see docs in the Phase 9 report /
-- scripts/generate-realtime-signing-key.ts) and BEFORE disabling
-- "Allow public access" in Realtime settings. Safe to re-run.
--
-- How it works: Beryl's server mints a short-lived JWT for each signed-in
-- user (role = authenticated) whose `beryl_topics` claim lists exactly the
-- channels that user may join right now — e.g. ["chat:6abe…", "group:6abf…"]
-- — after checking membership in MongoDB. Phase 11 adds "user:{id}" (your
-- own list updates + notifications), granted only for your own id; the
-- policy below covers it unchanged, so there is nothing to re-run.
-- Realtime evaluates the policy below when a socket joins a private channel
-- (and again whenever the client sends a refreshed token), with
-- realtime.topic() = the channel name.
--
-- Sending: there is deliberately NO insert policy. Browsers can never send
-- broadcasts on any channel; every event (message:new, message:read, typing)
-- is published by the Beryl server with the service key, which bypasses RLS.
-- Presence (Supabase Realtime Presence) is not used, so nothing else is needed.
--
-- RLS: Supabase already enables row level security on realtime.messages, and
-- the SQL Editor's postgres role does not own that table, so this file must
-- not ALTER it (that fails with 42501 "must be owner of table messages").

drop policy if exists "beryl: receive broadcasts on permitted topics" on realtime.messages;

create policy "beryl: receive broadcasts on permitted topics"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and coalesce((select auth.jwt()) -> 'beryl_topics', '[]'::jsonb) ? (select realtime.topic())
);

-- Optional check: list every policy on realtime.messages. Any OTHER
-- permissive SELECT/INSERT policy you may have added earlier would widen
-- access (policies are OR-ed) — remove it unless you know you need it.
-- select policyname, cmd, roles, qual, with_check from pg_policies
-- where schemaname = 'realtime' and tablename = 'messages';
