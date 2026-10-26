"use client";

import { api, ApiError } from "@/lib/api-client";

/**
 * Phase A-1: the console's requests. Every request counts as activity (the
 * server ends an admin session after 15 minutes without one); a 401
 * "step_up_required" means it ended, and the console shows the door again.
 */
export const STEP_UP_EVENT = "beryl-admin-step-up";
let lastRequestAt = Date.now();

export function lastAdminRequestAt(): number {
  return lastRequestAt;
}

async function run<T>(p: () => Promise<T>): Promise<T> {
  try {
    const out = await p();
    lastRequestAt = Date.now();
    return out;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event(STEP_UP_EVENT));
    throw err;
  }
}

export const adminApi = {
  get: <T>(path: string) => run(() => api.get<T>(path)),
  post: <T>(path: string, body?: unknown) => run(() => api.post<T>(path, body ?? {})),
  delete: <T>(path: string) => run(() => api.delete<T>(path)),
  /** Multipart (dispute evidence): no JSON content type. */
  upload: <T>(path: string, form: FormData) =>
    run(async () => {
      const res = await fetch(path, { method: "POST", body: form, credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
        throw new ApiError(res.status, body.error?.message ?? "The upload didn't work.", body.error?.code);
      }
      return res.json() as Promise<T>;
    }),
};

export function errorText(err: unknown, fallback = "That didn't work. Try again."): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) sp.set(k, v === true ? "1" : String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}
