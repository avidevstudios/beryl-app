import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { TopNav } from "@/components/nav/top-nav";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  return (
    <div className="min-h-screen bg-background">
      <PresenceHeartbeat />
      <TopNav />
      <main>{children}</main>
    </div>
  );
}
