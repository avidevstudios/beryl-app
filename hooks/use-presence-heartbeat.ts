"use client";

import { useEffect } from "react";
import { HEARTBEAT_INTERVAL_MS } from "@/lib/presence-config";

/** The server allows 10 heartbeats a minute, so one minute always clears the window. */
const RATE_LIMIT_BACKOFF_MS = 60_000;
const MAX_RATE_LIMIT_BACKOFF_MS = 5 * 60_000;

/**
 * Phase 9 — heartbeat presence. While the app is open AND the tab is
 * visible, pings POST /api/presence/heartbeat every HEARTBEAT_INTERVAL_MS
 * (and immediately when the tab becomes visible again).
 *
 * A HIDDEN tab only stops pinging — it is NOT marked offline, because
 * "hidden" also happens transiently (Alt-Tab, opening an attachment in a
 * new tab, the OS treating a window as covered); the server's 90-second
 * threshold ends presence on its own if the user really left. Only an
 * actual page unload (pagehide that isn't a back/forward-cache entry) and
 * logout mark the user offline immediately.
 *
 * A 429 pauses pinging (no immediate retry, including on tab return) for
 * RATE_LIMIT_BACKOFF_MS, doubling on repeated 429s up to the cap. Being
 * rate limited only means presence is already fresh, so it's never logged.
 */
export function usePresenceHeartbeat(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let pausedUntil = 0;
    let backoff = RATE_LIMIT_BACKOFF_MS;

    const ping = () => {
      if (Date.now() < pausedUntil) return;
      void fetch("/api/presence/heartbeat", { method: "POST", credentials: "include" })
        .then((res) => {
          // Phase 14: this device was signed out (Settings → Devices, or the session expired).
          if (res?.status === 401) window.location.assign("/login");
          else if (res?.status === 429) {
            pausedUntil = Date.now() + backoff;
            backoff = Math.min(backoff * 2, MAX_RATE_LIMIT_BACKOFF_MS);
          } else if (res?.ok) backoff = RATE_LIMIT_BACKOFF_MS;
        })
        .catch(() => {});
    };
    const goOffline = (event?: PageTransitionEvent) => {
      // persisted = entering the back/forward cache; the page may come right back.
      if (event?.persisted) return;
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        navigator.sendBeacon("/api/presence/offline");
      } else {
        void fetch("/api/presence/offline", { method: "POST", credentials: "include", keepalive: true }).catch(() => {});
      }
    };
    const start = () => {
      if (timer) return;
      ping();
      timer = setInterval(ping, HEARTBEAT_INTERVAL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", goOffline);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", goOffline);
    };
  }, []);
}
