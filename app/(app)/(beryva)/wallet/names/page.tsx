import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { NamesScreen } from "@/components/beryva/names/names-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Names" };
export const dynamic = "force-dynamic";

/** Phase W-1: Beryl names (name.beryl) on Solana devnet. `step` follows a change back from its confirm page. */
export default async function NamesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  return <NamesScreen stepId={q.step && /^[0-9a-f]{24}$/i.test(q.step) ? q.step : null} />;
}
