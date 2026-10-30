import type { Metadata } from "next";
import { BeryvaUnavailable } from "@/components/beryva/beryva-unavailable";
import { AdsScreen } from "@/components/beryva/p2p/ads-screen";
import { isBeryvaEnabled } from "@/server/beryva/config";

export const metadata: Metadata = { title: "My P2P ads" };
export const dynamic = "force-dynamic";

/** Phase I-8: post, edit and pause P2P ads. */
export default function P2pAdsPage() {
  if (!isBeryvaEnabled()) return <BeryvaUnavailable />;
  return <AdsScreen />;
}
