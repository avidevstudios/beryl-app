"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRequestOtp, useVerifyOtp, useCompleteProfile } from "@/hooks/use-auth";
import { useUsernameAvailability } from "@/hooks/use-username-availability";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ApiError } from "@/lib/api-client";
import { nextPathFromLocation } from "@/lib/safe-next";

type Step = "email" | "code" | "profile";

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const requestOtp = useRequestOtp();
  const verifyOtp = useVerifyOtp();
  const completeProfile = useCompleteProfile();

  const debouncedUsername = useDebouncedValue(username, 350);
  const availability = useUsernameAvailability(debouncedUsername, step === "profile");
  const usernameTaken = debouncedUsername.length >= 3 && availability.data !== undefined && !availability.data.available;

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await requestOtp.mutateAsync(email);
      setStep("code");
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Couldn't send the code. Try again.");
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const result = await verifyOtp.mutateAsync({ email, code });
      if (result.newUser) {
        setStep("profile");
      } else {
        // Phase 12: back to where sign-in was required (e.g. an invite link).
        router.push(nextPathFromLocation() ?? "/chat");
      }
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Verification failed.");
    }
  };

  const handleCompleteProfile = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await completeProfile.mutateAsync({ name, username });
      // Phase 8: optional phone verification + channel setup.
      const next = nextPathFromLocation();
      router.push(next ? `/onboarding?next=${encodeURIComponent(next)}` : "/onboarding");
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Couldn't create your account.");
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="mb-1 text-2xl font-semibold text-primary">Beryl</h1>
      <p className="mb-8 text-text-muted">Connect, share, and stay closer.</p>

      {step === "email" && (
        <form onSubmit={handleRequestOtp} className="flex flex-col gap-3">
          <label htmlFor="email" className="text-sm font-medium text-text">
            Email address
          </label>
          <Input
            id="email"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
          {formError && <p role="alert" className="text-sm text-error">{formError}</p>}
          <Button type="submit" disabled={requestOtp.isPending}>
            {requestOtp.isPending && <Spinner />}
            Send code
          </Button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={handleVerifyOtp} className="flex flex-col gap-3">
          <label htmlFor="code" className="text-sm font-medium text-text">
            Enter the 6-digit code sent to {email}
          </label>
          <Input
            id="code"
            inputMode="numeric"
            autoFocus
            required
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            placeholder="123456"
            className="tracking-[0.5em]"
          />
          {formError && <p role="alert" className="text-sm text-error">{formError}</p>}
          <Button type="submit" disabled={verifyOtp.isPending || code.length !== 6}>
            {verifyOtp.isPending && <Spinner />}
            Verify
          </Button>
          <button
            type="button"
            className="text-sm text-text-muted underline"
            onClick={() => {
              setStep("email");
              setCode("");
            }}
          >
            Use a different email
          </button>
        </form>
      )}

      {step === "profile" && (
        <form onSubmit={handleCompleteProfile} className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">Almost there. Set up your profile.</p>
          <label htmlFor="name" className="text-sm font-medium text-text">
            Your name
          </label>
          <Input id="name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} />

          <label htmlFor="username" className="text-sm font-medium text-text">
            Username
          </label>
          <div className="relative">
            <Input
              id="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              placeholder="john.doe"
              aria-invalid={usernameTaken || undefined}
              aria-describedby={usernameTaken ? "username-error" : undefined}
              className="pr-8"
            />
            {debouncedUsername.length >= 3 && availability.data && (
              <span className="absolute right-2 top-1/2 -translate-y-1/2">
                {availability.data.available ? (
                  <Check className="h-4 w-4 text-success" role="img" aria-label="Username available" />
                ) : (
                  <X className="h-4 w-4 text-error" aria-hidden="true" />
                )}
              </span>
            )}
          </div>
          {usernameTaken && (
            <p id="username-error" role="alert" className="text-sm text-error">
              {availability.data?.reason ?? "That username is taken."}
            </p>
          )}

          {formError && <p role="alert" className="text-sm text-error">{formError}</p>}
          <Button
            type="submit"
            disabled={completeProfile.isPending || (availability.data ? !availability.data.available : false)}
          >
            {completeProfile.isPending && <Spinner />}
            Finish
          </Button>
        </form>
      )}
    </main>
  );
}
