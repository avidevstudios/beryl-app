export interface RealtimeMessage {
  channel: string;
  event: string;
  payload: unknown;
}

export interface RealtimeProvider {
  /** Broadcasts an event to everyone currently subscribed to `channel`. Fire-and-forget from the caller's perspective — MongoDB is the durable record; this is fan-out only. */
  publish(channel: string, event: string, payload: unknown): Promise<void>;
  /** Phase 11 — many events (e.g. one per group member's user:{id} topic) in as few requests as possible. Optional: callers fall back to publish(). */
  publishMany?(messages: RealtimeMessage[]): Promise<void>;
}

const PUBLISH_TIMEOUT_MS = 5_000;
/** Messages per REST broadcast request. */
const PUBLISH_BATCH_SIZE = 100;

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
    await this.publishMany([{ channel, event, payload }]);
  }

  /** The REST endpoint takes a list of messages, so a fan-out to many topics is one request per PUBLISH_BATCH_SIZE. */
  async publishMany(messages: RealtimeMessage[]): Promise<void> {
    for (let i = 0; i < messages.length; i += PUBLISH_BATCH_SIZE) {
      await this.send(messages.slice(i, i + PUBLISH_BATCH_SIZE));
    }
  }

  private async send(batch: RealtimeMessage[]): Promise<void> {
    if (batch.length === 0) return;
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
      body: JSON.stringify({
        messages: batch.map(({ channel, event, payload }) => ({ topic: channel, event, payload, private: true })),
      }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    });
    if (!res.ok) {
      const first = batch[0]!;
      const what = batch.length === 1 ? `${first.channel} :: ${first.event}` : `${batch.length} events (first ${first.channel} :: ${first.event})`;
      throw new Error(`Supabase broadcast failed with HTTP ${res.status} for ${what}`);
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
    // Phase 12b: call signaling carries SDP and ICE candidates (IP addresses) — never log it.
    const shown = event === "call:signal" ? "[call signal — not logged]" : payload;
    // eslint-disable-next-line no-console
    console.log(`\n📡 [dev realtime — no Supabase configured] ${channel} :: ${event}\n`, shown, "\n");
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

/** Test/dev-only — every captured event, oldest first (e.g. to find the user:{id} fan-out among chat events). */
export function getCapturedRealtimeEvents(): CapturedEvent[] {
  if (isSupabaseConfigured()) {
    throw new Error("getCapturedRealtimeEvents is only available with the dev ConsoleRealtimeProvider.");
  }
  return [...capturedEvents];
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
export const realtimeProvider: Required<RealtimeProvider> = {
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
  async publishMany(messages: RealtimeMessage[]): Promise<void> {
    if (messages.length === 0) return;
    try {
      if (transport.publishMany) await transport.publishMany(messages);
      else for (const m of messages) await transport.publish(m.channel, m.event, m.payload);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(
        `[realtime] batch publish of ${messages.length} events failed — the write itself succeeded.`,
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
