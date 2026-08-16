import { createClient } from "@supabase/supabase-js";

export interface RealtimeProvider {
  /** Broadcasts an event to everyone currently subscribed to `channel`. Fire-and-forget from the caller's perspective — MongoDB is the durable record; this is fan-out only. */
  publish(channel: string, event: string, payload: unknown): Promise<void>;
}

/**
 * Supabase Realtime (free tier) used purely as a broadcast bus — chosen
 * over a dedicated WebSocket server because Vercel serverless functions
 * can't hold persistent connections (see docs/architecture.md §2). The
 * client subscribes directly to Supabase using the anon key; the server
 * publishes using the service-role key. Content is never written TO
 * Supabase — only "something changed" events, after MongoDB has already
 * persisted the real record.
 */
class SupabaseRealtimeProvider implements RealtimeProvider {
  async publish(channel: string, event: string, payload: unknown): Promise<void> {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set. See .env.example.");
    }
    const client = createClient(url, key, { realtime: { params: { eventsPerSecond: 10 } } });
    const ch = client.channel(channel);
    await new Promise<void>((resolve, reject) => {
      ch.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          ch.send({ type: "broadcast", event, payload })
            .then(() => {
              client.removeChannel(ch);
              resolve();
            })
            .catch(reject);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reject(new Error(`Supabase channel subscribe failed: ${status}`));
        }
      });
    });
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

export const realtimeProvider: RealtimeProvider = isSupabaseConfigured()
  ? new SupabaseRealtimeProvider()
  : new ConsoleRealtimeProvider();
