import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";

/** Phase 8 — onboarding runs after sign-up (session already issued), as standalone cards without the app nav. */
export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  return <div className="min-h-screen bg-background">{children}</div>;
}
