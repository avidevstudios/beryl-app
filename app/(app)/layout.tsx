import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { TopNav } from "@/components/nav/top-nav";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { UserRealtime } from "@/components/realtime/user-realtime";
import { CallManager } from "@/components/calls/call-manager";

// Signed-in pages are private: keep them out of search results.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  return (
    <div className="min-h-screen bg-background">
      <PresenceHeartbeat />
      <UserRealtime />
      <CallManager />
      <TopNav />
      <main>{children}</main>
    </div>
  );
}
