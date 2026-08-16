import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

interface AvailabilityResponse {
  available: boolean;
  reason?: string;
}

export function useUsernameAvailability(username: string, enabled: boolean) {
  return useQuery({
    queryKey: ["username-available", username],
    queryFn: () => api.get<AvailabilityResponse>(`/api/auth/username-available?username=${encodeURIComponent(username)}`),
    enabled: enabled && username.trim().length >= 3,
    staleTime: 0,
  });
}
