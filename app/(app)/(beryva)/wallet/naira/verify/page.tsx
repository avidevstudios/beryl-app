import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { VerifyScreen } from "@/components/beryva/naira/verify-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "Verify your identity" };
export const dynamic = "force-dynamic";

/** Phase I-7: KYC tiers for naira. */
export default function VerifyPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <VerifyScreen />;
}
