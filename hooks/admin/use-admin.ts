"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminApi } from "@/lib/admin/api";
import type { AdminPermission, AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1: the console's data. Every query lives under ["admin", …], and
 * every action refreshes all of them afterwards (counts on the dashboard,
 * the approvals list and the page you're on all move together).
 */
export function useAdminQuery<T>(path: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery({
    queryKey: ["admin", path],
    queryFn: () => adminApi.get<T>(path!),
    enabled: Boolean(path),
    retry: false,
    staleTime: 10_000,
    refetchInterval: opts.refetchInterval,
  });
}

export function useAdminAction<TBody = Record<string, unknown>, TResult = Record<string, unknown>>(
  path: string | ((body: TBody) => string),
  method: "post" | "delete" = "post"
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => {
      const p = typeof path === "function" ? path(body) : path;
      return method === "delete" ? adminApi.delete<TResult>(p) : adminApi.post<TResult>(p, body);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export interface AdminMe {
  role: AdminRole;
  permissions: AdminPermission[];
  idleMinutes: number;
  factors: { id: string; kind: "passkey" | "totp"; label: string; addedAt: string; lastUsedAt: string | null }[];
}

export function useAdminMe() {
  return useAdminQuery<AdminMe>("/api/admin/session");
}
