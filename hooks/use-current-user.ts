import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api-client";
import type { MeResponse } from "@/types/api";

export function useCurrentUser() {
  return useQuery<MeResponse, ApiError>({
    queryKey: ["me"],
    queryFn: () => api.get<MeResponse>("/api/auth/me"),
    retry: false, // a 401 here means "signed out" — retrying won't help
  });
}
