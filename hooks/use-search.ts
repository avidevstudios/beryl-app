import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { PhoneSearchResult, UsernameSearchResult } from "@/types/api";

/**
 * Two separate hooks, not one generic "search" hook — this mirrors the
 * server-side split (docs/architecture.md §1) at the client layer too.
 * A phone search resolves to a Personal Profile (direct-chat entry point);
 * a username search resolves to a Channel Profile (follow-first). Nothing
 * here decides that split — it's baked into which endpoint each hook
 * calls, matching the two distinct API routes.
 */

export function usePhoneSearch() {
  return useMutation({
    mutationFn: (phoneNumber: string) =>
      api.post<PhoneSearchResult>("/api/search/phone", { phoneNumber }),
  });
}

/**
 * A cached query, not a mutation — this is deliberate: FollowButton's
 * optimistic update (hooks/use-follow.ts) writes directly into the
 * TanStack Query cache under this same ["username-search", username] key,
 * so the Follow button visibly updates the search result it's rendered
 * inside of. A mutation's result isn't cache-addressable the same way, so
 * that optimistic write would otherwise land nowhere the UI reads from.
 */
export function useUsernameSearch(username: string, enabled: boolean) {
  return useQuery({
    queryKey: ["username-search", username],
    queryFn: () => api.get<UsernameSearchResult>(`/api/search/username?q=${encodeURIComponent(username)}`),
    enabled: enabled && username.trim().length >= 3,
  });
}
