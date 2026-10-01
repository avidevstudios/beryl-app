import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

interface RequestPhoneCodeResponse {
  sent: boolean;
  phoneNumber: string;
  maskedPhoneNumber: string;
}

/** Phase 8 — sends a verification code to the number (dev: printed in the `npm run dev` terminal). */
export function useRequestPhoneCode() {
  return useMutation({
    mutationFn: (phoneNumber: string) =>
      api.post<RequestPhoneCodeResponse>("/api/profile/phone/request", { phoneNumber }),
  });
}

/** Phase 8 — confirms the code; on success the number is saved and ["me"] is refreshed. */
export function useVerifyPhoneCode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { phoneNumber: string; code: string }) =>
      api.post<{ verified: boolean; phoneNumber: string }>("/api/profile/phone/verify", input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
}
