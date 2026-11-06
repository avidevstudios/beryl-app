"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api-client";
import { LOCK_TIMINGS } from "@/lib/beryva/limits";
import type { BeryvaDeviceItem, BeryvaPasskeyItem, KeyStatusView, WalletAssetView } from "@/types/beryva";

// Phase I-4: the in-app wallet and the Beryva lock, for the Wallet area's pages.

/** Key pages need a full page load (their stricter CSP is set per document), so every way in is a plain navigation. */
export function goToKeyPage(path: string) {
  window.location.assign(path);
}

export function unlockPath(next?: string) {
  const back = next ?? (typeof window !== "undefined" ? window.location.pathname : "/wallet");
  return `/wallet/keys/unlock?next=${encodeURIComponent(back.startsWith("/wallet") ? back : "/wallet")}`;
}

/** A Beryva route answered "locked": go to the lock screen. */
export function isLockedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 423;
}

export function useKeyStatus(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "keys", "status"],
    queryFn: () => api.get<{ status: KeyStatusView }>("/api/beryva/keys/status"),
    enabled,
    retry: false,
  });
}

export function useWalletAssets(enabled = true) {
  return useQuery({
    queryKey: ["beryva", "keys", "assets"],
    queryFn: () => api.get<{ assets: WalletAssetView[]; checkedAt: string }>("/api/beryva/keys/assets"),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useBeryvaSecurity(enabled = true) {
  const devices = useQuery({
    queryKey: ["beryva", "keys", "devices"],
    queryFn: () => api.get<{ devices: BeryvaDeviceItem[] }>("/api/beryva/keys/devices"),
    enabled,
    retry: false,
  });
  const passkeys = useQuery({
    queryKey: ["beryva", "keys", "passkeys"],
    queryFn: () => api.get<{ passkeys: BeryvaPasskeyItem[] }>("/api/beryva/keys/passkeys"),
    enabled,
    retry: false,
  });
  return { devices, passkeys };
}

function useInvalidateKeys() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["beryva", "keys"] });
}

export function useLockNow() {
  return useMutation({ mutationFn: () => api.post<{ ok: true }>("/api/beryva/keys/lock") });
}

export function useRevokeDevice() {
  const invalidate = useInvalidateKeys();
  return useMutation({ mutationFn: (deviceId: string) => api.delete<{ ok: true }>(`/api/beryva/keys/devices/${deviceId}`), onSuccess: () => invalidate() });
}

export function useRemovePasskey() {
  const invalidate = useInvalidateKeys();
  return useMutation({ mutationFn: (passkeyId: string) => api.delete<{ ok: true }>(`/api/beryva/keys/passkeys/${passkeyId}`), onSuccess: () => invalidate() });
}

export function useStartOverCode() {
  return useMutation({ mutationFn: () => api.post<{ ok: true }>("/api/beryva/keys/start-over/code") });
}

export function useRequestStartOver() {
  const invalidate = useInvalidateKeys();
  return useMutation({ mutationFn: (code: string) => api.post<{ readyAt: string }>("/api/beryva/keys/start-over", { code }), onSuccess: () => invalidate() });
}

export function useCancelStartOver() {
  const invalidate = useInvalidateKeys();
  return useMutation({ mutationFn: () => api.delete<{ ok: true }>("/api/beryva/keys/start-over"), onSuccess: () => invalidate() });
}

/**
 * Auto-lock (docs/beryva-key-design.md 4.5): 5 minutes without activity,
 * 30 minutes in total, or the tab hidden for a minute. Locking deletes
 * the server's unlock grant and goes to the lock screen with a full page
 * load, which also drops anything the page held.
 */
export function useAutoLock(unlock: { expiresAt: string; demo?: boolean } | null | undefined) {
  const lastActive = useRef(Date.now());
  const hiddenAt = useRef<number | null>(null);
  const locking = useRef(false);

  useEffect(() => {
    // Phase DEMO: a demo account has no lock to come back through.
    if (!unlock || unlock.demo) return;
    const lock = () => {
      if (locking.current) return;
      locking.current = true;
      void api
        .post("/api/beryva/keys/lock")
        .catch(() => undefined)
        .finally(() => window.location.assign(unlockPath()));
    };
    const touch = () => {
      lastActive.current = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt.current = Date.now();
      else {
        if (hiddenAt.current && Date.now() - hiddenAt.current >= LOCK_TIMINGS.hiddenSeconds * 1000) lock();
        hiddenAt.current = null;
      }
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    const expires = new Date(unlock.expiresAt).getTime();
    let lastPing = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastActive.current >= LOCK_TIMINGS.idleMinutes * 60_000 || now >= expires) lock();
      if (hiddenAt.current && now - hiddenAt.current >= LOCK_TIMINGS.hiddenSeconds * 1000) lock();
      // Activity on the page counts on the server too (the grant's idle timer).
      if (now - lastPing >= 60_000 && lastActive.current > lastPing) {
        lastPing = now;
        void api
          .get<{ status: KeyStatusView }>("/api/beryva/keys/status")
          .then((res) => {
            if (!res.status.unlocked) lock();
          })
          .catch(() => undefined);
      }
    }, 5_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [unlock]);
}
