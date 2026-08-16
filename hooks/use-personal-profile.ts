import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import type { PersonalProfileSummary } from "@/types/api";

export function usePersonalProfile(userId: string) {
  return useQuery({
    queryKey: ["personal-profile", userId],
    queryFn: () => api.get<{ profile: PersonalProfileSummary }>(`/api/users/${userId}/profile`),
    enabled: userId.length > 0,
  });
}
