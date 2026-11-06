"use client";

import { useEffect, useState, type FormEvent } from "react";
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
import { WalletSignIn, WALLET_ONLY_WARNING } from "@/components/auth/wallet-sign-in";
import { Notice } from "@/components/ui/notice";
import { APP_BRAND, BRAND } from "@/lib/brand";
import { LogoTile } from "@/components/brand/logo";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { TryDemoButton } from "@/components/demo/try-demo-button";
import { ConsentLine, LegalLinks } from "@/components/legal/legal-links";

/**
 * Phase S-1: BitKorra opens on wallet sign-in (email codes can't reach
 * everyone until it has its own email domain); `?with=email` opens the
 * email step. Beryl opens on email, as before.
 */
const DEFAULT_STEP: Step = APP_BRAND === "bitkorra" ? "wallet" : "email";

function wantedStep(): Step | null {
  const wanted = new URLSearchParams(window.location.search).get("with");
  return wanted === "email" || wanted === "wallet" ? wanted : null;
}

/** Where a new account goes after the profile step: Beryl's onboarding (phone, channel), or straight into BitKorra. */
function afterProfile(next: string | null): string {
  if (APP_BRAND === "bitkorra") return next ?? BRAND.homePath;
  return next ? `/onboarding?next=${encodeURIComponent(next)}` : "/onboarding";
}

type Step = "email" | "code" | "wallet" | "profile";

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>(DEFAULT_STEP);
  // After hydration (the server can't see ?with=), so both render the same first.
  useEffect(() => {
    const wanted = wantedStep();
    if (wanted) setStep(wanted);
  }, []);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  // Phase W-1: a new account started with a wallet, not an email.
  const [viaWallet, setViaWallet] = useState(false);
  // Phase DEMO: arriving from a hand-off link that had already been used or had run out.
  const [demoExpired, setDemoExpired] = useState(false);
  useEffect(() => {
    setDemoExpired(new URLSearchParams(window.location.search).get("demo") === "expired");
  }, []);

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
        router.push(nextPathFromLocation() ?? BRAND.homePath);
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
      // Phase 8: optional phone verification + channel setup (Beryl only).
      router.push(afterProfile(nextPathFromLocation()));
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Couldn't create your account.");
    }
  };

  return (
    <>
    {APP_BRAND === "bitkorra" && <TestNetworkBanner />}
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="mb-1 flex items-center gap-3 font-display text-2xl font-medium text-text">
        <LogoTile size={32} />
        {BRAND.name}
      </h1>
      <p className="mb-8 text-text-muted">
        {APP_BRAND === "bitkorra" ? "Your crypto, in your hands. Test networks only." : "Connect, share, and stay closer."}
      </p>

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
          {APP_BRAND === "bitkorra" && (
            <p className="text-sm text-text-muted">Email codes may be slow to arrive while BitKorra is in testing. A wallet works right away.</p>
          )}
          {formError && <p role="alert" className="text-sm text-error">{formError}</p>}
          <Button type="submit" disabled={requestOtp.isPending}>
            {requestOtp.isPending && <Spinner />}
            Send code
          </Button>
          <div className="my-2 flex items-center gap-3 text-xs text-text-muted" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button type="button" variant="secondary" onClick={() => setStep("wallet")}>
            Sign in with a wallet
          </Button>
        </form>
      )}

      {step === "wallet" && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text">Use an Ethereum or Solana wallet. No email needed.</p>
          <WalletSignIn
            purpose="signin"
            onDone={(result) => {
              if (result.newUser) {
                setViaWallet(true);
                setStep("profile");
              } else router.push(nextPathFromLocation() ?? BRAND.homePath);
            }}
          />
          <button type="button" className="self-start text-sm text-text-muted underline" onClick={() => setStep("email")}>
            Use email instead
          </button>
        </div>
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

      {(step === "email" || step === "wallet") && (
        <section aria-labelledby="demo-title" className="mt-8 flex flex-col gap-2 border-t-hairline border-border pt-6">
          <h2 id="demo-title" className="font-medium text-text">
            Just looking?
          </h2>
          <p className="text-sm text-text-muted">
            {APP_BRAND === "bitkorra"
              ? "Open a ready-made demo account with a funded test wallet. No wallet, email or PIN. It's deleted after 24 hours."
              : "Open a ready-made demo account with chats, a group and a community, and a test wallet in BitKorra. No email needed. It's deleted after 24 hours."}
          </p>
          {demoExpired && (
            <p role="alert" className="text-sm text-text">
              That demo link had already been used or ran out. Start a new demo here.
            </p>
          )}
          <TryDemoButton variant="secondary" size="md" className="self-start" />
          <ConsentLine action="opening a demo" />
        </section>
      )}

      {step === "profile" && (
        <form onSubmit={handleCompleteProfile} className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">Almost there. Set up your profile.</p>
          {viaWallet && (
            <Notice tone="warning" title="Only your wallet can get you back in">
              {WALLET_ONLY_WARNING}
            </Notice>
          )}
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
          {/* Phase DOCS: making the account is agreeing. */}
          <ConsentLine action="making an account" />
        </form>
      )}
      <LegalLinks className="mt-10 pb-6" />
    </main>
    </>
  );
}
