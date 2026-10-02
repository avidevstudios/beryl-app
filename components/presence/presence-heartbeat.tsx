"use client";

import { usePresenceHeartbeat } from "@/hooks/use-presence-heartbeat";

/** Phase 9 — mounted once in the signed-in app layout; renders nothing. */
export function PresenceHeartbeat() {
  usePresenceHeartbeat();
  return null;
}
