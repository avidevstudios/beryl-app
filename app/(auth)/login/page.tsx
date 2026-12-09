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
import { LogoTile, Wordmark } from "@/components/brand/logo";
import { BackButton } from "@/components/ui/top-bar";
import { TestNetworkBanner } from "@/components/brand/test-network-banner";
import { TryDemoButton } from "@/components/demo/try-demo-button";
import { ConsentLine, LegalLinks } from "@/components/legal/legal-links";

/**
 * Phase S-1: BitKorra opens on wallet sign-in (email codes can't reach
 * everyone until it has its own email domain); `?with=email` opens the
 * email step. Beryl opens on email, as before.
 * Phase UI: the SignIn designs (docs/design/new-ui/beryl/SignIn.html and
 * bitkorra/SignIn.html). BitKorra shows its wallets and the email form on one screen.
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

  const isKorra = APP_BRAND === "bitkorra";
  const emailForm = (
    <form onSubmit={handleRequestOtp} className="flex flex-col">
      <label htmlFor="email" className="text-[13px] text-text-2">
        Email<span className="sr-only"> address</span>
      </label>
      <Input
        id="email"
        type="email"
        required
        autoFocus={!isKorra}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="mt-2"
      />
      {isKorra && <p className="mt-2 text-xs text-text-muted">Email codes may be slow to arrive while BitKorra is in testing. A wallet works right away.</p>}
      {formError && (
        <p role="alert" className="mt-2 text-sm text-error">
          {formError}
        </p>
      )}
      <Button type="submit" size="lg" variant={isKorra ? "light" : "primary"} disabled={requestOtp.isPending} className="mt-3">
        {requestOtp.isPending && <Spinner className="text-on-accent" />}
        Send me a code
      </Button>
    </form>
  );
  const demoExpiredNote = demoExpired && (
    <p role="alert" className="mt-3 text-sm text-text">
      That demo link had already been used or ran out. Start a new demo here.
    </p>
  );

  return (
    <>
    {isKorra && <TestNetworkBanner />}
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pb-[30px] pt-10">
      {isKorra ? (
        <>
          <BackButton href="/" label="Back to the BitKorra home page" />
          <span className="mt-9 block">
            <LogoTile size={52} />
          </span>
          <h1 className="mt-6 text-[32px] font-extrabold leading-tight tracking-[-1px] text-text">
            Sign in to
            <br />
            <span className="text-accent">BitKorra.</span>
          </h1>
          <p className="mt-3 text-[15px] leading-normal text-text-2">Use an Ethereum or Solana wallet. No email needed.</p>
        </>
      ) : (
        <>
          <span className="flex items-center gap-2.5">
            <LogoTile size={36} />
            <Wordmark />
          </span>
          <p className="mt-14 text-[11px] tracking-[4px] text-light">CHATS · CALLS · EXPLORE</p>
          <span aria-hidden="true" className="mb-5 mt-[18px] block h-1 w-14 rounded-sm bg-accent" />
          <h1 className="text-[44px] font-extrabold leading-[1.04] tracking-[-1.5px] text-text">
            Talk. Share.
            <br />
            <span className="text-accent">Get paid.</span>
          </h1>
          <p className="mt-4 text-[15px] leading-[1.55] text-text-2">Chats, calls, status and a video feed, with tips for creators through BitKorra.</p>
        </>
      )}

      {/* BitKorra: wallets first, then email, on one screen (SignIn design). */}
      {isKorra && (step === "email" || step === "wallet") && (
        <>
          <div className="mt-[30px]">
            <WalletSignIn
              purpose="signin"
              onDone={(result) => {
                if (result.newUser) {
                  setViaWallet(true);
                  setStep("profile");
                } else router.push(nextPathFromLocation() ?? BRAND.homePath);
              }}
            />
          </div>
          <div className="my-[26px] flex items-center gap-3 text-xs text-text-muted" aria-hidden="true">
            <span className="h-px flex-1 bg-line/[0.14]" />
            or
            <span className="h-px flex-1 bg-line/[0.14]" />
          </div>
          {emailForm}
          <div className="min-h-8 flex-1" />
          <section aria-labelledby="demo-title" className="mt-8 flex flex-col items-center text-center">
            <h2 id="demo-title" className="sr-only">
              Just looking?
            </h2>
            <p className="flex flex-wrap items-center justify-center gap-x-1 text-[13px] text-text-muted">
              <span aria-hidden="true">Just looking?</span>
              <TryDemoButton variant="link" size="md" className="h-auto text-[13px]" />
            </p>
            <p className="mt-1 text-xs text-text-muted">A ready-made account with a funded test wallet. No wallet, email or PIN. It&apos;s deleted after 24 hours.</p>
            {demoExpiredNote}
            <ConsentLine action="opening a demo" className="mt-2" />
          </section>
        </>
      )}

      {/* Beryl: email first, the demo next to it (SignIn design); a wallet is the other way in. */}
      {!isKorra && step === "email" && (
        <>
          <div className="min-h-10 flex-1" />
          {emailForm}
          <div className="mt-2.5 flex flex-col">
            <TryDemoButton variant="secondary" size="lg" className="w-full" />
          </div>
          {demoExpiredNote}
          <button type="button" className="mt-3 flex min-h-tap items-center justify-center text-sm font-semibold text-accent-text hover:text-accent-hover" onClick={() => setStep("wallet")}>
            Sign in with a wallet
          </button>
          <p className="mt-1 text-center text-xs text-text-muted">
            The demo has chats, a group, a community and a test wallet in BitKorra. It&apos;s deleted after 24 hours.
          </p>
          <ConsentLine action="continuing" className="mt-3.5 text-center" />
        </>
      )}

      {!isKorra && step === "wallet" && (
        <div className="mt-10 flex flex-col gap-3">
          <p className="text-sm text-text-2">Use an Ethereum or Solana wallet. No email needed.</p>
          <WalletSignIn
            purpose="signin"
            onDone={(result) => {
              if (result.newUser) {
                setViaWallet(true);
                setStep("profile");
              } else router.push(nextPathFromLocation() ?? BRAND.homePath);
            }}
          />
          <button type="button" className="flex min-h-tap items-center self-start text-sm font-semibold text-accent-text hover:text-accent-hover" onClick={() => setStep("email")}>
            Use email instead
          </button>
        </div>
      )}

      {step === "code" && (
        <form onSubmit={handleVerifyOtp} className="mt-10 flex flex-col">
          <h2 className="text-section text-text">Check your email</h2>
          <label htmlFor="code" className="mt-2 text-[13px] text-text-2">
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
            className="mt-2 text-center text-xl font-bold tracking-[0.5em]"
          />
          {formError && (
            <p role="alert" className="mt-2 text-sm text-error">
              {formError}
            </p>
          )}
          <Button type="submit" size="lg" disabled={verifyOtp.isPending || code.length !== 6} className="mt-3">
            {verifyOtp.isPending && <Spinner className="text-on-accent" />}
            Verify
          </Button>
          <button
            type="button"
            className="mt-2 flex min-h-tap items-center justify-center text-sm font-semibold text-accent-text hover:text-accent-hover"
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
        <form onSubmit={handleCompleteProfile} className="mt-10 flex flex-col gap-3">
          <h2 className="text-section text-text">Almost there</h2>
          <p className="text-sm text-text-2">Set up your profile.</p>
          {viaWallet && (
            <Notice tone="warning" title="Only your wallet can get you back in">
              {WALLET_ONLY_WARNING}
            </Notice>
          )}
          <label htmlFor="name" className="text-[13px] text-text-2">
            Your name
          </label>
          <Input id="name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} />

          <label htmlFor="username" className="text-[13px] text-text-2">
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
              className="pr-10"
            />
            {debouncedUsername.length >= 3 && availability.data && (
              <span className="absolute right-4 top-1/2 -translate-y-1/2">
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
            size="lg"
            disabled={completeProfile.isPending || (availability.data ? !availability.data.available : false)}
          >
            {completeProfile.isPending && <Spinner className="text-on-accent" />}
            Finish
          </Button>
          {/* Phase DOCS: making the account is agreeing. */}
          <ConsentLine action="making an account" />
        </form>
      )}
      <LegalLinks className="mt-8 justify-center text-xs" />
    </main>
    </>
  );
}
