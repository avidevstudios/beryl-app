import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { AppShell } from "@/components/nav/app-shell";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { UserRealtime } from "@/components/realtime/user-realtime";
import { CallManager } from "@/components/calls/call-manager";
import { APP_BRAND } from "@/lib/brand";

// Signed-in pages are private: keep them out of search results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  return (
    <>
      <PresenceHeartbeat />
      <UserRealtime />
      {/* Phase S-1: calls are a Beryl feature. */}
      {APP_BRAND === "beryl" && <CallManager />}
      <AppShell>{children}</AppShell>
    </>
  );
}
