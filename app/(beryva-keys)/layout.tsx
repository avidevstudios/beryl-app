import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";

/**
 * Phase I-4: the Beryva key pages (/wallet/keys/…), outside the app shell
 * on purpose: no navigation, no realtime connection, no calls, no media.
 * middleware.ts gives them a stricter CSP with Trusted Types
 * (docs/beryva-key-design.md section 9).
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";

export default async function BeryvaKeysLayout({ children }: { children: ReactNode }) {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return children;
}
