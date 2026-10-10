import type { Metadata } from "next";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";

export const metadata: Metadata = {
  title: "Set up your account",
  description: "Verify your phone number and set up your channel.",
};

export default function OnboardingPage() {
  return <OnboardingFlow />;
}
