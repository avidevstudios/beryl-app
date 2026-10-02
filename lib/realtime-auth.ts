import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Phase 9 — browser-side manager for the Realtime JWT (one per socket).
 *
 * Every mounted channel hook registers its topic here. The manager keeps
 * ONE token covering all currently registered topics: it fetches a new one
 * from POST /api/realtime/token when a topic is added that the current
 * token doesn't cover, and again shortly before expiry. Each refresh is a
 * fresh MongoDB membership check on the server, so a topic the user lost
 * access to (removed from a group, left, blocked) comes back in `denied`;
 * listeners are told so they drop that channel. The token is applied with
 * realtime.setAuth(), which also re-authorizes channels already joined.
 */

interface TokenState {
  token: string;
  expiresAt: number;
  topics: Set<string>;
}

type DeniedListener = (deniedTopics: string[]) => void;

const REFRESH_BEFORE_EXPIRY_MS = 60_000;

const registered = new Map<string, number>(); // topic -> mount count
const deniedListeners = new Set<DeniedListener>();
let current: TokenState | null = null;
let inflight: Promise<TokenState | null> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let unavailable = false; // server said realtime isn't configured — stop asking

function coversAll(state: TokenState | null, topics: string[]): boolean {
  if (!state || state.expiresAt - Date.now() < REFRESH_BEFORE_EXPIRY_MS) return false;
  return topics.every((t) => state.topics.has(t));
}

async function fetchToken(topics: string[]): Promise<{ token: string; expiresAt: number; topics: string[]; denied: string[] } | "forbidden" | "unavailable" | null> {
  const res = await fetch("/api/realtime/token", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topics }),
  }).catch(() => null);
  if (!res) return null;
  if (res.status === 503) return "unavailable";
  if (res.status === 403) return "forbidden";
  if (!res.ok) return null;
  return res.json();
}

function scheduleRefresh(client: SupabaseClient, expiresAt: number): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  const delay = Math.max(5_000, expiresAt - Date.now() - REFRESH_BEFORE_EXPIRY_MS);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (registered.size > 0) void ensureToken(client, true);
  }, delay);
}

async function ensureToken(client: SupabaseClient, force = false): Promise<TokenState | null> {
  if (unavailable) return null;
  const wanted = Array.from(registered.keys());
  if (wanted.length === 0) return current;
  if (!force && coversAll(current, wanted)) return current;
  if (inflight) {
    const result = await inflight;
    if (coversAll(result, Array.from(registered.keys()))) return result;
  }

  inflight = (async () => {
    const result = await fetchToken(wanted);
    if (result === "unavailable") {
      unavailable = true;
      // eslint-disable-next-line no-console
      console.warn("[realtime] live updates are not configured on the server; continuing without them.");
      return null;
    }
    if (result === "forbidden") {
      notifyDenied(wanted);
      return null;
    }
    if (!result) return current; // network hiccup — keep what we have; the next mount/refresh retries
    current = { token: result.token, expiresAt: result.expiresAt, topics: new Set(result.topics) };
    client.realtime.setAuth(result.token);
    scheduleRefresh(client, result.expiresAt);
    if (result.denied.length > 0) notifyDenied(result.denied);
    return current;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

function notifyDenied(topics: string[]): void {
  for (const listener of deniedListeners) listener(topics);
}

/** Registers `topic` and resolves true once the socket holds a token that permits it. */
export async function acquireRealtimeTopic(client: SupabaseClient, topic: string): Promise<boolean> {
  registered.set(topic, (registered.get(topic) ?? 0) + 1);
  const state = await ensureToken(client);
  return Boolean(state?.topics.has(topic));
}

/**
 * For an already-registered topic: resolves true if the socket's token still
 * permits it, fetching a fresh one first if it's expiring. Used before
 * re-joining after a failed subscribe; doesn't change the mount count.
 */
export async function confirmRealtimeTopic(client: SupabaseClient, topic: string): Promise<boolean> {
  const state = await ensureToken(client);
  return Boolean(state?.topics.has(topic));
}

export function releaseRealtimeTopic(topic: string): void {
  const count = (registered.get(topic) ?? 1) - 1;
  if (count <= 0) registered.delete(topic);
  else registered.set(topic, count);
  // No refresh needed: the next scheduled refresh simply omits it.
}

export function onRealtimeTopicsDenied(listener: DeniedListener): () => void {
  deniedListeners.add(listener);
  return () => deniedListeners.delete(listener);
}

/** Test-only reset of module state. */
export function __resetRealtimeAuthForTests(): void {
  registered.clear();
  deniedListeners.clear();
  current = null;
  inflight = null;
  unavailable = false;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
}
