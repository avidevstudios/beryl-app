export interface RealtimeProvider {
  /** Broadcasts an event to everyone currently subscribed to `channel`. Fire-and-forget from the caller's perspective — MongoDB is the durable record; this is fan-out only. */
  publish(channel: string, event: string, payload: unknown): Promise<void>;
}

const PUBLISH_TIMEOUT_MS = 5_000;

/**
 * Supabase Realtime (free tier) used purely as a broadcast bus — chosen
 * over a dedicated WebSocket server because Vercel serverless functions
 * can't hold persistent connections (see docs/architecture.md §2).
 *
 * Phase 9: publishes through Supabase's REST broadcast endpoint
 * (POST /realtime/v1/api/broadcast) to PRIVATE channels — a private
 * broadcast only reaches private subscribers, and those are gated by the
 * RLS policy in supabase/realtime-policies.sql plus Beryl-minted tokens
 * (realtime-token.service.ts). The server key bypasses RLS. One HTTP call
 * per event, instead of opening a websocket per publish as before.
 * Content is never stored in Supabase — only fan-out after MongoDB has
 * persisted the real record.
 */
export class SupabaseRealtimeProvider implements RealtimeProvider {
  async publish(channel: string, event: string, payload: unknown): Promise<void> {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set. See .env.example.");
    }

    const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
    // Legacy service_role keys are JWTs and also go in Authorization; new
    // sb_secret_ keys are sent as the apikey only.
    if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;

    const res = await fetch(`${url.replace(/\/$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages: [{ topic: channel, event, payload, private: true }] }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Supabase broadcast failed with HTTP ${res.status} for ${channel} :: ${event}`);
    }
  }
}

/**
 * Dev-only fallback, same shape as email-provider.ts's ConsoleEmailProvider:
 * if Supabase isn't configured, log instead of throwing, so `npm run dev`
 * still works before Supabase is set up. Never selected in production —
 * this can't silently become a fake production realtime path.
 *
 * Also captures published events in memory, mirroring
 * email-provider.ts's getLastCapturedEmail — tests use this to assert on
 * what message.service.ts actually published (channel/event/payload),
 * rather than only that publish() didn't throw.
 */
interface CapturedEvent {
  channel: string;
  event: string;
  payload: unknown;
}

const capturedEvents: CapturedEvent[] = [];

class ConsoleRealtimeProvider implements RealtimeProvider {
  async publish(channel: string, event: string, payload: unknown): Promise<void> {
    capturedEvents.push({ channel, event, payload });
    // eslint-disable-next-line no-console
    console.log(`\n📡 [dev realtime — no Supabase configured] ${channel} :: ${event}\n`, payload, "\n");
  }
}

function isSupabaseConfigured(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);
}

/** Test/dev-only helper — throws if the real Supabase provider is active, so it can't be accidentally relied on outside tests/dev. */
export function getLastCapturedRealtimeEvent(): CapturedEvent | undefined {
  if (isSupabaseConfigured()) {
    throw new Error("getLastCapturedRealtimeEvent is only available with the dev ConsoleRealtimeProvider.");
  }
  return capturedEvents[capturedEvents.length - 1];
}

export function clearCapturedRealtimeEvents(): void {
  capturedEvents.length = 0;
}

function defaultTransport(): RealtimeProvider {
  return isSupabaseConfigured() ? new SupabaseRealtimeProvider() : new ConsoleRealtimeProvider();
}

let transport: RealtimeProvider = defaultTransport();

/**
 * Phase 9 — what every service publishes through. Realtime is best-effort
 * fan-out AFTER the write is durable in MongoDB, so a failed publish (e.g.
 * Supabase unreachable, or misconfigured in production) is logged and
 * swallowed — it must never turn an already-saved message, read receipt
 * or typing signal into a failed request.
 */
export const realtimeProvider: RealtimeProvider = {
  async publish(channel: string, event: string, payload: unknown): Promise<void> {
    try {
      await transport.publish(channel, event, payload);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        `[realtime] publish failed for ${channel} :: ${event} — the write itself succeeded.`,
        err instanceof Error ? err.message : err
      );
    }
  },
};

/** Test-only: swap the underlying transport (e.g. one that throws). Pass null to restore the default. */
export function __setRealtimeTransportForTests(next: RealtimeProvider | null): void {
  if (process.env.NODE_ENV === "production") throw new Error("Not available in production.");
  transport = next ?? defaultTransport();
}
