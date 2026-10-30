import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { CreatorActScreen } from "@/components/beryva/creator/creator-act-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { parseCreatorAction } from "@/lib/bitkorra-handoff";
import { safeBerylBack } from "@/lib/brand";

export const metadata: Metadata = { title: "Creator" };
export const dynamic = "force-dynamic";

/**
 * Phase S-1: where Beryl's Tip, "Unlock for X" and "Make this a paid post"
 * land in BitKorra (lib/bitkorra-handoff.ts). `back` is only kept when it's
 * a page on Beryl's own site.
 */
export default async function CreatorActPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  const q = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (typeof v === "string") params.set(k, v);
  return <CreatorActScreen request={parseCreatorAction(params)} back={safeBerylBack(q.back)} />;
}
