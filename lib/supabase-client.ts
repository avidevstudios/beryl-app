import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;
let attempted = false;

/**
 * Returns a singleton Supabase client for the browser, or null if
 * NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_ANON_KEY aren't configured.
 * Callers (use-chat-realtime.ts) treat null as "realtime unavailable" and
 * degrade gracefully rather than crash — matches the server-side
 * ConsoleRealtimeProvider fallback in spirit (dev without full setup still
 * works, just without live updates).
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  if (attempted) return null;
  attempted = true;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  cachedClient = createClient(url, key);
  return cachedClient;
}
