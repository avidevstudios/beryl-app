import type { Metadata } from "next";
import { SettingsHeader } from "@/components/settings/settings-header";
import { SignInSettings } from "@/components/settings/sign-in-settings";

export const metadata: Metadata = { title: "Sign-in", description: "Your email and the wallets that can sign you in." };

/** Phase W-1: Settings → Sign-in. */
export default function SignInSettingsPage() {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <SettingsHeader title="Sign-in" description="Your email and the wallets that can sign you in." />
      <SignInSettings />
    </div>
  );
}
