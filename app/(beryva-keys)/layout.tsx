import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/server/lib/session";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { APP_BRAND } from "@/lib/brand";
import { isDemoVisitor } from "@/server/demo/realm";
import { DemoKeyRedirect } from "@/components/demo/demo-key-redirect";

/**
 * Phase I-4: the Beryva key pages (/wallet/keys/…), outside the app shell
 * on purpose: no navigation, no realtime connection, no calls, no media.
 * middleware.ts gives them a stricter CSP with Trusted Types
 * (docs/beryva-key-design.md section 9).
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";

export default async function BeryvaKeysLayout({ children }: { children: ReactNode }) {
  // Phase S-1: keys only ever live on BitKorra's origin (middleware.ts already sends Beryl's visitors there).
  if (APP_BRAND !== "bitkorra") notFound();
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  // Phase DEMO: demo accounts have no lock or keys in the browser; they never get a key page.
  if (await isDemoVisitor(userId)) return <DemoKeyRedirect />;
  return children;
}
