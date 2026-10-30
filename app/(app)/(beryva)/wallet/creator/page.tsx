import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { CreatorDashboard } from "@/components/beryva/creator/creator-dashboard";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Creator" };
export const dynamic = "force-dynamic";

/** Phase W-2: the creator dashboard. `step` follows a paid-post change back from its confirm page. */
export default async function CreatorPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  return <CreatorDashboard stepId={q.step && /^[0-9a-f]{24}$/i.test(q.step) ? q.step : null} />;
}
