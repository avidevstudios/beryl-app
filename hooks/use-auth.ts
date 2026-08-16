import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

interface VerifyOtpResponse {
  newUser: boolean;
}

interface CompleteProfileResponse {
  user: { userId: string; name: string; username: string };
}

export function useRequestOtp() {
  return useMutation({
    mutationFn: (email: string) => api.post<{ sent: boolean }>("/api/auth/otp/request", { email }),
  });
}

export function useVerifyOtp() {
  return useMutation({
    mutationFn: ({ email, code }: { email: string; code: string }) =>
      api.post<VerifyOtpResponse>("/api/auth/otp/verify", { email, code }),
  });
}

export function useCompleteProfile() {
  return useMutation({
    mutationFn: (input: { name: string; username: string; bio?: string }) =>
      api.post<CompleteProfileResponse>("/api/auth/complete-profile", input),
  });
}
