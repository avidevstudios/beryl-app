"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PhoneVerificationForm } from "@/components/onboarding/phone-verification-form";
import { ChannelSetupForm } from "@/components/onboarding/channel-setup-form";
import { useCurrentUser } from "@/hooks/use-current-user";
import { nextPathFromLocation } from "@/lib/safe-next";

type Step = "phone" | "channel" | "done";

function OnboardingCard({ step, title, subtitle, children }: { step?: string; title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
        {step && <p className="mb-1 text-xs font-medium uppercase tracking-wide text-primary">{step}</p>}
        <h1 className="text-xl font-semibold text-text">{title}</h1>
        {subtitle && <p className="mb-5 mt-1 text-sm text-text-muted">{subtitle}</p>}
        {children}
      </div>
    </div>
  );
}

/**
 * Phase 8 onboarding, shown right after the existing name + username step
 * on /login (docs/design mockup-3 "Onboarding flow"): optional phone
 * verification, then optional channel setup. Both can be skipped and done
 * later from the user's own profile page. Steps already completed (e.g. a
 * returning user who verified a phone) are skipped automatically.
 */
export function OnboardingFlow() {
  const router = useRouter();
  const { data, isLoading } = useCurrentUser();
  const [step, setStep] = useState<Step | null>(null);

  useEffect(() => {
    if (!data || step !== null) return;
    if (!data.user.phoneVerified) setStep("phone");
    else if (!data.user.hasChannel) setStep("channel");
    else setStep("done");
  }, [data, step]);

  if (isLoading || !data || step === null) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const nextAfterPhone = () => setStep(data.user.hasChannel ? "done" : "channel");

  if (step === "phone") {
    return (
      <OnboardingCard
        step="Step 1 of 2 · Optional"
        title="Verify your number"
        subtitle="People who have your number can find you and message you directly."
      >
        <PhoneVerificationForm onVerified={nextAfterPhone} onSkip={nextAfterPhone} submitLabel="Verify" />
      </OnboardingCard>
    );
  }

  if (step === "channel") {
    return (
      <OnboardingCard
        step="Step 2 of 2 · Optional"
        title="Set up your channel profile"
        subtitle="A channel makes you findable by username. People can follow you, and friends (mutual follows) can message you."
      >
        <ChannelSetupForm
          defaultUsername={data.user.username}
          defaultDisplayName={data.user.name}
          avatarUrl={data.user.avatarUrl}
          onCreated={() => setStep("done")}
          onSkip={() => setStep("done")}
          submitLabel="Finish"
        />
      </OnboardingCard>
    );
  }

  return (
    <OnboardingCard title="You're all set" subtitle="You can add a phone number or a channel any time from your profile.">
      <div className="flex flex-col items-center gap-4">
        <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden="true" />
        <Button className="w-full" onClick={() => router.push(nextPathFromLocation() ?? "/chat")}>
          Start chatting
        </Button>
      </div>
    </OnboardingCard>
  );
}
