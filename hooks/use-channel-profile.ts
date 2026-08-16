import { useQuery } from "@tanstack/react-query";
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
