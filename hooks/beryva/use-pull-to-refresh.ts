"use client";

import { useEffect, useRef, useState } from "react";

/** How far (px) to pull down from the top of the page before letting go refreshes. */
export const PULL_THRESHOLD = 72;

/**
 * Phase I-3: pull down at the top of the page (touch) to refresh. Returns
 * how far it's pulled (0 when idle) so the screen can show it. Desktop and
 * keyboard users get a Refresh button instead.
 */
export function usePullToRefresh(onRefresh: () => void, enabled = true): number {
  const [distance, setDistance] = useState(0);
  const start = useRef<number | null>(null);
  const pulled = useRef(0);
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;

  useEffect(() => {
    if (!enabled) return;
    const onStart = (e: TouchEvent) => {
      start.current = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0]!.clientY : null;
      pulled.current = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (start.current === null) return;
      const dy = e.touches[0]!.clientY - start.current;
      pulled.current = dy > 0 ? Math.min(dy * 0.5, PULL_THRESHOLD * 1.5) : 0;
      setDistance(pulled.current);
    };
    const onEnd = () => {
      if (start.current !== null && pulled.current >= PULL_THRESHOLD) refresh.current();
      start.current = null;
      pulled.current = 0;
      setDistance(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [enabled]);

  return distance;
}
