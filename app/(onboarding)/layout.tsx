import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";

// Signed-in pages are private: keep them out of search results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** Phase 8 — onboarding runs after sign-up (session already issued), as standalone cards without the app nav. */
export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  return <main className="min-h-screen bg-background">{children}</main>;
}
