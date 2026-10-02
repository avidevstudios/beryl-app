"use client";

import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase-client";
import {
  acquireRealtimeTopic,
  confirmRealtimeTopic,
  onRealtimeTopicsDenied,
  releaseRealtimeTopic,
} from "@/lib/realtime-auth";

export type BroadcastHandlers = Record<string, (payload: unknown) => void>;

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/** Delay before re-join attempt `attempt` (0-based): 1s, 2s, 4s, … capped at 30s. */
export function realtimeRetryDelay(attempt: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
}

/**
 * Phase 9 — subscribes to ONE private Supabase Realtime channel
 * (`chat:{id}` / `group:{id}`) after obtaining a server-minted token that
 * permits it (lib/realtime-auth.ts). If the server denies the topic — now
 * or at a later token refresh (removed from the group, left, blocked) —
 * the channel is removed. Handlers are read through a ref so the
 * subscription only re-establishes when the topic changes.
 *
 * A join that times out or errors (e.g. a slow first join) is retried with
 * exponential backoff on a fresh channel, re-confirming the token first;
 * the backoff resets once a join succeeds.
 */
export function useRealtimeChannel(topic: string | null, handlers: BroadcastHandlers): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !topic) return;

    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    let denied = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const removeChannel = () => {
      if (channel) {
        void client.removeChannel(channel);
        channel = null;
      }
    };

    const join = () => {
      const joined = client.channel(topic, { config: { private: true } });
      channel = joined;
      for (const event of Object.keys(handlersRef.current)) {
        joined.on("broadcast", { event }, ({ payload }) => handlersRef.current[event]?.(payload));
      }
      joined.subscribe((status, err) => {
        if (cancelled || channel !== joined) return; // a channel we already replaced or removed
        if (status === "SUBSCRIBED") {
          attempt = 0;
          return;
        }
        if (status !== "CHANNEL_ERROR" && status !== "TIMED_OUT") return;
        // Surface join failures instead of swallowing them (e.g. a token the
        // Supabase project doesn't trust shows up here as JwtSignatureError).
        const delay = realtimeRetryDelay(attempt++);
        // eslint-disable-next-line no-console
        console.warn(
          `[realtime] couldn't join ${topic}: ${status}${err ? ` — ${err.message}` : ""}; retrying in ${delay / 1000}s`,
        );
        removeChannel();
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void confirmRealtimeTopic(client, topic).then((allowed) => {
            if (!cancelled && !denied && allowed && !channel) join();
          });
        }, delay);
      });
    };

    const stopListening = onRealtimeTopicsDenied((deniedTopics) => {
      if (!deniedTopics.includes(topic)) return;
      denied = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      removeChannel();
    });

    void acquireRealtimeTopic(client, topic).then((allowed) => {
      if (cancelled || !allowed) return;
      join();
    });

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      stopListening();
      removeChannel();
      releaseRealtimeTopic(topic);
    };
  }, [topic]);
}
