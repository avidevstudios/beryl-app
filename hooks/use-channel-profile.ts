import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { ChannelProfileSummary } from "@/types/api";

export function useChannelProfile(username: string) {
  return useQuery({
    queryKey: ["channel-profile", username],
    queryFn: () =>
      api.get<{ channelProfile: ChannelProfileSummary }>(`/api/channel/${encodeURIComponent(username)}`),
    enabled: username.length > 0,
  });
}

interface CreateChannelInput {
  username: string;
  displayName: string;
  bio?: string;
}

/** Phase 8 — UI for the existing POST /api/channel/create. Refreshes ["me"] (hasChannel) on success. */
export function useCreateChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateChannelInput) =>
      api.post<{ channelProfile: { userId: string; username: string; displayName: string; bio: string | null } }>(
        "/api/channel/create",
        input
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}
